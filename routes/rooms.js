const express = require('express');
const router = express.Router();
const Room = require('../models/Room');
const { auth, adminOnly } = require('../middleware/auth');

// Lấy tất cả phòng (public)
router.get('/', async (req, res) => {
  try {
    const rooms = await Room.find({ available: true });
    res.json(rooms);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Lấy chi tiết 1 phòng
router.get('/:id', async (req, res) => {
  try {
    const room = await Room.findById(req.params.id);
    if (!room) return res.status(404).json({ message: 'Không tìm thấy phòng' });
    res.json(room);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: Thêm phòng mới
router.post('/', auth, adminOnly, async (req, res) => {
  try {
    const room = new Room(req.body);
    await room.save();
    res.status(201).json(room);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: Cập nhật phòng
router.put('/:id', auth, adminOnly, async (req, res) => {
  try {
    const room = await Room.findByIdAndUpdate(req.params.id, req.body, { new: true });
    res.json(room);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: Xóa phòng
router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    await Room.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xóa phòng' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;