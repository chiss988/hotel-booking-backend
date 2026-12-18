const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const { apiLimiter } = require('./utils/rateLimits');
require('dotenv').config();

const app = express();

// Render chạy sau proxy -> để lấy đúng IP người dùng cho rate limit
app.set('trust proxy', 1);

// Bảo mật
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // cho phép app/web tải ảnh phòng
// App điện thoại không bị CORS chặn; chỉ trình duyệt web bị giới hạn theo CORS_ORIGINS (nếu có)
const origins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors(origins.length ? { origin: origins } : {}));
app.use(express.json({ limit: '200kb' }));
// Nén JSON trả về (danh sách phòng/đơn nhỏ đi 70–90%). Ảnh JPEG đã nén sẵn nên bỏ qua.
app.use(compression({ filter: (req, res) => !req.path.includes('/rooms/images/') && compression.filter(req, res) }));

// Kết nối MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('✅ Kết nối MongoDB thành công'))
  .catch(err => console.log('❌ Lỗi kết nối MongoDB:', err));

// Webhook thanh toán đặt trước giới hạn tốc độ
app.use('/api/payments', require('./routes/payments'));

// Giới hạn tốc độ cho toàn bộ API còn lại
app.use('/api', apiLimiter);

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/rooms', require('./routes/rooms'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/reviews', require('./routes/reviews'));
app.use('/api/vouchers', require('./routes/vouchers'));
app.use('/api/notifications', require('./routes/notifications'));

// Route ping để chống server ngủ
app.get('/ping', (req, res) => {
  res.json({ status: 'ok', message: 'Server vẫn sống', time: new Date() });
});

// Đường dẫn không tồn tại
app.use('/api', (req, res) => res.status(404).json({ message: 'Không tìm thấy' }));

// Lỗi không lường trước -> không để lộ chi tiết ra ngoài
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('❌ Lỗi:', err);
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Dữ liệu gửi lên quá lớn' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Dữ liệu không hợp lệ' });
  res.status(500).json({ message: 'Lỗi server' });
});

// Dọn đơn quá hạn chạy nền mỗi phút (không bắt người dùng phải chờ)
const { expireStaleBookings } = require('./utils/booking');
setInterval(() => {
  if (mongoose.connection.readyState === 1) expireStaleBookings(true).catch(() => {});
}, 60 * 1000);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server đang chạy trên port ${PORT}`);
});