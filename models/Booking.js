const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  checkIn: { type: Date, required: true },
  checkOut: { type: Date, required: true },

  // Giá chốt tại thời điểm đặt (đổi giá phòng sau này không ảnh hưởng đơn cũ)
  pricePerNight: { type: Number, default: 0 },
  nights: { type: Number, default: 1 },
  totalPrice: { type: Number, default: 0 },

  depositAmount: { type: Number, default: 100000 },
  status: {
    type: String,
    enum: ['pending', 'paid', 'confirmed', 'cancelled'],
    default: 'pending',
  },

  // Thanh toán cọc qua chuyển khoản (SePay)
  paymentCode: { type: String, unique: true, sparse: true }, // nội dung chuyển khoản, VD: LX7K2M9Q
  qrCode: { type: String, default: '' },                      // giữ lại cho dữ liệu cũ
  paymentConfirmed: { type: Boolean, default: false },
  paidAmount: { type: Number, default: 0 },
  paidAt: { type: Date },
  sepayTxnId: { type: String, index: true, sparse: true },
  paymentNote: { type: String, default: '' },

  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '' },
}, { timestamps: true });

bookingSchema.index({ room: 1, status: 1, checkIn: 1, checkOut: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
