const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  room: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Room',
    required: true
  },
  checkIn: {
    type: Date,
    required: true
  },
  checkOut: {
    type: Date,
    required: true
  },
  depositAmount: {
    type: Number,
    default: 100000
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'cancelled', 'paid'],
    default: 'pending'
  },
  qrCode: {
    type: String,
    default: ''
  },
  paymentConfirmed: {
    type: Boolean,
    default: false
  }
}, { timestamps: true });

module.exports = mongoose.model('Booking', bookingSchema);