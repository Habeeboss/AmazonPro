const { Schema, model } = require('mongoose');

const schema = new Schema({
    _id: String,
    digest: { type: String, required: true },
    attempts: { type: Number, required: true },
    sentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 }
});

module.exports = model('EmailOtp', schema);
