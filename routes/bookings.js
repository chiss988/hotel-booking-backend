const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Room = require('../models/Room');
const Review = require('../models/Review');
const { auth, adminOnly } = require('../middleware/auth');
const {
  DEPOSIT_AMOUNT,
  expireStaleBookings,
  findOverlap,
  genPaymentCode,
  paymentInfo,
  countNights,
  reserveNights,
  releaseNights,
  addPayment,
  balanceOf,
  paidOf,
} = require('../utils/booking');
const User = require('../models/User');
const { bookingLimiter } = require('../utils/rateLimits');
const { checkVoucher, consumeVoucher, releaseVoucher } = require('../utils/voucher');
const { notifyBooking, sendInvoice, fmtDate, fmtVND, METHOD_LABEL } = require('../utils/notify');

const MAX_NIGHTS = 30;

const canView = (booking, user) =>
  user.role === 'admin' || String(booking.user?._id || booking.user) === String(user.id);

const findBooking = async (id) =>
  mongoose.isValidObjectId(id) ? Booking.findById(id).populate('room') : null;

// ===== KHÁCH: tạo đơn đặt phòng =====
router.post('/', bookingLimiter, auth, async (req, res) => {
  try {
    const { roomId, checkIn, checkOut } = req.body;
    if (!mongoose.isValidObjectId(roomId)) return res.status(400).json({ message: 'Phòng không hợp lệ' });

    const room = await Room.findById(roomId);
    if (!room) return res.status(404).json({ message: 'Không tìm thấy phòng' });
    if (room.available === false) return res.status(400).json({ message: 'Phòng tạm ngừng nhận khách' });

    const ci = new Date(checkIn);
    const co = new Date(checkOut);
    if (isNaN(ci) || isNaN(co)) return res.status(400).json({ message: 'Ngày không hợp lệ' });
    if (co <= ci) return res.status(400).json({ message: 'Ngày trả phòng phải sau ngày nhận phòng' });

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (ci.getTime() < startOfToday.getTime() - 24 * 3600 * 1000) {
      return res.status(400).json({ message: 'Ngày nhận phòng đã qua' });
    }

    const nights = countNights(ci, co);
    if (nights > MAX_NIGHTS) return res.status(400).json({ message: `Chỉ đặt tối đa ${MAX_NIGHTS} đêm` });

    const guests = Math.max(1, Math.floor(Number(req.body.guests) || 1));
    if (guests > (room.capacity || 1)) {
      return res.status(400).json({ message: `Phòng này tối đa ${room.capacity} khách` });
    }

    await expireStaleBookings(true); // đặt phòng cần dữ liệu mới nhất
    if (await findOverlap(room._id, ci, co)) {
      return res.status(409).json({ message: 'Phòng đã có người đặt trong khoảng ngày này, vui lòng chọn ngày khác' });
    }

    // Mã giảm giá
    const subtotal = room.price * nights;
    let discount = 0;
    let voucherCode = '';
    if (req.body.voucherCode) {
      const r = await checkVoucher(req.body.voucherCode, subtotal);
      if (!r.ok) return res.status(400).json({ message: r.message });
      const used = await consumeVoucher(r.voucher);
      if (!used) return res.status(400).json({ message: 'Mã giảm giá đã hết lượt sử dụng' });
      discount = r.discount;
      voucherCode = r.voucher.code;
    }

    // Khách chọn trả trước toàn bộ hay chỉ đặt cọc
    const paymentOption = req.body.paymentOption === 'full' ? 'full' : 'deposit';
    const total = subtotal - discount;
    const payNow = paymentOption === 'full' ? total : Math.min(DEPOSIT_AMOUNT, total);

    const booking = await Booking.create({
      user: req.user.id,
      room: room._id,
      checkIn: ci,
      checkOut: co,
      guests,
      specialRequests: String(req.body.specialRequests || '').trim().slice(0, 500),
      pricePerNight: room.price,
      nights,
      subtotal,
      voucherCode,
      discount,
      totalPrice: subtotal - discount,
      paymentOption,
      depositAmount: payNow,
      paymentCode: await genPaymentCode(),
    });
    // Khoá từng đêm – nếu có người vừa đặt trùng cùng lúc thì huỷ đơn này
    if (!(await reserveNights(booking))) {
      await Booking.deleteOne({ _id: booking._id });
      if (voucherCode) await releaseVoucher(voucherCode);
      return res.status(409).json({ message: 'Phòng vừa có người khác đặt trong khoảng ngày này, vui lòng chọn ngày khác' });
    }
    booking.room = room;

    await notifyBooking(booking, {
      title: 'Đã tạo đơn đặt phòng',
      body: `Đơn ${booking.paymentCode} – ${room.name}, ${fmtDate(ci)} → ${fmtDate(co)}. Vui lòng chuyển khoản ${fmtVND(payNow)} trong 15 phút để giữ phòng.`,
    });

    res.status(201).json({
      message: 'Đã tạo đơn, vui lòng chuyển khoản đặt cọc',
      booking,
      payment: paymentInfo(booking),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== KHÁCH: đơn của tôi =====
router.get('/my-bookings', auth, async (req, res) => {
  try {
    await expireStaleBookings();
    const bookings = await Booking.find({ user: req.user.id })
      .populate('room')
      .sort({ createdAt: -1 })
      .lean();

    const reviewed = await Review.find({ booking: { $in: bookings.map((b) => b._id) } }).select('booking').lean();
    const reviewedSet = new Set(reviewed.map((r) => String(r.booking)));

    res.json(bookings.map((b) => ({ ...b, reviewed: reviewedSet.has(String(b._id)) })));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: danh sách đơn =====
// Không có ?page -> trả toàn bộ (dùng cho màn Doanh thu)
// Có ?page=1&limit=20&status=paid&q=abc -> trả theo trang + thống kê
const escapeRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get('/', auth, adminOnly, async (req, res) => {
  try {
    await expireStaleBookings();

    if (!req.query.page) {
      const all = await Booking.find()
        .populate('user', 'name email phone')
        .populate('room', 'name type price images')
        .sort({ createdAt: -1 })
        .lean();
      return res.json(all);
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (req.query.status && req.query.status !== 'all') filter.status = String(req.query.status);

    const q = String(req.query.q || '').trim();
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const [users, rooms] = await Promise.all([
        User.find({ $or: [{ name: rx }, { email: rx }, { phone: rx }] }).select('_id').limit(200),
        Room.find({ name: rx }).select('_id').limit(200),
      ]);
      filter.$or = [
        { paymentCode: rx },
        { user: { $in: users.map((u) => u._id) } },
        { room: { $in: rooms.map((r) => r._id) } },
      ];
    }

    const [items, total, counts, depositAgg] = await Promise.all([
      Booking.find(filter)
        .populate('user', 'name email phone')
        .populate('room', 'name type price images capacity')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Booking.countDocuments(filter),
      Booking.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      Booking.aggregate([
        { $match: { paymentConfirmed: true } },
        { $group: { _id: null, sum: { $sum: { $ifNull: ['$paidAmount', '$depositAmount'] } } } },
      ]),
    ]);

    const stats = { total: 0, deposit: depositAgg[0]?.sum || 0 };
    counts.forEach((c) => { stats[c._id] = c.n; stats.total += c.n; });

    res.json({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)), stats });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== Chi tiết 1 đơn (chủ đơn hoặc admin) =====
router.get('/:id', auth, async (req, res) => {
  try {
    await expireStaleBookings();
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!canView(booking, req.user)) return res.status(403).json({ message: 'Không có quyền' });

    const reviewed = await Review.exists({ booking: booking._id });
    res.json({ booking: { ...booking.toObject(), reviewed: Boolean(reviewed) }, payment: paymentInfo(booking) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== Huỷ đơn (khách: khi chưa được xác nhận; admin: khi khách chưa nhận phòng) =====
router.post('/:id/cancel', auth, async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!canView(booking, req.user)) return res.status(403).json({ message: 'Không có quyền' });

    const isAdmin = req.user.role === 'admin';
    if (booking.status === 'cancelled') return res.status(400).json({ message: 'Đơn đã được huỷ trước đó' });
    if (['checked_in', 'completed'].includes(booking.status)) {
      return res.status(400).json({ message: 'Khách đã nhận phòng, không thể huỷ đơn' });
    }
    if (booking.status === 'confirmed' && !isAdmin) {
      return res.status(400).json({ message: 'Đơn đã được xác nhận, vui lòng liên hệ khách sạn để huỷ' });
    }

    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    booking.cancelReason = String(req.body.reason || (isAdmin ? 'Khách sạn huỷ đơn' : 'Khách huỷ đơn')).slice(0, 300);
    await booking.save();
    await releaseNights(booking._id);
    await releaseVoucher(booking.voucherCode);

    if (isAdmin) {
      await notifyBooking(booking, {
        title: 'Đơn đặt phòng đã bị huỷ',
        body: `Khách sạn đã huỷ đơn ${booking.paymentCode}. ${paidOf(booking) > 0 ? `Khách sạn sẽ liên hệ để hoàn ${fmtVND(paidOf(booking))} bạn đã thanh toán.` : ''}`,
        email: true,
      });
    }

    res.json({ message: 'Đã huỷ đơn', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: xác nhận đơn =====
router.put('/:id/confirm', auth, adminOnly, async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!['pending', 'paid'].includes(booking.status)) {
      return res.status(400).json({ message: 'Chỉ xác nhận được đơn đang chờ' });
    }

    booking.status = 'confirmed';
    booking.confirmedAt = new Date();
    await booking.save();

    await notifyBooking(booking, {
      title: 'Đơn đặt phòng đã được xác nhận',
      body: `Khách sạn đã xác nhận đơn ${booking.paymentCode}. Hẹn gặp quý khách ngày ${fmtDate(booking.checkIn)}!`,
      email: true,
    });

    res.json({ message: 'Đã xác nhận đơn', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: khách nhận phòng =====
router.put('/:id/check-in', auth, adminOnly, async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!['paid', 'confirmed'].includes(booking.status)) {
      return res.status(400).json({ message: 'Chỉ nhận phòng cho đơn đã cọc hoặc đã xác nhận' });
    }

    booking.status = 'checked_in';
    booking.checkedInAt = new Date();
    if (!booking.confirmedAt) booking.confirmedAt = booking.checkedInAt;
    await booking.save();

    await notifyBooking(booking, {
      title: 'Chào mừng quý khách',
      body: `Bạn đã nhận phòng ${booking.room?.name || ''}. Chúc quý khách có kỳ nghỉ tuyệt vời!`,
    });

    res.json({ message: 'Đã nhận phòng', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: thu tiền tại quầy (tiền mặt / thẻ / chuyển khoản đã nhận ngoài hệ thống) =====
router.post('/:id/collect', auth, adminOnly, async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (booking.status === 'cancelled') return res.status(400).json({ message: 'Đơn đã huỷ' });

    const method = ['cash', 'card', 'transfer'].includes(req.body.method) ? req.body.method : null;
    if (!method) return res.status(400).json({ message: 'Vui lòng chọn phương thức thanh toán' });

    const balance = balanceOf(booking);
    if (balance <= 0) return res.status(400).json({ message: 'Đơn đã được thanh toán đủ' });
    const amount = Math.round(Number(req.body.amount) || balance);
    if (amount <= 0 || amount > balance) {
      return res.status(400).json({ message: `Số tiền phải từ 1đ đến ${fmtVND(balance)}` });
    }

    addPayment(booking, {
      amount,
      method,
      source: 'counter',
      note: String(req.body.note || 'Thu tại quầy').slice(0, 120),
      by: req.user.id,
    });
    await booking.save();

    const left = balanceOf(booking);
    await notifyBooking(booking, {
      title: left === 0 ? 'Đã thanh toán đủ' : 'Đã nhận thanh toán',
      body: `Khách sạn đã nhận ${fmtVND(amount)} (${METHOD_LABEL[method]}) cho đơn ${booking.paymentCode}.` +
        (left > 0 ? ` Còn lại ${fmtVND(left)}.` : ''),
    });

    res.json({ message: 'Đã ghi nhận thanh toán', booking, balance: left });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: khách trả phòng (phải thanh toán đủ trước) =====
router.put('/:id/check-out', auth, adminOnly, async (req, res) => {
  try {
    const booking = await findBooking(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (booking.status !== 'checked_in') {
      return res.status(400).json({ message: 'Chỉ trả phòng cho khách đang lưu trú' });
    }
    const balance = balanceOf(booking);
    if (balance > 0) {
      return res.status(400).json({ message: `Khách còn ${fmtVND(balance)} chưa thanh toán, vui lòng thu trước khi trả phòng`, balance });
    }

    booking.status = 'completed';
    booking.completedAt = new Date();
    await booking.save();

    await notifyBooking(booking, {
      title: 'Cảm ơn quý khách',
      body: `Bạn đã trả phòng ${booking.room?.name || ''}. Hoá đơn đã được gửi qua email. Hãy dành chút thời gian đánh giá kỳ nghỉ nhé!`,
    });
    await sendInvoice(booking);

    res.json({ message: 'Đã trả phòng', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
