const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');
const mongoose = require('mongoose');
const Stripe = require('stripe');
const Order = require('../models/order');
const Product = require('../models/product');
const { mongoOptions } = require('../config/local');

const signingSecret = 'whsec_local_checkout_fixture';
const stripe = new Stripe('sk_test_fixture');
const cwd = path.resolve(__dirname, '..');

function mockStripe() {
    const sessions = new Map();
    const keys = new Map();

    const server = createServer(async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'POST' && req.url === '/v1/checkout/sessions') {
            let body = '';
            for await (const chunk of req) body += chunk;
            const input = new URLSearchParams(body);
            const key = req.headers['idempotency-key'];
            if (keys.has(key)) return res.end(JSON.stringify(sessions.get(keys.get(key))));
            const orderId = input.get('metadata[orderId]');
            const id = 'cs_test_checkout_' + (sessions.size + 1);
            let amount = 0;
            for (let index = 0; input.has('line_items[' + index + '][quantity]'); index++) {
                const line = 'line_items[' + index + ']';
                amount += Number(input.get(line + '[quantity]')) * Number(input.get(line + '[price_data][unit_amount]'));
            }
            const session = {
                id, object: 'checkout.session', status: 'open', payment_status: 'unpaid',
                amount_total: amount, livemode: false, mode: input.get('mode'),
                currency: input.get('line_items[0][price_data][currency]'),
                client_reference_id: input.get('client_reference_id'),
                metadata: { orderId },
                success_url: input.get('success_url'),
                cancel_url: input.get('cancel_url'),
                payment_intent: 'pi_test_' + orderId,
                url: 'https://checkout.stripe.com/c/pay/' + id
            };
            keys.set(key, id);
            sessions.set(id, session);
            return res.end(JSON.stringify(session));
        }
        const match = req.url.split('?')[0].match(/^\/v1\/checkout\/sessions\/(cs_test_checkout_\d+)(\/expire)?$/);
        const session = match && sessions.get(match[1]);
        if (!session) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Unknown session' } }));
        }
        if (match[2] && req.method === 'POST') {
            if (session.status !== 'open') {
                res.statusCode = 400;
                return res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Already closed' } }));
            }
            session.status = 'expired';
            session.url = null;
        }
        res.end(JSON.stringify(session));
    });
    return { server, sessions, keys };
}

async function request(base, route, { method = 'GET', form, cookie } = {}) {
    const response = await fetch(base + route, {
        method,
        body: form && new URLSearchParams(form),
        headers: cookie ? { cookie } : {},
        redirect: 'manual'
    });
    return {
        status: response.status,
        location: response.headers.get('location'),
        cookie: response.headers.get('set-cookie')?.split(';')[0],
        body: await response.text()
    };
}

function credentials(page) {
    return {
        cartVersion: page.body.match(/name="cartVersion" value="([a-f0-9]{64})"/)?.[1],
        checkoutToken: page.body.match(/name="checkoutToken" value="([a-f0-9]{64})"/)?.[1],
        requestKey: page.body.match(/name="requestKey" value="([a-f0-9-]{36})"/)?.[1]
    };
}

async function webhook(base, type, object, { id = 'evt_' + randomUUID(), signed = true } = {}) {
    const payload = JSON.stringify({ id, type, livemode: false, data: { object } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: signingSecret });
    return fetch(base + '/stripe/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': signed ? signature : 'invalid' },
        body: payload
    });
}

