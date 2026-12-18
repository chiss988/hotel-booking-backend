const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Otp = require('../models/Otp');
const { auth } = require('../middleware/auth');
const { issueOtp, checkOtp, waitSeconds, RESEND_AFTER_SEC } = require('../utils/otp');
const { loginLimiter, otpLimiter, verifyLimiter } = require('../utils/rateLimits');
const Booking = require('../models/Booking');
const Notification = require('../models/Notification');
const { releaseNights } = require('../utils/booking');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^0\d{9}$/;

const normEmail = (e) => String(e || '').trim().toLowerCase();

const signToken = (user) =>
  jwt.sign({ id: user._id, role: user.role, tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '30d' });

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  phone: user.phone || '',
});

// ===== ĐĂNG KÝ (2 bước: gửi mã -> xác nhận mã) =====

// Bước 1: kiểm tra thông tin, gửi mã OTP về email
router.post('/register/send-otp', otpLimiter, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = normEmail(req.body.email);
    const password = String(req.body.password || '');
    const phone = String(req.body.phone || '').trim();

    if (!name) return res.status(400).json({ message: 'Vui lòng nhập họ tên' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ message: 'Email không hợp lệ' });
    if (password.length < 6) return res.status(400).json({ message: 'Mật khẩu tối thiểu 6 ký tự' });
    if (phone && !PHONE_RE.test(phone)) return res.status(400).json({ message: 'Số điện thoại không hợp lệ' });

    if (await User.exists({ email })) {
      return res.status(400).json({ message: 'Email đã được đăng ký' });
    }

    const existing = await Otp.findOne({ email, purpose: 'register' });
    const wait = waitSeconds(existing);
    if (wait > 0) {
      return res.status(429).json({ message: `Vui lòng chờ ${wait} giây để gửi lại mã`, resendAfter: wait });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await issueOtp({ email, purpose: 'register', payload: { name, passwordHash, phone }, name });

    res.json({ message: 'Đã gửi mã xác nhận tới email của bạn', email, resendAfter: RESEND_AFTER_SEC });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Lỗi server' });
  }
});

// Gửi lại mã đăng ký
router.post('/register/resend', otpLimiter, async (req, res) => {
  try {
    const email = normEmail(req.body.email);
    const otp = await Otp.findOne({ email, purpose: 'register' });
    if (!otp) {
      return res.status(400).json({ message: 'Phiên đăng ký đã hết hạn, vui lòng đăng ký lại' });
    }
    const wait = waitSeconds(otp);
    if (wait > 0) {
      return res.status(429).json({ message: `Vui lòng chờ ${wait} giây để gửi lại mã`, resendAfter: wait });
    }
    await issueOtp({ email, purpose: 'register', name: otp.payload?.name });
    res.json({ message: 'Đã gửi lại mã xác nhận', resendAfter: RESEND_AFTER_SEC });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Lỗi server' });
  }
});

