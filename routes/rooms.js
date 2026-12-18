const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const Room = require('../models/Room');
const RoomImage = require('../models/RoomImage');
const Booking = require('../models/Booking');
const { expireStaleBookings, ACTIVE_STATUSES } = require('../utils/booking');
const { auth, adminOnly } = require('../middleware/auth');

const IMG_PREFIX = '/api/rooms/images/';
const MAX_IMAGES = 6;

// Nhận ảnh vào bộ nhớ (tối đa 6 ảnh, mỗi ảnh 5MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: MAX_IMAGES },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Chỉ chấp nhận file ảnh'));
  },
});

// '/api/rooms/images/<id>' -> '<id>'
const toImageId = (p) =>
  typeof p === 'string' && p.startsWith(IMG_PREFIX) ? p.slice(IMG_PREFIX.length) : null;

// Chỉ giữ các ảnh hợp lệ đã upload lên server
const cleanImages = (images) =>
  (Array.isArray(images) ? images : [])
    .filter((p) => mongoose.isValidObjectId(toImageId(p)))
    .slice(0, MAX_IMAGES);

const pickRoomFields = (body) => {
  const data = {};
  ['name', 'type', 'description'].forEach((k) => {
    if (body[k] !== undefined) data[k] = String(body[k]).trim();
  });
  if (body.price !== undefined) data.price = Number(body.price);
  if (body.capacity !== undefined) data.capacity = Number(body.capacity);
  if (body.available !== undefined) data.available = Boolean(body.available);
  if (body.amenities !== undefined) {
    data.amenities = (Array.isArray(body.amenities) ? body.amenities : [])
      .map((a) => String(a).trim())
      .filter(Boolean)
      .slice(0, 30);
  }
  if (body.area !== undefined) data.area = Math.max(0, Number(body.area) || 0);
  if (body.bedType !== undefined) data.bedType = String(body.bedType).trim().slice(0, 60);
  if (body.images !== undefined) {
    data.images = cleanImages(body.images);
    data.image = data.images[0] || '';
  }
  return data;
};

// ===== ẢNH =====

// Admin: upload ảnh (field 'images'), trả về danh sách đường dẫn
router.post('/upload', auth, adminOnly, (req, res) => {
  upload.array('images', MAX_IMAGES)(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message });
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ message: 'Chưa chọn ảnh' });
      }
      const docs = await RoomImage.insertMany(
        req.files.map((f) => ({ data: f.buffer, contentType: f.mimetype, size: f.size }))
      );
      res.status(201).json({ images: docs.map((d) => IMG_PREFIX + d._id) });
    } catch (e) {
      res.status(500).json({ message: 'Lỗi server khi lưu ảnh' });
    }
  });
});

// Public: xem ảnh
router.get('/images/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
    const img = await RoomImage.findById(req.params.id);
    if (!img) return res.status(404).end();
    res.set('Content-Type', img.contentType);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(img.data);
  } catch (e) {
    res.status(500).end();
  }
});

// ===== PHÒNG =====

// Public: danh sách phòng
// Có thể lọc phòng còn trống: /api/rooms?checkIn=...&checkOut=...&guests=2
router.get('/', async (req, res) => {
  try {
    const filter = {};
    const guests = Number(req.query.guests) || 0;
    if (guests > 0) filter.capacity = { $gte: guests };

    const ci = req.query.checkIn ? new Date(req.query.checkIn) : null;
    const co = req.query.checkOut ? new Date(req.query.checkOut) : null;
    if (ci && co && !isNaN(ci) && !isNaN(co) && co > ci) {
      await expireStaleBookings();
      const busy = await Booking.distinct('room', {
        status: { $in: ACTIVE_STATUSES },
        checkIn: { $lt: co },
        checkOut: { $gt: ci },
      });
      filter._id = { $nin: busy };
      filter.available = { $ne: false };
    }

    const rooms = await Room.find(filter).sort({ createdAt: -1 });
    res.json(rooms);
  } catch (e) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Public: các khoảng ngày đã có người đặt (để app làm mờ ngày không chọn được)
router.get('/:id/booked-dates', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.json([]);
    await expireStaleBookings();
    const bookings = await Booking.find({
      room: req.params.id,
      status: { $in: ACTIVE_STATUSES },
      checkOut: { $gte: new Date() },
    }).select('checkIn checkOut -_id').sort({ checkIn: 1 });
    res.json(bookings);
  } catch (e) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Public: chi tiết phòng
router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: 'Không tìm thấy phòng' });
    }
    const room = await Room.findById(req.params.id);
    if (!room) return res.status(404).json({ message: 'Không tìm thấy phòng' });
    res.json(room);
  } catch (e) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Admin: thêm phòng
router.post('/', auth, adminOnly, async (req, res) => {
  try {
    const room = await Room.create(pickRoomFields(req.body));
    await RoomImage.updateMany(
      { _id: { $in: room.images.map(toImageId) } },
      { room: room._id }
    );
    res.status(201).json(room);
  } catch (e) {
    res.status(400).json({ message: e.message || 'Không tạo được phòng' });
  }
});

// Admin: sửa phòng (xoá luôn ảnh cũ bị bỏ ra)
router.put('/:id', auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: 'Không tìm thấy phòng' });
    }
    const old = await Room.findById(req.params.id);
    if (!old) return res.status(404).json({ message: 'Không tìm thấy phòng' });

    const room = await Room.findByIdAndUpdate(req.params.id, pickRoomFields(req.body), {
      new: true,
      runValidators: true,
    });

    const keep = new Set(room.images);
    const removedIds = (old.images || []).filter((p) => !keep.has(p)).map(toImageId).filter(Boolean);
    if (removedIds.length) await RoomImage.deleteMany({ _id: { $in: removedIds } });
    await RoomImage.updateMany({ _id: { $in: room.images.map(toImageId) } }, { room: room._id });

    res.json(room);
  } catch (e) {
    res.status(400).json({ message: e.message || 'Không cập nhật được phòng' });
  }
});

// Admin: xoá phòng + ảnh của phòng
router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: 'Không tìm thấy phòng' });
    }
    const upcoming = await Booking.exists({
      room: req.params.id,
      status: { $in: ['paid', 'confirmed'] },
      checkOut: { $gte: new Date() },
    });
    if (upcoming) {
      return res.status(400).json({ message: 'Phòng đang có đơn đặt sắp tới, không thể xoá. Hãy huỷ các đơn đó trước.' });
    }
    const room = await Room.findByIdAndDelete(req.params.id);
    if (!room) return res.status(404).json({ message: 'Không tìm thấy phòng' });
    await RoomImage.deleteMany({
      $or: [{ room: room._id }, { _id: { $in: (room.images || []).map(toImageId).filter(Boolean) } }],
    });
    res.json({ message: 'Đã xoá phòng' });
  } catch (e) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
