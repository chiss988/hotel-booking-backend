const crypto = require('crypto');
const Booking = require('../models/Booking');

const HOLD_MINUTES = Number(process.env.HOLD_MINUTES || 15);    // giữ phòng chờ cọc
const DEPOSIT_AMOUNT = Number(process.env.DEPOSIT_AMOUNT || 100000);
const ACTIVE_STATUSES = ['pending', 'paid', 'confirmed', 'checked_in'];

// Đơn chờ cọc quá hạn -> tự huỷ để nhả phòng
const expireStaleBookings = () =>
  Booking.updateMany(
    {
      status: 'pending',
      paymentConfirmed: false,
      createdAt: { $lt: new Date(Date.now() - HOLD_MINUTES * 60 * 1000) },
    },
    { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'Quá hạn thanh toán cọc' }
  );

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

// Thông tin để app hiển thị QR chuyển khoản
const paymentInfo = (booking) => {
  const acc = process.env.BANK_ACCOUNT_NO || '';
  const bank = process.env.BANK_CODE || '';
  const amount = booking.depositAmount;
  const content = booking.paymentCode || '';
  const configured = Boolean(acc && bank);

  return {
    configured,
    bankCode: bank,
    accountNumber: acc,
    accountName: process.env.BANK_ACCOUNT_NAME || '',
    amount,
    content,
    qrUrl: configured
      ? `https://qr.sepay.vn/img?acc=${encodeURIComponent(acc)}&bank=${encodeURIComponent(bank)}&amount=${amount}&des=${encodeURIComponent(content)}&template=compact`
      : '',
    expiresAt: new Date(new Date(booking.createdAt).getTime() + HOLD_MINUTES * 60 * 1000),
  };
};

const countNights = (checkIn, checkOut) =>
  Math.max(1, Math.round((new Date(checkOut) - new Date(checkIn)) / 86400000));

module.exports = {
  HOLD_MINUTES,
  DEPOSIT_AMOUNT,
  ACTIVE_STATUSES,
  expireStaleBookings,
  findOverlap,
  genPaymentCode,
  paymentInfo,
  countNights,
};
