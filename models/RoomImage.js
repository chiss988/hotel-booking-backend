const mongoose = require('mongoose');

// Ảnh phòng lưu thẳng trong MongoDB (Render free không giữ file trên ổ đĩa)
const roomImageSchema = new mongoose.Schema({
  data: { type: Buffer, required: true },
  contentType: { type: String, required: true },
  size: { type: Number, default: 0 },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', default: null }
}, { timestamps: true });

module.exports = mongoose.model('RoomImage', roomImageSchema);
