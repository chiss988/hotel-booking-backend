const { rateLimit } = require('express-rate-limit');

const make = (windowMin, limit, message, skip, extra = {}) =>
  rateLimit({
    windowMs: windowMin * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message },
    ...(skip ? { skip } : {}),
    ...extra,
  });

module.exports = {
  // Toàn bộ API: 1000 yêu cầu / 15 phút / IP (không tính tải ảnh phòng)
  apiLimiter: make(15, 1000, 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút', (req) =>
    req.path.startsWith('/rooms/images/')
  ),
  // Đăng nhập: 10 lần / 15 phút / IP (chống dò mật khẩu)
  loginLimiter: make(15, 10, 'Đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút', null, {
    skipSuccessfulRequests: true, // chỉ đếm lần đăng nhập sai
  }),
  // Gửi mã OTP / quên mật khẩu: 6 lần / giờ / IP (chống spam email)
  otpLimiter: make(60, 6, 'Bạn đã yêu cầu gửi mã quá nhiều lần, vui lòng thử lại sau 1 giờ'),
  // Nhập mã OTP: 20 lần / 15 phút / IP
  verifyLimiter: make(15, 20, 'Bạn đã nhập mã quá nhiều lần, vui lòng thử lại sau'),
  // Đặt phòng: 20 đơn / giờ / IP
  bookingLimiter: make(60, 20, 'Bạn đã tạo quá nhiều đơn, vui lòng thử lại sau'),
};
