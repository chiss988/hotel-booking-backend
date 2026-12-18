const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Review = require('../models/Review');
const Booking = require('../models/Booking');
const Room = require('../models/Room');
const { auth } = require('../middleware/auth');

// Tính lại điểm trung bình của phòng
const refreshRoomRating = async (roomId) => {
  const [agg] = await Review.aggregate([
    { $match: { room: new mongoose.Types.ObjectId(String(roomId)) } },
    { $group: { _id: '$room', avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Room.findByIdAndUpdate(roomId, {
    ratingAvg: agg ? Math.round(agg.avg * 10) / 10 : 0,
    ratingCount: agg ? agg.count : 0,
  });
};

// Khách đánh giá phòng (mỗi đơn đã xác nhận được đánh giá 1 lần)
router.post('/', auth, async (req, res) => {
  try {
    const { bookingId, comment } = req.body;
    const rating = Number(req.body.rating);
    if (!mongoose.isValidObjectId(bookingId)) return res.status(400).json({ message: 'Đơn không hợp lệ' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ message: 'Vui lòng chọn từ 1 đến 5 sao' });
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) return res.status(404).json({ message: 'Không tìm thấy đơn' });
    if (String(booking.user) !== String(req.user.id)) return res.status(403).json({ message: 'Không có quyền' });
    const stayed =
      booking.status === 'completed' ||
      (['confirmed', 'checked_in'].includes(booking.status) && new Date(booking.checkOut) <= new Date());
    if (!stayed) {
      return res.status(400).json({ message: 'Bạn có thể đánh giá sau khi kết thúc kỳ nghỉ' });
    }
    if (await Review.exists({ booking: booking._id })) {
      return res.status(400).json({ message: 'Bạn đã đánh giá đơn này rồi' });
    }

    const review = await Review.create({
      user: req.user.id,
      room: booking.room,
      booking: booking._id,
      rating,
      comment: String(comment || '').trim().slice(0, 1000),
    });
    await refreshRoomRating(booking.room);

    res.status(201).json({ message: 'Cảm ơn bạn đã đánh giá', review });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Danh sách đánh giá của 1 phòng (ai cũng xem được)
router.get('/room/:roomId', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.roomId)) return res.json([]);
    const reviews = await Review.find({ room: req.params.roomId })
      .populate('user', 'name')
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(reviews);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
