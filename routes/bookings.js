const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const Room = require('../models/Room');
const { auth, adminOnly } = require('../middleware/auth');

// User: Tạo đơn đặt phòng + tạo mã QR cọc
router.post('/', auth, async (req, res) => {
  try {
    const { roomId, checkIn, checkOut } = req.body;

    const room = await Room.findById(roomId);
    if (!room) return res.status(404).json({ message: 'Không tìm thấy phòng' });

    const booking = new Booking({
      user: req.user.id,
      room: roomId,
      checkIn,
      checkOut,
      depositAmount: 100000,
      qrCode: `HOTEL-${Date.now()}-${req.user.id.slice(-6)}`
    });

    await booking.save();

    res.status(201).json({
      message: 'Đặt phòng thành công, vui lòng cọc 100.000đ',
      booking,
      qrContent: `Chuyen khoan coc phong ${booking.qrCode} so tien 100000`
    });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// User: Xác nhận đã chuyển khoản (báo thành công ngay)
router.post('/:id/confirm-payment', auth, async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });

    if (booking.user.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Không có quyền' });
    }

    booking.paymentConfirmed = true;
    booking.status = 'paid';
    await booking.save();

    res.json({
      message: 'Thanh toán thành công! Tiền đã về.',
      booking
    });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// User: Xem đơn của mình
router.get('/my-bookings', auth, async (req, res) => {
  try {
    const bookings = await Booking.find({ user: req.user.id })
      .populate('room')
      .sort({ createdAt: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: Xem tất cả đơn
router.get('/', auth, adminOnly, async (req, res) => {
  try {
    const bookings = await Booking.find()
      .populate('user', 'name email')
      .populate('room')
      .sort({ createdAt: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: Xác nhận đơn
router.put('/:id/confirm', auth, adminOnly, async (req, res) => {
  try {
    const booking = await Booking.findByIdAndUpdate(
      req.params.id,
      { status: 'confirmed' },
      { new: true }
    );
    res.json({ message: 'Đã xác nhận đơn', booking });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;