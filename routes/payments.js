const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const { findOverlap } = require('../utils/booking');
const { notifyBooking, fmtVND } = require('../utils/notify');

// SePay gọi vào đây mỗi khi tài khoản ngân hàng có biến động số dư
// Cấu hình trên my.sepay.vn: URL = https://<server>/api/payments/sepay-webhook, xác thực = API Key
router.post('/sepay-webhook', async (req, res) => {
  const expected = process.env.SEPAY_API_KEY;
  const header = String(req.header('Authorization') || '').trim();
  if (!expected || header !== `Apikey ${expected}`) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  try {
    const t = req.body || {};
    console.log('💳 SePay webhook:', t.id, t.transferType, t.transferAmount, t.content);

    // Chỉ quan tâm tiền vào
    if (t.transferType !== 'in') return res.json({ success: true });

    // Tìm mã đơn trong nội dung chuyển khoản (ngân hàng có thể thêm/bớt ký tự nên dò bằng regex)
    const text = `${t.code || ''} ${t.content || ''} ${t.description || ''}`.toUpperCase();
    const match = text.match(/LX[A-Z0-9]{6}/);
    if (!match) return res.json({ success: true });

    // Chống xử lý trùng khi SePay gửi lại
    const txnId = t.id != null ? String(t.id) : '';
    if (txnId && (await Booking.exists({ sepayTxnId: txnId }))) return res.json({ success: true });

    const booking = await Booking.findOne({ paymentCode: match[0] });
    if (!booking || booking.paymentConfirmed) return res.json({ success: true });

    const amount = Number(t.transferAmount) || 0;
    if (amount < booking.depositAmount) {
      booking.paymentNote = `Nhận ${amount}đ, chưa đủ tiền cọc`;
      await booking.save();
      return res.json({ success: true });
    }

    booking.paymentConfirmed = true;
    booking.paidAmount = amount;
    booking.paidAt = new Date();
    booking.sepayTxnId = txnId;

    if (booking.status === 'pending') {
      booking.status = 'paid';
    } else if (booking.status === 'cancelled') {
      // Tiền về sau khi đơn đã hết hạn: mở lại đơn nếu phòng vẫn trống
      const taken = await findOverlap(booking.room, booking.checkIn, booking.checkOut, booking._id);
      if (taken) {
        booking.paymentNote = 'Nhận cọc sau khi đơn hết hạn và phòng đã có người đặt – cần hoàn tiền cho khách';
      } else {
        booking.status = 'paid';
        booking.cancelledAt = undefined;
        booking.cancelReason = '';
      }
    }
    await booking.save();

    if (booking.status === 'paid') {
      await booking.populate('room');
      await notifyBooking(booking, {
        title: 'Đã nhận tiền đặt cọc',
        body: `Khách sạn đã nhận ${fmtVND(amount)} cho đơn ${booking.paymentCode}. Đơn đang chờ khách sạn xác nhận.`,
        email: true,
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('❌ Lỗi xử lý webhook:', err);
    res.status(500).json({ success: false });
  }
});

module.exports = router;
