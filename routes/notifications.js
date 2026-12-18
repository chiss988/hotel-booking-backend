const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { auth } = require('../middleware/auth');

// Danh sách thông báo của tôi
router.get('/', auth, async (req, res) => {
  try {
    const list = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(60);
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Số thông báo chưa đọc (cho chấm đỏ trên chuông)
router.get('/unread-count', auth, async (req, res) => {
  try {
    res.json({ count: await Notification.countDocuments({ user: req.user.id, read: false }) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.post('/read-all', auth, async (req, res) => {
  try {
    await Notification.updateMany({ user: req.user.id, read: false }, { read: true });
    res.json({ message: 'OK' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.post('/:id/read', auth, async (req, res) => {
  try {
    if (mongoose.isValidObjectId(req.params.id)) {
      await Notification.updateOne({ _id: req.params.id, user: req.user.id }, { read: true });
    }
    res.json({ message: 'OK' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
