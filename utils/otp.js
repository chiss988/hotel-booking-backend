const crypto = require('crypto');
const Otp = require('../models/Otp');
const { sendMail, otpEmail } = require('./mailer');

const OTP_TTL_MIN = 10;      // mã sống 10 phút
const RESEND_AFTER_SEC = 60; // phải chờ 60 giây mới gửi lại
const MAX_ATTEMPTS = 5;      // nhập sai tối đa 5 lần

const genCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

const hashCode = (code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET || 'luxe-otp').update(String(code)).digest('hex');

const sameHash = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Số giây còn phải chờ trước khi được gửi lại (0 = gửi được)
const waitSeconds = (otp) => {
  if (!otp?.lastSentAt) return 0;
  const passed = (Date.now() - new Date(otp.lastSentAt).getTime()) / 1000;
  return Math.max(0, Math.ceil(RESEND_AFTER_SEC - passed));
};

// Tạo (hoặc thay) mã mới rồi gửi email
const issueOtp = async ({ email, purpose, payload, name }) => {
  const code = genCode();
  await Otp.findOneAndUpdate(
    { email, purpose },
    {
      codeHash: hashCode(code),
      ...(payload !== undefined ? { payload } : {}),
      attempts: 0,
      lastSentAt: new Date(),
      expiresAt: new Date(Date.now() + OTP_TTL_MIN * 60 * 1000),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const mail = otpEmail(code, purpose, name);
  try {
    await sendMail({ to: email, ...mail });
  } catch (err) {
    await Otp.deleteOne({ email, purpose });
    throw err;
  }
};

// Kiểm tra mã. Trả về { ok, otp } hoặc { ok:false, message }
const checkOtp = async ({ email, purpose, code }) => {
  const otp = await Otp.findOne({ email, purpose });
  if (!otp || otp.expiresAt < new Date()) {
    return { ok: false, message: 'Mã đã hết hạn, vui lòng gửi lại mã mới' };
  }
  if (otp.attempts >= MAX_ATTEMPTS) {
    return { ok: false, message: 'Bạn đã nhập sai quá nhiều lần, vui lòng gửi lại mã mới' };
  }
  if (!sameHash(hashCode(String(code || '').trim()), otp.codeHash)) {
    otp.attempts += 1;
    await otp.save();
    const left = MAX_ATTEMPTS - otp.attempts;
    return {
      ok: false,
      message: left > 0 ? `Mã không đúng, bạn còn ${left} lần thử` : 'Bạn đã nhập sai quá nhiều lần, vui lòng gửi lại mã mới',
    };
  }
  return { ok: true, otp };
};

module.exports = { issueOtp, checkOtp, waitSeconds, RESEND_AFTER_SEC };
