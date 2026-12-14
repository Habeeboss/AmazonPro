const { Schema, model } = require('mongoose');

const lineSchema = new Schema({
    cartItem: { type: Schema.Types.ObjectId, required: true },
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitAmount: { type: Number, required: true }
}, { _id: false });

const orderSchema = new Schema({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestKey: { type: String, required: true },
    active: { type: Boolean, default: true },
    status: {
        type: String,
        enum: ['pending', 'payment_failed', 'paid', 'cancelled'],
        default: 'pending'
    },
    items: { type: [lineSchema], required: true },
    currency: { type: String, required: true },
    totalAmount: { type: Number, required: true },
    returnOrigin: { type: String, required: true },
    stripeSessionId: String,
    stripePaymentIntentId: String,
    paidAt: Date
}, { timestamps: true });

orderSchema.index({ owner: 1, requestKey: 1 }, { unique: true });
orderSchema.index({ owner: 1 }, { unique: true, partialFilterExpression: { active: true } });
orderSchema.index({ owner: 1, createdAt: -1 });
orderSchema.index({ stripeSessionId: 1 }, { unique: true, sparse: true });

module.exports = model('Order', orderSchema);
