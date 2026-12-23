const { createHash } = require('node:crypto');
const Order = require('../models/order');
const Cart = require('../models/cart');

const currency = 'usd';
const unpaidStatuses = ['pending', 'payment_failed'];

class CheckoutError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function findCheckout(owner, requestKey) {
    return Order.findOne({ owner, requestKey }).then(order =>
        order || Order.findOne({ owner, active: true })
    );
}

function cartVersion(cart) {
    const lines = cart.items.map(line => line.id + ':' + line.quantity).sort();
    return createHash('sha256').update(lines.join(',')).digest('hex');
}

async function getOrder(owner, requestKey, returnOrigin, version) {
    const existing = await findCheckout(owner, requestKey);
    if (existing) return existing;

    const cart = await Cart.findOne({ owner }).populate('items.item');
    if (!cart || !cart.items.length) throw new CheckoutError(409, 'Your cart is empty.');
    if (cartVersion(cart) !== version) throw new CheckoutError(409, 'Your cart changed. Reload it before checkout.');
    if (cart.items.length > 100) throw new CheckoutError(409, 'Checkout supports up to 100 cart lines.');

    const items = cart.items.map(line => {
        const product = line.item;
        const quantity = line.quantity;
        const unitAmount = product && Math.round(product.price * 100);
        if (!product || !product.name || !Number.isSafeInteger(unitAmount) || unitAmount <= 0 ||
            !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
            throw new CheckoutError(409, 'Remove unavailable products from your cart before checkout.');
        }
        return { cartItem: line._id, product: product._id, name: product.name, quantity, unitAmount };
    });

    const totalAmount = items.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
    if (!Number.isSafeInteger(totalAmount) || totalAmount < 50 || totalAmount > 99999999) {
        throw new CheckoutError(409, 'The order total is outside the supported USD payment range.');
    }

    try {
        return await Order.create({ owner, requestKey, items, currency, totalAmount, returnOrigin });
    } catch (error) {
        if (error.code !== 11000) throw error;
        const winner = await findCheckout(owner, requestKey);
        if (winner) return winner;
        throw new CheckoutError(409, 'Your checkout changed. Reload your cart and try again.');
    }
}

function sessionMatches(order, session) {
    return session.livemode === false && session.mode === 'payment' &&
        session.client_reference_id === order.id && session.metadata?.orderId === order.id &&
        session.currency === order.currency && session.amount_total === order.totalAmount &&
        typeof session.id === 'string' && session.id.startsWith('cs_test_') &&
        (!order.stripeSessionId || order.stripeSessionId === session.id);
}

async function ensureSession(stripe, order) {
    if (order.stripeSessionId) return stripe.checkout.sessions.retrieve(order.stripeSessionId);
    if (Date.now() - order.createdAt.getTime() > 23 * 60 * 60 * 1000) {
        throw new CheckoutError(409, 'This payment attempt needs reconciliation before it can be retried.');
    }

    const orderUrl = order.returnOrigin + '/orders/' + order.id;
    const metadata = { orderId: order.id };
    const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        client_reference_id: order.id,
        metadata,
        payment_intent_data: { metadata },
        success_url: orderUrl + '?checkout=return',
        cancel_url: orderUrl + '?checkout=back',
        line_items: order.items.map(line => ({
            quantity: line.quantity,
            price_data: {
                currency: order.currency,
                unit_amount: line.unitAmount,
                product_data: { name: line.name }
            }
        }))
    }, { idempotencyKey: 'checkout-order-' + order.id });

    if (!sessionMatches(order, session)) throw new Error('Stripe session does not match the order.');
    const saved = await Order.updateOne({
        _id: order._id,
        $or: [{ stripeSessionId: { $exists: false } }, { stripeSessionId: session.id }]
    }, { $set: { stripeSessionId: session.id } });
    if (!saved.matchedCount) throw new Error('Order is already linked to a different Stripe session.');
    return session;
}

async function completeOrder(order, session) {
    const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (typeof paymentIntentId !== 'string') throw new Error('Paid session is missing its PaymentIntent.');

    await Order.updateOne({
        _id: order._id,
        status: { $in: unpaidStatuses },
        $or: [{ stripeSessionId: { $exists: false } }, { stripeSessionId: session.id }]
    }, { $set: {
        status: 'paid',
        stripeSessionId: session.id,
        stripePaymentIntentId: paymentIntentId,
        paidAt: new Date()
    } });

    const paid = await Order.findOne({ _id: order._id, status: 'paid', stripeSessionId: session.id });
    if (!paid || !paid.active) return;

    const lineIds = paid.items.map(line => line.cartItem);
    // An atomic cart update preserves lines added after checkout and makes a retry harmless.
    await Cart.updateOne({ owner: paid.owner }, [
        { $set: { items: {
            $filter: { input: '$items', as: 'line', cond: { $not: [{ $in: ['$$line._id', lineIds] }] } }
        } } },
        { $set: { total: { $round: [{ $sum: '$items.price' }, 2] } } }
    ]);
    await Order.updateOne({ _id: paid._id, status: 'paid' }, { $set: { active: false } });
}

async function reconcileSession(order, session) {
    if (!sessionMatches(order, session)) throw new Error('Stripe session does not match the order.');
    if (session.status === 'complete' && session.payment_status === 'paid') {
        await completeOrder(order, session);
    } else if (session.status === 'expired' && session.payment_status === 'unpaid') {
        await Order.updateOne({
            _id: order._id,
            status: { $in: unpaidStatuses },
            $or: [{ stripeSessionId: { $exists: false } }, { stripeSessionId: session.id }]
        }, { $set: { status: 'cancelled', active: false, stripeSessionId: session.id } });
    } else if (session.status === 'open' && session.payment_status === 'unpaid') {
        const intent = session.payment_intent;
        if (intent?.livemode === false && intent.status === 'requires_payment_method' && intent.last_payment_error) {
            await Order.updateOne({
                _id: order._id, status: 'pending', active: true, stripeSessionId: session.id
            }, { $set: { status: 'payment_failed' } });
        }
    }
}

async function cancelCheckout(stripe, order) {
    let session = await ensureSession(stripe, order);
    if (!sessionMatches(order, session)) throw new Error('Stripe session does not match the order.');
    if (session.status === 'open') {
        try {
            session = await stripe.checkout.sessions.expire(session.id);
        } catch (error) {
            // A payment or another cancellation can win while the expire request is in flight.
            session = await stripe.checkout.sessions.retrieve(session.id);
            if (session.status === 'open') throw error;
        }
    }
    await reconcileSession(order, session);
}

async function handleEvent(event) {
    if (event.livemode !== false) return;
    const object = event.data.object;
    const orderId = object.metadata?.orderId;
    if (typeof orderId !== 'string' || !/^[a-f0-9]{24}$/.test(orderId)) return;

    switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.expired': {
            const order = await Order.findById(orderId);
            if (order) await reconcileSession(order, object);
            break;
        }
        case 'payment_intent.payment_failed':
            if (object.livemode !== false) return;
            await Order.updateOne({
                _id: orderId,
                status: 'pending',
                active: true,
                currency: object.currency,
                totalAmount: object.amount
            }, { $set: { status: 'payment_failed' } });
            break;
    }
}

module.exports = { CheckoutError, cartVersion, getOrder, ensureSession, reconcileSession, cancelCheckout, handleEvent };
