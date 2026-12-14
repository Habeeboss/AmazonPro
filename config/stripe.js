const Stripe = require('stripe');

const secret = process.env.STRIPE_SECRET_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

class StripeConfigurationError extends Error {}

function createStripe() {
    if (!secret) return null;
    if (!/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(secret)) {
        throw new StripeConfigurationError('Checkout accepts only a Stripe sandbox secret key.');
    }
    if (!webhookSecret || !webhookSecret.startsWith('whsec_')) {
        throw new StripeConfigurationError('Set STRIPE_WEBHOOK_SECRET for signed Checkout events.');
    }
    return new Stripe(secret, { timeout: 10000, maxNetworkRetries: 2 });
}

module.exports = { createStripe, webhookSecret, StripeConfigurationError };