test('checkout integration with MongoDB and a simulated Stripe API', { timeout: 45000 }, async t => {
    const mongoPort = Number(process.env.MONGODB_TEST_PORT || 27017);
    const dbName = 'amazonpro_checkout_' + randomUUID().replaceAll('-', '');
    const databaseUri = 'mongodb://127.0.0.1:' + mongoPort + '/' + dbName;

    await mongoose.connect(databaseUri, mongoOptions);
    const provider = mockStripe();
    provider.server.listen(0, '127.0.0.1');
    await once(provider.server, 'listening');

    const providerPort = provider.server.address().port;
    const boot = "const stripe = require('stripe')('sk_test_fixture', " +
        JSON.stringify({ host: '127.0.0.1', port: providerPort, protocol: 'http', maxNetworkRetries: 0 }) +
        "); require('./server').start({ stripe, signingSecret: " + JSON.stringify(signingSecret) +
        " }).catch(error => { console.error(error.message); process.exit(1); });";
    const child = spawn(process.execPath, ['-e', boot], {
        cwd, env: { ...process.env, PORT: '0', MONGODB_URI: databaseUri, SESSION_SECRET: randomUUID(),
            RENDER_EXTERNAL_URL: 'https://storefront.example.invalid', REACT_STOREFRONT_ORIGIN: '' }
    });
    const childExit = once(child, 'exit');
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    t.after(async () => {
        try {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
                await childExit;
            }
            await mongoose.connection.dropDatabase();
        } finally {
            await mongoose.disconnect();
            await new Promise(resolve => provider.server.close(resolve));
        }
    });

    let base;
    for (let attempt = 0; attempt < 100; attempt++) {
        base = output.match(/Storefront ready at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
        if (base || child.exitCode !== null) break;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(base, output);

    const product = await Product.create({ name: 'Sandbox desk lamp', price: 12.34 });
    const extra = await Product.create({ name: 'Travel pouch', price: 4.25 });
    let cookie;
    async function signUp(name) {
        const account = await request(base, '/signup', { method: 'POST', form: {
            name, email: randomUUID() + '@example.invalid', password: 'checkout-test-password'
        } });
        assert.ok(account.cookie, account.body);
        cookie = account.cookie;
    }

    async function add(productToAdd, quantity) {
        const result = await request(base, '/product/' + productToAdd.id, {
            cookie, method: 'POST', form: { quantity }
        });
        assert.equal(result.status, 302, result.body);
    }

    async function beginCheckout() {
        const form = credentials(await request(base, '/cart', { cookie }));
        assert.ok(form.checkoutToken);
        assert.ok(form.requestKey);
        const open = await request(base, '/payment', {
            cookie, method: 'POST', form: { ...form, stripeMoney: '0.01' }
        });
        assert.equal(open.status, 303, open.body + '\n' + output);
        const session = provider.sessions.get(open.location.split('/').pop());
        assert.ok(session, open.location);
        const order = await Order.findById(session.metadata.orderId);
        assert.equal(session.success_url, 'https://storefront.example.invalid/orders/' + order.id + '?checkout=return');
        assert.equal(session.cancel_url, 'https://storefront.example.invalid/orders/' + order.id + '?checkout=back');
        return { form, session, order };
    }

    await t.test('successful payment records a server-priced order and preserves later cart additions', async () => {
        await signUp('Successful shopper');
        assert.equal((await request(base, '/payment', { cookie, method: 'POST' })).status, 403);

        await add(product, 2);
        const form = credentials(await request(base, '/cart', { cookie }));
        const stale = await request(base, '/payment', { cookie, method: 'POST', form: { ...form, cartVersion: 'stale' } });
        assert.equal(stale.status, 409);
        assert.equal(await Order.countDocuments(), 0);
        const repeated = await Promise.all([0, 1].map(() => request(base, '/payment', {
            cookie, method: 'POST', form: { ...form, stripeMoney: '0.01' }
        })));
        for (const response of repeated) assert.equal(response.status, 303, response.body + '\n' + output);
        assert.equal(repeated[0].location, repeated[1].location);
        assert.equal(provider.sessions.size, 1);
        assert.equal(provider.keys.size, 1);
        assert.equal(await Order.countDocuments(), 1);
        const session = [...provider.sessions.values()][0];
        const order = await Order.findById(session.metadata.orderId);
        const reactCheckout = await request(base, '/api/payment', { cookie, method: 'POST', form });
        assert.equal(reactCheckout.status, 200);
        assert.equal(JSON.parse(reactCheckout.body).redirect, session.url);
        const reactOrder = await request(base, '/api/orders/' + order.id, { cookie });
        assert.equal(JSON.parse(reactOrder.body).order.status, 'pending');
        assert.equal(order.totalAmount, 2468);
        assert.equal(session.amount_total, 2468);
        assert.equal(order.items[0].unitAmount, 1234);
        assert.equal(order.items[0].quantity, 2);

        const another = await request(base, '/signup', { method: 'POST', form: {
            name: 'Another Shopper', email: 'other@example.invalid', password: 'checkout-test-password'
        } });
        assert.equal((await request(base, '/orders/' + order.id, { cookie: another.cookie })).status, 404);
        assert.equal((await request(base, '/orders/' + order.id)).location, '/login');

        await add(extra, 1);
        session.status = 'complete';
        session.payment_status = 'paid';
        assert.equal((await webhook(base, 'checkout.session.completed', session, { signed: false })).status, 400);
        assert.equal((await webhook(base, 'checkout.session.completed', { ...session, amount_total: 1 })).status, 500);
        assert.equal((await Order.findById(order.id)).status, 'pending');
        const eventId = 'evt_success_replay';
        const success = await webhook(base, 'checkout.session.completed', session, { id: eventId });
        assert.equal(success.status, 200, output);
        const paid = await Order.findById(order.id);
        assert.equal(paid.status, 'paid');
        assert.equal(paid.active, false);
        assert.equal(paid.stripePaymentIntentId, session.payment_intent);
        const reactPaid = JSON.parse((await request(base, '/api/orders/' + order.id, { cookie })).body).order;
        assert.equal(reactPaid.status, 'paid');
        assert.equal(reactPaid.stripePaymentIntentId, undefined);

        const duplicate = await webhook(base, 'checkout.session.completed', session, { id: eventId });
        assert.equal(duplicate.status, 200);
        assert.equal((await Order.findById(order.id)).paidAt.getTime(), paid.paidAt.getTime());
        const oldSubmit = await request(base, '/payment', { cookie, method: 'POST', form });
        assert.equal(oldSubmit.location, '/orders/' + order.id);
        assert.equal(await Order.countDocuments(), 1);
        const cart = await request(base, '/cart', { cookie });
        assert.doesNotMatch(cart.body, /Sandbox desk lamp/);
        assert.match(cart.body, /Travel pouch/);
        assert.match(cart.body, /\$4\.25/);
        assert.match((await request(base, '/orders', { cookie })).body, new RegExp(order.id));
        assert.match((await request(base, '/orders/' + order.id + '?checkout=return', { cookie })).body, /Paid/);
    });

    await t.test('decline preserves the cart and allows retrying the same session', async () => {
        await signUp('Declined shopper');
        await add(extra, 1);
        await add(product, 1);
        const { form, session, order } = await beginCheckout();
        const failed = {
            id: session.payment_intent, metadata: session.metadata, livemode: false,
            currency: session.currency, amount: session.amount_total
        };
        session.payment_intent = { ...failed, status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } };
        const back = await request(base, '/orders/' + order.id + '?checkout=back', { cookie });
        assert.match(back.body, /Payment declined/);
        assert.equal((await Order.findById(order.id)).status, 'payment_failed');
        session.payment_intent = failed.id;
        assert.equal((await webhook(base, 'payment_intent.payment_failed', failed)).status, 200);
        assert.equal((await Order.findById(order.id)).status, 'payment_failed');
        assert.match((await request(base, '/cart', { cookie })).body, /Travel pouch/);
        assert.match((await request(base, '/cart', { cookie })).body, /Sandbox desk lamp/);
        assert.match((await request(base, '/orders/' + order.id, { cookie })).body, /Payment declined/);

        const retry = await request(base, '/payment', { cookie, method: 'POST', form });
        assert.equal(retry.location, session.url);
        assert.equal(provider.sessions.size, 2);
        session.status = 'complete';
        session.payment_status = 'paid';
        const returned = await request(base, '/orders/' + order.id + '?checkout=return', { cookie });
        assert.equal(returned.status, 200, returned.body + '\n' + output);
        assert.match(returned.body, /Paid/);
        assert.equal((await Order.findById(order.id)).status, 'paid');
        assert.equal((await webhook(base, 'payment_intent.payment_failed', failed)).status, 200);
        assert.equal((await Order.findById(order.id)).status, 'paid');
        assert.match((await request(base, '/cart', { cookie })).body, /Your cart is empty/);
    });

    await t.test('cancel expires the session and leaves the cart available for a new order', async () => {
        await signUp('Cancelling shopper');
        await add(product, 1);
        const { form, session, order } = await beginCheckout();
        const back = await request(base, '/orders/' + order.id + '?checkout=back', { cookie });
        assert.match(back.body, /Resume or cancel/);
        assert.equal((await Order.findById(order.id)).status, 'pending');
        const cancelled = await request(base, '/orders/' + order.id + '/cancel', {
            cookie, method: 'POST', form: { checkoutToken: form.checkoutToken }
        });
        assert.equal(cancelled.location, '/orders/' + order.id);
        assert.equal(session.status, 'expired');
        assert.equal((await webhook(base, 'checkout.session.expired', session)).status, 200);
        assert.equal((await Order.findById(order.id)).status, 'cancelled');
        assert.match((await request(base, '/cart', { cookie })).body, /Sandbox desk lamp/);
        const prior = await request(base, '/payment', { cookie, method: 'POST', form });
        assert.equal(prior.location, '/orders/' + order.id);

        const fresh = await beginCheckout();
        assert.notEqual(fresh.order.id, order.id);
        fresh.session.status = 'expired';
        fresh.session.url = null;
        assert.equal((await webhook(base, 'checkout.session.expired', fresh.session)).status, 200);
        assert.equal((await Order.findById(fresh.order.id)).status, 'cancelled');
        assert.equal(await Order.countDocuments({ status: 'paid' }), 2);
        assert.equal(await Order.countDocuments({ active: true }), 0);
    });
});