// Bước 2: xác nhận mã -> tạo tài khoản
router.post('/register/verify', verifyLimiter, async (req, res) => {
  try {
    const email = normEmail(req.body.email);
    const result = await checkOtp({ email, purpose: 'register', code: req.body.code });
    if (!result.ok) return res.status(400).json({ message: result.message });

    if (await User.exists({ email })) {
      await Otp.deleteOne({ email, purpose: 'register' });
      return res.status(400).json({ message: 'Email đã được đăng ký' });
    }

    const { name, passwordHash, phone } = result.otp.payload || {};
    if (!name || !passwordHash) {
      return res.status(400).json({ message: 'Phiên đăng ký không hợp lệ, vui lòng đăng ký lại' });
    }

    const user = await User.create({ name, email, password: passwordHash, phone: phone || '' });
    await Otp.deleteOne({ email, purpose: 'register' });

    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// Đường đăng ký cũ (không xác nhận email) -> chặn lại
router.post('/register', (req, res) => {
  res.status(400).json({ message: 'Vui lòng cập nhật ứng dụng để đăng ký (cần xác nhận email)' });
});

// ===== ĐĂNG NHẬP =====
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const email = normEmail(req.body.email);
    const password = String(req.body.password || '');

    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Email hoặc mật khẩu không đúng' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Email hoặc mật khẩu không đúng' });

    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== QUÊN MẬT KHẨU =====

// Bước 1: gửi mã (luôn trả lời giống nhau để không lộ email nào đã đăng ký)
router.post('/forgot-password', otpLimiter, async (req, res) => {
  try {
    const email = normEmail(req.body.email);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ message: 'Email không hợp lệ' });

    const user = await User.findOne({ email });
    if (user) {
      const existing = await Otp.findOne({ email, purpose: 'reset' });
      if (waitSeconds(existing) === 0) {
        await issueOtp({ email, purpose: 'reset', payload: {}, name: user.name });
      }
    }

    res.json({
      message: 'Nếu email đã đăng ký, mã xác nhận đã được gửi tới hộp thư của bạn',
      resendAfter: RESEND_AFTER_SEC,
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Lỗi server' });
  }
});

// Bước 2: xác nhận mã + đặt mật khẩu mới
router.post('/reset-password', verifyLimiter, async (req, res) => {
  try {
    const email = normEmail(req.body.email);
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 6) return res.status(400).json({ message: 'Mật khẩu tối thiểu 6 ký tự' });

    const result = await checkOtp({ email, purpose: 'reset', code: req.body.code });
    if (!result.ok) return res.status(400).json({ message: result.message });

    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'Tài khoản không tồn tại' });

    user.password = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = (user.tokenVersion || 0) + 1; // đăng xuất mọi thiết bị đang đăng nhập
    await user.save();
    await Otp.deleteOne({ email, purpose: 'reset' });

    res.json({ message: 'Đặt lại mật khẩu thành công, vui lòng đăng nhập' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== THÔNG TIN TÀI KHOẢN =====
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
    res.json(publicUser(user));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

router.put('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });

    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ message: 'Họ tên không được để trống' });
      user.name = name;
    }
    if (req.body.phone !== undefined) {
      const phone = String(req.body.phone).trim();
      if (phone && !PHONE_RE.test(phone)) return res.status(400).json({ message: 'Số điện thoại không hợp lệ' });
      user.phone = phone;
    }
    await user.save();
    res.json(publicUser(user));
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

// ===== XOÁ TÀI KHOẢN (bắt buộc khi đưa app lên App Store / Google Play) =====
router.delete('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'Không tìm thấy tài khoản' });
    if (user.role === 'admin') return res.status(400).json({ message: 'Không thể xoá tài khoản quản trị từ app' });

    const ok = await bcrypt.compare(String(req.body.password || ''), user.password);
    if (!ok) return res.status(400).json({ message: 'Mật khẩu không đúng' });

    // Còn đơn đã cọc / đã xác nhận / đang ở -> không cho xoá
    const active = await Booking.exists({ user: user._id, status: { $in: ['paid', 'confirmed', 'checked_in'] } });
    if (active) {
      return res.status(400).json({
        message: 'Bạn còn đơn đặt phòng đang hoạt động. Vui lòng hoàn tất hoặc liên hệ khách sạn để huỷ trước khi xoá tài khoản.',
      });
    }

    // Huỷ các đơn chờ cọc, nhả phòng
    const pending = await Booking.find({ user: user._id, status: 'pending' }).select('_id');
    if (pending.length) {
      await Booking.updateMany(
        { _id: { $in: pending.map((b) => b._id) } },
        { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'Khách xoá tài khoản' }
      );
      await releaseNights(pending.map((b) => b._id));
    }

    // Lịch sử đơn được giữ lại để đối soát doanh thu, nhưng không còn gắn với thông tin cá nhân
    await Notification.deleteMany({ user: user._id });
    await Otp.deleteMany({ email: user.email });
    await User.deleteOne({ _id: user._id });

    res.json({ message: 'Tài khoản đã được xoá' });
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
});

module.exports = router;
