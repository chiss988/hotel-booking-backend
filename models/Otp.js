const mongoose = require('mongoose');

// Mã OTP gửi qua email (đăng ký / quên mật khẩu)
const otpSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  purpose: { type: String, enum: ['register', 'reset'], required: true },
  codeHash: { type: String, required: true },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} }, // dữ liệu đăng ký tạm
  attempts: { type: Number, default: 0 },
  lastSentAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

otpSchema.index({ email: 1, purpose: 1 }, { unique: true });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 }); // MongoDB tự dọn sau khi hết hạn 1 giờ

module.exports = mongoose.model('Otp', otpSchema);
