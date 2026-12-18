const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Voucher = require('../models/Voucher');
const { auth, adminOnly } = require('../middleware/auth');
const { checkVoucher } = require('../utils/voucher');

const pickFields = (body) => {
  const d = {};
  if (body.code !== undefined) d.code = String(body.code).trim().toUpperCase().replace(/\s+/g, '');
  if (body.description !== undefined) d.description = String(body.description).trim();
  if (body.type !== undefined) d.type = body.type === 'fixed' ? 'fixed' : 'percent';
  ['value', 'maxDiscount', 'minOrder', 'usageLimit'].forEach((k) => {
    if (body[k] !== undefined) d[k] = Math.max(0, Number(body[k]) || 0);
  });
  ['startsAt', 'endsAt'].forEach((k) => {
    if (body[k] !== undefined) d[k] = body[k] ? new Date(body[k]) : null;
  });
  if (body.active !== undefined) d.active = Boolean(body.active);
  return d;
};

const validateVoucher = (d) => {
  if (d.code !== undefined && !/^[A-Z0-9_-]{3,20}$/.test(d.code)) return 'Mã gồm 3–20 ký tự chữ/số';
  if (d.type === 'percent' && d.value > 100) return 'Phần trăm giảm tối đa 100%';
  if (d.value !== undefined && d.value <= 0) return 'Giá trị giảm phải lớn hơn 0';
  return null;
};

// Khách: kiểm tra mã trước khi đặt
router.post('/check', auth, async (req, res) => {
  try {
    const subtotal = Math.max(0, Number(req.body.subtotal) || 0);
    const r = await checkVoucher(req.body.code, subtotal);
    if (!r.ok) return res.status(400).json({ message: r.message });
    res.json({
      code: r.voucher.code,
      description: r.voucher.description,
      discount: r.discount,
      total: subtotal - r.discount,
    });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Khách: danh sách ưu đãi đang chạy (để hiển thị gợi ý)
router.get('/active', async (req, res) => {
  try {
    const now = new Date();
    const list = await Voucher.find({
      active: true,
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] },
        { $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gte: now } }] },
      ],
    })
      .select('code description type value maxDiscount minOrder endsAt usageLimit usedCount')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json(list.filter((v) => !(v.usageLimit > 0 && v.usedCount >= v.usageLimit)));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== ADMIN =====
router.get('/', auth, adminOnly, async (req, res) => {
  try {
    res.json(await Voucher.find().sort({ createdAt: -1 }));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.post('/', auth, adminOnly, async (req, res) => {
  try {
    const d = pickFields(req.body);
    if (!d.code || !d.value) return res.status(400).json({ message: 'Vui lòng nhập mã và giá trị giảm' });
    const err = validateVoucher(d);
    if (err) return res.status(400).json({ message: err });
    if (await Voucher.exists({ code: d.code })) return res.status(400).json({ message: 'Mã này đã tồn tại' });
    res.status(201).json(await Voucher.create(d));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.put('/:id', auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy mã' });
    const d = pickFields(req.body);
    const err = validateVoucher(d);
    if (err) return res.status(400).json({ message: err });
    if (d.code && (await Voucher.exists({ code: d.code, _id: { $ne: req.params.id } }))) {
      return res.status(400).json({ message: 'Mã này đã tồn tại' });
    }
    const v = await Voucher.findByIdAndUpdate(req.params.id, d, { new: true });
    if (!v) return res.status(404).json({ message: 'Không tìm thấy mã' });
    res.json(v);
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Không tìm thấy mã' });
    await Voucher.findByIdAndDelete(req.params.id);
    res.json({ message: 'Đã xoá mã giảm giá' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
