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
  // Thông tin thêm
  amenities: {
    type: [String], // VD: ['wifi', 'ac', 'bathtub']
    default: []
  },
  area: {
    type: Number, // m²
    default: 0
  },
  bedType: {
    type: String, // VD: '1 giường đôi'
    default: ''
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

roomSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Room', roomSchema);
