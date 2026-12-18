const mongoose = require('mongoose');

// Mỗi đêm của 1 đơn đang giữ phòng = 1 bản ghi.
// Chỉ mục duy nhất (room + night) giúp MongoDB tự chặn 2 người đặt trùng cùng lúc.
const bookingNightSchema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  night: { type: String, required: true }, // 'YYYY-MM-DD' theo giờ Việt Nam
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
});

bookingNightSchema.index({ room: 1, night: 1 }, { unique: true });

module.exports = mongoose.model('BookingNight', bookingNightSchema);
