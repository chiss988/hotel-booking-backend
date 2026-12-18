const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  checkIn: { type: Date, required: true },
  checkOut: { type: Date, required: true },
  guests: { type: Number, default: 1 },
  specialRequests: { type: String, default: '' },

  // Giá chốt tại thời điểm đặt (đổi giá phòng sau này không ảnh hưởng đơn cũ)
  pricePerNight: { type: Number, default: 0 },
  nights: { type: Number, default: 1 },
  subtotal: { type: Number, default: 0 },     // tiền phòng trước giảm giá
  voucherCode: { type: String, default: '' },
  discount: { type: Number, default: 0 },
  totalPrice: { type: Number, default: 0 },   // sau giảm giá

  depositAmount: { type: Number, default: 100000 },
  status: {
    type: String,
    // pending: chờ cọc | paid: đã cọc | confirmed: đã xác nhận | checked_in: đang ở | completed: đã trả phòng | cancelled: huỷ
    enum: ['pending', 'paid', 'confirmed', 'checked_in', 'completed', 'cancelled'],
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

  confirmedAt: { type: Date },
  checkedInAt: { type: Date },
  completedAt: { type: Date },
  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '' },
}, { timestamps: true });

bookingSchema.index({ room: 1, status: 1, checkIn: 1, checkOut: 1 });
bookingSchema.index({ user: 1, createdAt: -1 });           // đơn của tôi
bookingSchema.index({ status: 1, createdAt: -1 });         // admin lọc theo trạng thái
bookingSchema.index({ createdAt: -1 });                    // admin xem tất cả
bookingSchema.index({ status: 1, paymentConfirmed: 1, createdAt: 1 }); // dọn đơn quá hạn

module.exports = mongoose.model('Booking', bookingSchema);
