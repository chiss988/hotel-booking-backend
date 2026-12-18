const mongoose = require('mongoose');

// Mã giảm giá
const voucherSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  description: { type: String, default: '' },
  type: { type: String, enum: ['percent', 'fixed'], default: 'percent' }, // % hoặc số tiền
  value: { type: Number, required: true, min: 0 },
  maxDiscount: { type: Number, default: 0 },   // giảm tối đa (0 = không giới hạn), dùng cho loại %
  minOrder: { type: Number, default: 0 },      // tổng tiền phòng tối thiểu
  startsAt: { type: Date },
  endsAt: { type: Date },
  usageLimit: { type: Number, default: 0 },    // số lượt dùng tối đa (0 = không giới hạn)
  usedCount: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('Voucher', voucherSchema);
