const Notification = require('../models/Notification');
const User = require('../models/User');
const { sendMail } = require('./mailer');

const fmtVND = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const fmtDate = (d) => new Date(d).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

// Mẫu email thông báo đơn đặt phòng
const bookingEmailHtml = (title, intro, booking, roomName) => `
  <div style="background:#F8FAFC;padding:32px 0;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0">
      <div style="background:#070B14;padding:24px;text-align:center">
        <div style="color:#D4AF37;font-size:26px;letter-spacing:12px;font-weight:300">LUXE</div>
        <div style="width:48px;height:1px;background:#D4AF37;margin:10px auto"></div>
        <div style="color:#A1A1AA;font-size:11px;letter-spacing:6px">HOTEL</div>
      </div>
      <div style="padding:26px">
        <h2 style="margin:0 0 10px;color:#0F172A;font-size:20px">${title}</h2>
        <p style="color:#475569;font-size:15px;line-height:22px;margin:0 0 18px">${intro}</p>
        <table style="width:100%;font-size:14px;color:#0F172A;border-collapse:collapse">
          <tr><td style="padding:6px 0;color:#64748B">Mã đơn</td><td style="text-align:right;font-weight:bold">${booking.paymentCode || ''}</td></tr>
          <tr><td style="padding:6px 0;color:#64748B">Phòng</td><td style="text-align:right">${roomName || ''}</td></tr>
          <tr><td style="padding:6px 0;color:#64748B">Nhận phòng</td><td style="text-align:right">${fmtDate(booking.checkIn)} · 14:00</td></tr>
          <tr><td style="padding:6px 0;color:#64748B">Trả phòng</td><td style="text-align:right">${fmtDate(booking.checkOut)} · 12:00</td></tr>
          <tr><td style="padding:6px 0;color:#64748B">Số khách</td><td style="text-align:right">${booking.guests || 1}</td></tr>
          <tr><td style="padding:6px 0;color:#64748B">Tổng tiền phòng</td><td style="text-align:right;font-weight:bold;color:#C9A84C">${fmtVND(booking.totalPrice)}</td></tr>
        </table>
        <p style="color:#94A3B8;font-size:12px;margin:20px 0 0">Vui lòng xuất trình mã đơn khi nhận phòng. Cảm ơn quý khách đã lựa chọn LUXE Hotel.</p>
      </div>
    </div>
  </div>`;

// Tạo thông báo trong app (+ gửi email nếu cần). Không bao giờ làm hỏng luồng chính.
const notifyBooking = async (booking, { title, body, email = false }) => {
  try {
    const userId = booking.user?._id || booking.user;
    await Notification.create({ user: userId, title, body, type: 'booking', booking: booking._id });

    if (email) {
      const user = await User.findById(userId).select('email name');
      if (user?.email) {
        const roomName = booking.room?.name || '';
        await sendMail({
          to: user.email,
          subject: `[LUXE] ${title} – ${booking.paymentCode || ''}`,
          html: bookingEmailHtml(title, body, booking, roomName),
          text: `${title}\n${body}\nMã đơn: ${booking.paymentCode || ''}`,
        });
      }
    }
  } catch (err) {
    console.error('⚠️ Không gửi được thông báo:', err.message);
  }
};

module.exports = { notifyBooking, fmtVND, fmtDate };
