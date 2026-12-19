const crypto = require('crypto');
const Booking = require('../models/Booking');
const BookingNight = require('../models/BookingNight');
const { releaseVoucher } = require('./voucher');

const countNights = (checkIn, checkOut) =>
  Math.max(1, Math.round((new Date(checkOut) - new Date(checkIn)) / 86400000));

const HOLD_MINUTES = Number(process.env.HOLD_MINUTES || 15);    // giữ phòng chờ cọc
const DEPOSIT_AMOUNT = Number(process.env.DEPOSIT_AMOUNT || 100000);
const ACTIVE_STATUSES = ['pending', 'paid', 'confirmed', 'checked_in'];

// 'YYYY-MM-DD' theo giờ Việt Nam
const vnDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

// Danh sách các đêm của 1 đơn (đêm = ngày nhận phòng, ngày kế tiếp, ...)
const nightKeys = (checkIn, nights) => {
  const keys = [];
  const base = new Date(`${vnDay(checkIn)}T00:00:00Z`);
  for (let i = 0; i < nights; i++) {
    const d = new Date(base.getTime() + i * 86400000);
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
};

// Khoá các đêm cho 1 đơn. Trả về false nếu đã có người khoá trước (trùng phòng).
const reserveNights = async (booking) => {
  const keys = nightKeys(booking.checkIn, booking.nights || countNights(booking.checkIn, booking.checkOut));
  try {
    await BookingNight.insertMany(
      keys.map((night) => ({ room: booking.room?._id || booking.room, night, booking: booking._id })),
      { ordered: true }
    );
    return true;
  } catch (err) {
    if (err.code === 11000) {
      await BookingNight.deleteMany({ booking: booking._id }); // gỡ những đêm vừa khoá được
      return false;
    }
    throw err;
  }
};

// Nhả phòng cho các đơn bị huỷ
const releaseNights = (bookingIds) =>
  BookingNight.deleteMany({ booking: { $in: [].concat(bookingIds) } });

// Đơn chờ cọc quá hạn -> tự huỷ để nhả phòng + trả lại lượt mã giảm giá
// Chạy tối đa 1 lần / 20 giây (trước đây chạy ở MỌI yêu cầu -> chậm). force = bỏ qua giới hạn.
let lastExpireRun = 0;
let expireRunning = null;
const expireStaleBookings = async (force = false) => {
  if (!force && Date.now() - lastExpireRun < 20 * 1000) return;
  if (expireRunning) return expireRunning;
  lastExpireRun = Date.now();
  expireRunning = runExpire().finally(() => { expireRunning = null; });
  return expireRunning;
};

const runExpire = async () => {
  const stale = await Booking.find({
    status: 'pending',
    paymentConfirmed: false,
    createdAt: { $lt: new Date(Date.now() - HOLD_MINUTES * 60 * 1000) },
  }).select('_id voucherCode');
  if (!stale.length) return;

  const ids = stale.map((b) => b._id);
  // Chỉ cập nhật đơn vẫn còn 'pending' (tránh đè lên đơn vừa được thanh toán)
  const res = await Booking.updateMany(
    { _id: { $in: ids }, status: 'pending', paymentConfirmed: false },
    { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'Quá hạn thanh toán cọc' }
  );
  if (!res.modifiedCount) return;

  const cancelled = await Booking.find({ _id: { $in: ids }, status: 'cancelled' }).select('_id voucherCode');
  await releaseNights(cancelled.map((b) => b._id));
  for (const b of cancelled) {
    if (b.voucherCode) await releaseVoucher(b.voucherCode);
  }
};

// Tìm đơn đang giữ phòng bị trùng khoảng ngày
const findOverlap = (roomId, checkIn, checkOut, excludeId) =>
  Booking.findOne({
    room: roomId,
    status: { $in: ACTIVE_STATUSES },
    checkIn: { $lt: checkOut },
    checkOut: { $gt: checkIn },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  });

// Mã nội dung chuyển khoản: LX + 6 ký tự, dễ đọc (bỏ 0/O/1/I)
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const genPaymentCode = async () => {
  for (let i = 0; i < 10; i++) {
    let code = 'LX';
    for (let j = 0; j < 6; j++) code += CHARS[crypto.randomInt(0, CHARS.length)];
    if (!(await Booking.exists({ paymentCode: code }))) return code;
  }
  throw new Error('Không tạo được mã thanh toán');
};

// Tự xác nhận đơn khi nhận được tiền (giống Agoda/Booking). Đặt AUTO_CONFIRM=false để admin tự duyệt.
const AUTO_CONFIRM = process.env.AUTO_CONFIRM !== 'false';

// Tổng tiền khách đã trả (tương thích đơn cũ chưa có sổ thu tiền)
const paidOf = (b) => {
  if (Array.isArray(b.payments) && b.payments.length) return b.payments.reduce((s, p) => s + (p.amount || 0), 0);
  return b.paymentConfirmed ? b.paidAmount || b.depositAmount || 0 : 0;
};
const totalOf = (b) => b.totalPrice || (b.pricePerNight || 0) * (b.nights || 1);
const balanceOf = (b) => Math.max(0, totalOf(b) - paidOf(b));

// Ghi 1 khoản thu vào sổ
const addPayment = (booking, { amount, method = 'transfer', source = 'online', txnId = '', note = '', by }) => {
  if (!Array.isArray(booking.payments)) booking.payments = [];
  // Đơn cũ đã cọc nhưng chưa có sổ -> ghi bù khoản cọc trước
  if (!booking.payments.length && booking.paymentConfirmed && (booking.paidAmount || 0) > 0 && !txnId) {
    booking.payments.push({ amount: booking.paidAmount, method: 'transfer', source: 'online', note: 'Đặt cọc', at: booking.paidAt || booking.createdAt });
  }
  booking.payments.push({ amount, method, source, txnId, note, by, at: new Date() });
  booking.paidTotal = booking.payments.reduce((s, p) => s + (p.amount || 0), 0);
  if (booking.paidTotal >= totalOf(booking) && !booking.fullyPaidAt) booking.fullyPaidAt = new Date();
};

// Thông tin để app hiển thị QR chuyển khoản
// stage 'deposit' = khoản trả trước khi đặt | 'balance' = phần còn lại
const paymentInfo = (booking) => {
  const acc = process.env.BANK_ACCOUNT_NO || '';
  const bank = process.env.BANK_CODE || '';
  const stage = booking.paymentConfirmed ? 'balance' : 'deposit';
  const amount = stage === 'deposit' ? booking.depositAmount : balanceOf(booking);
  const content = booking.paymentCode || '';
  const configured = Boolean(acc && bank);

  return {
    configured,
    stage,
    bankCode: bank,
    accountNumber: acc,
    accountName: process.env.BANK_ACCOUNT_NAME || '',
    amount,
    total: totalOf(booking),
    paid: paidOf(booking),
    balance: balanceOf(booking),
    content,
    qrUrl: configured && amount > 0
      ? `https://qr.sepay.vn/img?acc=${encodeURIComponent(acc)}&bank=${encodeURIComponent(bank)}&amount=${amount}&des=${encodeURIComponent(content)}&template=compact`
      : '',
    expiresAt: new Date(new Date(booking.createdAt).getTime() + HOLD_MINUTES * 60 * 1000),
  };
};

module.exports = {
  HOLD_MINUTES,
  DEPOSIT_AMOUNT,
  ACTIVE_STATUSES,
  expireStaleBookings,
  findOverlap,
  genPaymentCode,
  paymentInfo,
  countNights,
  AUTO_CONFIRM,
  paidOf,
  totalOf,
  balanceOf,
  addPayment,
  reserveNights,
  releaseNights,
  nightKeys,
};
