const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  type: {
    type: String,
    required: true // Ví dụ: Deluxe, Suite, Standard
  },
  price: {
    type: Number,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  image: {
    type: String,
    default: '' // trường cũ, giữ lại cho tương thích
  },
  images: {
    type: [String], // đường dẫn dạng /api/rooms/images/<id>
    default: []
  },
  capacity: {
    type: Number,
    default: 2
  },
  available: {
    type: Boolean,
    default: true
  },
  // Điểm đánh giá (tự cập nhật khi có đánh giá mới)
  ratingAvg: {
    type: Number,
    default: 0
  },
  ratingCount: {
    type: Number,
    default: 0
  }
}, { timestamps: true });

module.exports = mongoose.model('Room', roomSchema);
