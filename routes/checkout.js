const express = require('express');
const Order = require('../models/order');
const { isAuthenticated } = require('../config/passport');
const { checkoutToken, requireCheckoutToken } = require('../middlewares/checkout-token');
const {
    CheckoutError, getOrder, ensureSession, reconcileSession, cancelCheckout, handleEvent
} = require('../services/checkout');

function webhook(stripe, secret) {
    return async (req, res, next) => {
        if (!stripe) return res.sendStatus(503);
        let event;
        try {
            event = stripe.webhooks.constructEvent(req.body, req.get('Stripe-Signature'), secret);
        } catch {
            return res.sendStatus(400);
        }

        try {
            await handleEvent(event);
            res.sendStatus(200);
        } catch (error) {
            next(error);
        }
    };
}

function orderData(order) {
    const { _id, status, totalAmount, currency, createdAt, active, requestKey, items } = order;
    return { _id, status, totalAmount, currency, createdAt, active, requestKey, items };
}

function checkoutRedirect(req, res, destination) {
    if (req.path.startsWith('/api/')) return res.json({ redirect: destination });
    res.redirect(303, destination);
}

function routes(stripe) {
    const router = express.Router();

    function requireStripe(req, res, next) {
        if (!stripe) return res.status(503).send('Configure Stripe sandbox checkout first.');
        next();
    }

    router.post(['/payment', '/api/payment'], isAuthenticated, requireStripe, requireCheckoutToken, async (req, res, next) => {
        const { requestKey } = req.body;
        if (typeof requestKey !== 'string' || !/^[a-f0-9-]{36}$/.test(requestKey)) {
            return res.status(400).send('Reload your cart before starting checkout.');
        }

        let order;
        try {
            const configured = (req.path.startsWith('/api/') && process.env.REACT_STOREFRONT_ORIGIN)
                || process.env.RENDER_EXTERNAL_URL;
            const returnUrl = new URL(configured || 'http://127.0.0.1:' + req.socket.localPort);
            if (!['http:', 'https:'].includes(returnUrl.protocol) || (process.env.RENDER_EXTERNAL_URL && returnUrl.protocol !== 'https:')) {
                throw new Error('Invalid checkout return origin.');
            }
            const returnOrigin = returnUrl.origin;
            order = await getOrder(req.user._id, requestKey, returnOrigin, req.body.cartVersion);
            if (!order.active || order.status === 'paid' || order.requestKey !== requestKey) {
                return checkoutRedirect(req, res, '/orders/' + order.id);
            }
            const session = await ensureSession(stripe, order);
            await reconcileSession(order, session);
            if (session.status === 'open') {
                const url = new URL(session.url);
                if (url.origin !== 'https://checkout.stripe.com') throw new Error('Unexpected checkout URL.');
                return checkoutRedirect(req, res, url.href);
            }
            checkoutRedirect(req, res, '/orders/' + order.id);
        } catch (error) {
            if (error instanceof CheckoutError) {
                if (req.path.startsWith('/api/')) return res.status(error.status).json({ error: error.message });
                return res.status(error.status).send(error.message);
            }
            if (order && error.type?.startsWith('Stripe')) {
                console.error('Could not open Stripe Checkout:', error.type);
                if (req.path.startsWith('/api/')) return res.status(503).json({ error: 'Stripe Checkout is temporarily unavailable. Try resuming from Orders.' });
                req.flash('checkout', 'Stripe Checkout is temporarily unavailable. Use Resume checkout to try again.');
                return checkoutRedirect(req, res, '/orders/' + order.id);
            }
            next(error);
        }
    });

    router.get(['/orders', '/api/orders'], isAuthenticated, async (req, res, next) => {
        try {
            const orders = await Order.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(50);
            if (req.path === '/api/orders') return res.json(orders.map(orderData));
            res.render('accounts/orders', { orders });
        } catch (error) {
            next(error);
        }
    });

    async function findOwnedOrder(req, res, next) {
        if (!/^[a-f0-9]{24}$/i.test(req.params.orderId)) return res.sendStatus(404);
        try {
            req.order = await Order.findOne({ _id: req.params.orderId, owner: req.user._id });
            if (!req.order) return res.sendStatus(404);
            next();
        } catch (error) {
            next(error);
        }
    }

    router.get(['/orders/:orderId', '/api/orders/:orderId'], isAuthenticated, findOwnedOrder, async (req, res, next) => {
        let order = req.order;
        const messages = req.flash('checkout');
        try {
            const returning = req.query.checkout === 'return' || req.query.checkout === 'back';
            if (stripe && order.active && order.stripeSessionId && returning) {
                try {
                    const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId, { expand: ['payment_intent'] });
                    await reconcileSession(order, session);
                    order = await Order.findById(order._id);
                } catch (error) {
                    if (!error.type?.startsWith('Stripe')) throw error;
                    messages.push('Stripe confirmation is temporarily unavailable. Refresh to check again.');
                }
            }
            if (req.query.checkout === 'back' && order.active && order.status !== 'paid') {
                messages.push('You returned from Stripe. Resume or cancel this checkout below.');
            }
            const settings = { checkoutToken: checkoutToken(req), checkoutEnabled: Boolean(stripe) };
            if (req.path.startsWith('/api/')) return res.json({ order: orderData(order), ...settings });
            res.render('accounts/order', { order, messages, ...settings });
        } catch (error) {
            next(error);
        }
    });

    router.post(['/orders/:orderId/cancel', '/api/orders/:orderId/cancel'], isAuthenticated, requireStripe, requireCheckoutToken, findOwnedOrder, async (req, res, next) => {
        const order = req.order;
        try {
            if (order.active && order.status !== 'paid') await cancelCheckout(stripe, order);
            checkoutRedirect(req, res, '/orders/' + order.id);
        } catch (error) {
            if (error instanceof CheckoutError) return res.status(error.status).send(error.message);
            if (error.type?.startsWith('Stripe')) {
                console.error('Could not cancel Stripe Checkout:', error.type);
                if (req.path.startsWith('/api/')) return res.status(503).json({ error: 'Cancellation could not be confirmed. Check the order before trying again.' });
                req.flash('checkout', 'Cancellation could not be confirmed. Check the order before trying again.');
                return checkoutRedirect(req, res, '/orders/' + order.id);
            }
            next(error);
        }
    });

    return router;
}

module.exports = { routes, webhook };
