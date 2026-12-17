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
} = require('../utils/booking');

const MAX_NIGHTS = 30;

const canView = (booking, user) =>
  user.role === 'admin' || String(booking.user?._id || booking.user) === String(user.id);

// ===== KHÁCH: tạo đơn đặt phòng =====
router.post('/', auth, async (req, res) => {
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

    await expireStaleBookings();
    if (await findOverlap(room._id, ci, co)) {
      return res.status(409).json({ message: 'Phòng đã có người đặt trong khoảng ngày này, vui lòng chọn ngày khác' });
    }

    const booking = await Booking.create({
      user: req.user.id,
      room: room._id,
      checkIn: ci,
      checkOut: co,
      pricePerNight: room.price,
      nights,
      totalPrice: room.price * nights,
      depositAmount: DEPOSIT_AMOUNT,
      paymentCode: await genPaymentCode(),
    });

    res.status(201).json({
      message: 'Đã tạo đơn, vui lòng chuyển khoản đặt cọc',
      booking,
      payment: paymentInfo(booking),
    });
  } catch (err) {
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

// ===== ADMIN: tất cả đơn =====
router.get('/', auth, adminOnly, async (req, res) => {
  try {
    await expireStaleBookings();
    const bookings = await Booking.find()
      .populate('user', 'name email phone')
      .populate('room')
      .sort({ createdAt: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== Chi tiết 1 đơn (chủ đơn hoặc admin) – app gọi lặp lại để biết đã nhận tiền chưa =====
router.get('/:id', auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    await expireStaleBookings();
    const booking = await Booking.findById(req.params.id).populate('room');
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!canView(booking, req.user)) return res.status(403).json({ message: 'Không có quyền' });

    res.json({ booking, payment: paymentInfo(booking) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== Huỷ đơn (khách: khi chưa được xác nhận; admin: bất kỳ lúc nào) =====
router.post('/:id/cancel', auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (!canView(booking, req.user)) return res.status(403).json({ message: 'Không có quyền' });

    const isAdmin = req.user.role === 'admin';
    if (booking.status === 'cancelled') return res.status(400).json({ message: 'Đơn đã được huỷ trước đó' });
    if (booking.status === 'confirmed' && !isAdmin) {
      return res.status(400).json({ message: 'Đơn đã được xác nhận, vui lòng liên hệ khách sạn để huỷ' });
    }

    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    booking.cancelReason = String(req.body.reason || (isAdmin ? 'Khách sạn huỷ đơn' : 'Khách huỷ đơn')).slice(0, 300);
    await booking.save();

    res.json({ message: 'Đã huỷ đơn', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN: xác nhận đơn =====
router.put('/:id/confirm', auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (booking.status === 'cancelled') return res.status(400).json({ message: 'Không thể xác nhận đơn đã huỷ' });

    booking.status = 'confirmed';
    await booking.save();
    res.json({ message: 'Đã xác nhận đơn', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
