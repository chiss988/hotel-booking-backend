const Voucher = require('../models/Voucher');

// Tính tiền giảm của 1 voucher cho tổng tiền phòng
const calcDiscount = (voucher, subtotal) => {
  let discount = voucher.type === 'percent'
    ? Math.round((subtotal * voucher.value) / 100)
    : voucher.value;
  if (voucher.type === 'percent' && voucher.maxDiscount > 0) discount = Math.min(discount, voucher.maxDiscount);
  return Math.max(0, Math.min(discount, subtotal));
};

// Kiểm tra mã. Trả về { ok, voucher, discount } hoặc { ok:false, message }
const checkVoucher = async (code, subtotal) => {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { ok: false, message: 'Vui lòng nhập mã giảm giá' };

  const voucher = await Voucher.findOne({ code: c });
  if (!voucher || !voucher.active) return { ok: false, message: 'Mã giảm giá không tồn tại hoặc đã ngừng' };

  const now = new Date();
  if (voucher.startsAt && now < voucher.startsAt) return { ok: false, message: 'Mã giảm giá chưa đến thời gian áp dụng' };
  if (voucher.endsAt && now > voucher.endsAt) return { ok: false, message: 'Mã giảm giá đã hết hạn' };
  if (voucher.usageLimit > 0 && voucher.usedCount >= voucher.usageLimit) {
    return { ok: false, message: 'Mã giảm giá đã hết lượt sử dụng' };
  }
  if (subtotal < voucher.minOrder) {
    return { ok: false, message: `Mã chỉ áp dụng cho đơn từ ${voucher.minOrder.toLocaleString('vi-VN')}đ` };
  }

  return { ok: true, voucher, discount: calcDiscount(voucher, subtotal) };
};

// Giữ 1 lượt dùng (an toàn khi nhiều người dùng cùng lúc)
const consumeVoucher = (voucher) =>
  Voucher.findOneAndUpdate(
    {
      _id: voucher._id,
      ...(voucher.usageLimit > 0 ? { usedCount: { $lt: voucher.usageLimit } } : {}),
    },
    { $inc: { usedCount: 1 } },
    { new: true }
  );

const releaseVoucher = (code) =>
  code ? Voucher.updateOne({ code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }) : null;

module.exports = { checkVoucher, consumeVoucher, releaseVoucher, calcDiscount };
