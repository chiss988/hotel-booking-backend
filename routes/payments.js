const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const { reserveNights, addPayment, balanceOf, AUTO_CONFIRM } = require('../utils/booking');
const { notifyBooking, fmtVND } = require('../utils/notify');

// SePay gọi vào đây mỗi khi tài khoản ngân hàng có tiền vào
// Cấu hình trên my.sepay.vn: URL = https://<server>/api/payments/sepay-webhook, xác thực = API Key
router.post('/sepay-webhook', async (req, res) => {
  const expected = String(process.env.SEPAY_API_KEY || '').trim();
  const header = String(req.header('Authorization') || '').trim();
  const received = header.replace(/^apikey\s+/i, '').trim(); // chấp nhận Apikey / ApiKey / apikey

  if (!expected) {
    console.error('❌ SePay webhook: chưa cấu hình SEPAY_API_KEY trên server');
    return res.status(401).json({ success: false, message: 'Server chưa cấu hình API key' });
  }
  if (received !== expected) {
    console.error(`❌ SePay webhook: sai API key (nhận ${received.length} ký tự, server dùng ${expected.length} ký tự)`);
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  try {
    const t = req.body || {};
    console.log('💳 SePay webhook:', t.id, t.transferType, t.transferAmount, t.content);

    if (t.transferType !== 'in') return res.json({ success: true });

    // Tìm mã đơn LX...... trong nội dung chuyển khoản
    const text = `${t.code || ''} ${t.content || ''} ${t.description || ''}`.toUpperCase();
    const match = text.match(/LX[A-Z0-9]{6}/);
    if (!match) return res.json({ success: true });

    // Chống ghi nhận trùng khi SePay gửi lại cùng giao dịch
    const txnId = t.id != null ? String(t.id) : '';
    if (txnId && (await Booking.exists({ $or: [{ sepayTxnId: txnId }, { 'payments.txnId': txnId }] }))) {
      return res.json({ success: true });
    }

    const booking = await Booking.findOne({ paymentCode: match[0] });
    if (!booking) return res.json({ success: true });

    const amount = Number(t.transferAmount) || 0;
    if (amount <= 0) return res.json({ success: true });

    // ===== Khoản đầu tiên: cọc / trả trước toàn bộ =====
    if (!booking.paymentConfirmed) {
      if (amount < booking.depositAmount) {
        booking.paymentNote = `Nhận ${fmtVND(amount)}, chưa đủ số tiền cần thanh toán ${fmtVND(booking.depositAmount)}`;
        await booking.save();
        return res.json({ success: true });
      }

      booking.paymentConfirmed = true;
      booking.paidAmount = amount;
      booking.paidAt = new Date();
      booking.sepayTxnId = txnId;
      addPayment(booking, {
        amount,
        method: 'transfer',
        source: 'online',
        txnId,
        note: booking.paymentOption === 'full' ? 'Thanh toán trước toàn bộ' : 'Đặt cọc',
      });

      let reopened = true;
      if (booking.status === 'cancelled') {
        // Tiền về sau khi đơn đã hết hạn: mở lại đơn nếu phòng vẫn trống
        reopened = await reserveNights(booking);
        if (!reopened) {
          booking.paymentNote = 'Nhận tiền sau khi đơn hết hạn và phòng đã có người đặt – cần hoàn tiền cho khách';
        } else {
          booking.cancelledAt = undefined;
          booking.cancelReason = '';
        }
      }
      if (reopened && ['pending', 'cancelled'].includes(booking.status)) {
        if (AUTO_CONFIRM) {
          booking.status = 'confirmed';
          booking.confirmedAt = new Date();
        } else {
          booking.status = 'paid';
        }
      }
      await booking.save();

      if (reopened) {
        await booking.populate('room');
        const full = balanceOf(booking) === 0;
        await notifyBooking(booking, {
          title: AUTO_CONFIRM ? 'Đặt phòng thành công' : 'Đã nhận tiền đặt cọc',
          body:
            `Khách sạn đã nhận ${fmtVND(amount)} cho đơn ${booking.paymentCode}. ` +
            (full ? 'Bạn đã thanh toán đủ, chỉ cần xuất trình mã đơn khi nhận phòng. ' : `Phần còn lại ${fmtVND(balanceOf(booking))} thanh toán khi nhận/trả phòng. `) +
            (AUTO_CONFIRM ? 'Đơn của bạn đã được xác nhận.' : 'Đơn đang chờ khách sạn xác nhận.'),
          email: true,
        });
      }
      return res.json({ success: true });
    }

    // ===== Khoản trả thêm (thanh toán phần còn lại bằng QR) =====
    addPayment(booking, { amount, method: 'transfer', source: 'online', txnId, note: 'Thanh toán phần còn lại' });
    if (booking.status === 'cancelled') {
      booking.paymentNote = `Nhận thêm ${fmtVND(amount)} sau khi đơn đã huỷ – cần hoàn tiền cho khách`;
    }
    await booking.save();
    await booking.populate('room');
    const left = balanceOf(booking);
    await notifyBooking(booking, {
      title: left === 0 ? 'Đã thanh toán đủ' : 'Đã nhận thanh toán',
      body: `Khách sạn đã nhận ${fmtVND(amount)} cho đơn ${booking.paymentCode}. ` +
        (left === 0 ? 'Bạn đã thanh toán đủ tiền phòng.' : `Còn lại ${fmtVND(left)}.`),
    });

    res.json({ success: true });
  } catch (err) {
    console.error('❌ Lỗi xử lý webhook:', err);
    res.status(500).json({ success: false });
  }
});

module.exports = router;
