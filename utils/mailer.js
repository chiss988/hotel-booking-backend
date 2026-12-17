// Gửi email qua Brevo bằng HTTPS (Render bản miễn phí chặn cổng SMTP nên không dùng nodemailer được)
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

const sendMail = async ({ to, subject, html, text }) => {
  const apiKey = process.env.BREVO_API_KEY;

  // Chưa cấu hình Brevo: in mã ra log để test
  if (!apiKey || !process.env.MAIL_FROM) {
    console.log(`📧 [CHƯA CẤU HÌNH BREVO] Gửi tới ${to} | ${subject}\n${text}`);
    return { dev: true };
  }

  const res = await fetch(BREVO_URL, {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: process.env.MAIL_FROM_NAME || 'LUXE Hotel', email: process.env.MAIL_FROM },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('❌ Brevo lỗi', res.status, body);
    throw new Error('Không gửi được email, vui lòng thử lại sau');
  }
  return res.json();
};

// Mẫu email chứa mã OTP
const otpEmail = (code, purpose, name) => {
  const title = purpose === 'reset' ? 'Đặt lại mật khẩu' : 'Xác nhận email';
  const intro = purpose === 'reset'
    ? 'Bạn vừa yêu cầu đặt lại mật khẩu tài khoản LUXE Hotel.'
    : 'Cảm ơn bạn đã đăng ký tài khoản LUXE Hotel.';
  const greet = name ? `Xin chào ${name},` : 'Xin chào,';

  const html = `
  <div style="background:#F8FAFC;padding:32px 0;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0">
      <div style="background:#070B14;padding:28px;text-align:center">
        <div style="color:#D4AF37;font-size:28px;letter-spacing:12px;font-weight:300">LUXE</div>
        <div style="width:48px;height:1px;background:#D4AF37;margin:12px auto"></div>
        <div style="color:#A1A1AA;font-size:11px;letter-spacing:6px">HOTEL</div>
      </div>
      <div style="padding:28px">
        <h2 style="margin:0 0 12px;color:#0F172A;font-size:20px">${title}</h2>
        <p style="color:#475569;font-size:15px;line-height:22px;margin:0 0 6px">${greet}</p>
        <p style="color:#475569;font-size:15px;line-height:22px;margin:0 0 20px">${intro} Mã xác nhận của bạn là:</p>
        <div style="text-align:center;margin:0 0 20px">
          <span style="display:inline-block;background:#FBF6E9;border:1px solid #E9D9A6;color:#0F172A;font-size:32px;letter-spacing:10px;font-weight:700;padding:14px 22px;border-radius:12px">${code}</span>
        </div>
        <p style="color:#64748B;font-size:13px;line-height:20px;margin:0">Mã có hiệu lực trong 10 phút. Nếu không phải bạn thực hiện, hãy bỏ qua email này.</p>
      </div>
    </div>
  </div>`;

  const text = `${greet}\n${intro}\nMã xác nhận: ${code}\nMã có hiệu lực trong 10 phút.`;
  return { subject: `[LUXE] Mã ${title.toLowerCase()}: ${code}`, html, text };
};

module.exports = { sendMail, otpEmail };
