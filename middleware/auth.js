const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Kiểm tra token + tài khoản còn tồn tại + phiên còn hiệu lực (đổi mật khẩu / xoá tài khoản sẽ đá phiên cũ)
const auth = async (req, res, next) => {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  if (!token) {
    return res.status(401).json({ message: 'Vui lòng đăng nhập', code: 'NO_TOKEN' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại', code: 'TOKEN_EXPIRED' });
  }

  try {
    const user = await User.findById(decoded.id).select('role tokenVersion').lean();
    if (!user) {
      return res.status(401).json({ message: 'Tài khoản không còn tồn tại', code: 'USER_GONE' });
    }
    if ((user.tokenVersion || 0) !== (decoded.tv || 0)) {
      return res.status(401).json({ message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại', code: 'TOKEN_REVOKED' });
    }
    req.user = { id: String(user._id), role: user.role };
    next();
  } catch (err) {
    res.status(500).json({ message: 'Lỗi server' });
  }
};

const adminOnly = (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Chỉ Admin mới có quyền truy cập' });
  }
  next();
};

module.exports = { auth, adminOnly };
