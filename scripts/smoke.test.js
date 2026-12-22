const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const { test } = require('node:test');
const mongoose = require('mongoose');
const User = require('../models/user');
const Category = require('../models/category');
const Product = require('../models/product');
const { mongoOptions } = require('../config/local');

const port = Number(process.env.MONGODB_TEST_PORT || 27017);
const databaseUri = 'mongodb://127.0.0.1:' + port + '/amazonpro_smoke_' + randomUUID().replaceAll('-', '');
const env = { ...process.env, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', SESSION_COOKIE_SECURE: '0', TRUST_LOOPBACK_PROXY: '0', MONGODB_URI: databaseUri, PORT: '0', SESSION_SECRET: randomUUID() };
const cwd = require('node:path').resolve(__dirname, '..');

function start(script, overrides = {}) {
    const child = spawn(process.execPath, [script], { cwd, env: { ...env, ...overrides } });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    return { child, output: () => output, exit: once(child, 'exit') };
}

async function request(base, path, { method = 'GET', form, cookie } = {}) {
    const response = await fetch(base + path, {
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

function assertRedirect(result, location) {
    assert.equal(result.status, 302, result.body);
    assert.equal(result.location, location);
}

test('local MongoDB storefront', { timeout: 45000 }, async t => {
    let app;
    await mongoose.connect(databaseUri, mongoOptions);
    t.after(async () => {
        try {
            if (app && app.child.exitCode === null && app.child.signalCode === null) {
                app.child.kill();
                await app.exit;
            }
            await mongoose.connection.dropDatabase();
        } finally {
            await mongoose.disconnect();
        }
    });

    await t.test('seed can run twice without duplicates', async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
            const seed = start('scripts/seed.js');
            assert.equal((await seed.exit)[0], 0, seed.output());
        }
        assert.equal(await Category.countDocuments(), 3);
        assert.equal(await Product.countDocuments(), 12);
    });

    let base;
    await t.test('app starts with MongoDB', async () => {
        app = start('server.js');
        for (let attempt = 0; attempt < 100; attempt++) {
            const ready = app.output().match(/Storefront ready at (http:\/\/127\.0\.0\.1:\d+)/);
            if (ready) {
                base = ready[1];
                return;
            }
            if (app.child.exitCode !== null) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.fail(app.output());
    });
    assert.ok(base);

    let product;
    let category;
    await t.test('guest can browse categories, products, pagination and search', async () => {
        category = await Category.findOne({ name: 'desk' });
        product = await Product.findOne({ name: 'Desk Lamp' });
        assert.equal((await request(base, '/')).status, 200);
        assert.match((await request(base, '/products/' + category.id)).body, /Desk Lamp/);
        assert.match((await request(base, '/product/' + product.id)).body, /Desk Lamp/);
        assert.equal((await request(base, '/product/missing')).status, 404);
        assert.equal((await request(base, '/page/2')).status, 200);
        assert.equal((await request(base, '/page/0')).status, 404);
        assert.match((await request(base, '/search?q=Desk%20Lamp')).body, /Results for Desk Lamp/);
        const results = await request(base, '/api/search', { method: 'POST', form: { search_term: 'Desk Lamp' } });
        assert.equal(results.status, 200);
        assert.equal(JSON.parse(results.body).hits.hits[0]._id, product.id);
        for (const term of ['Desk   Lamp', 'Lamp Desk', 'Dsek Lamp', 'Deskk Lamp', 'Dsk Lamp']) {
            const response = await request(base, '/api/search', { method: 'POST', form: { search_term: term } });
            assert.equal(response.status, 200);
            const matches = JSON.parse(response.body).hits.hits;
            assert.equal(matches[0]._id, product.id, term);
            assert.equal(matches[0]._source.category.name, 'desk', term);
        }
        const reorderedPage = await request(base, '/search?q=Lamp%20Desk');
        assert.equal(reorderedPage.status, 200);
        assert.match(reorderedPage.body, /<h3>Desk Lamp<\/h3>/);
        const literal = await request(base, '/api/search', { method: 'POST', form: { search_term: '.*' } });
        assert.deepEqual(JSON.parse(literal.body).hits.hits, []);
        assert.equal((await request(base, '/api/desk')).status, 404);
    });

    await t.test('search cursors page through broad and typo matches without gaps or duplicates', async () => {
        const fixtures = await Product.insertMany(Array.from({ length: 65 }, (_, index) => ({
            name: index < 40 ? 'Pagination Lantern' :
                index < 60 ? 'Pagination Lantern Deluxe' : 'Lantern for Pagination',
            category: category._id,
            price: 15
        })));
        const expected = fixtures.map(item => item.id);

        async function getPage(search_term, cursor) {
            const form = cursor === undefined ? { search_term } : { search_term, cursor };
            return request(base, '/api/search', { method: 'POST', form });
        }

        for (const search_term of ['Pagination Lantern', 'Paginatoin Lantern']) {
            const seen = [];
            let cursor;
            for (const expectedCount of [30, 30, 5]) {
                const response = await getPage(search_term, cursor);
                assert.equal(response.status, 200, response.body);
                const page = JSON.parse(response.body);
                assert.equal(page.hits.hits.length, expectedCount, search_term);
                assert.ok(page.hits.hits.every(hit => hit._source.searchRank === undefined));
                seen.push(...page.hits.hits.map(hit => hit._id));
                cursor = page.nextCursor;
                assert.equal(typeof cursor, expectedCount === 30 ? 'string' : 'object');
            }
            assert.equal(cursor, null);
            assert.equal(new Set(seen).size, 65);
            assert.deepEqual([...seen].sort(), [...expected].sort());
            if (search_term === 'Pagination Lantern') assert.deepEqual(seen, expected);
        }

        const first = await request(base, '/search?q=Pagination%20Lantern');
        assert.equal(first.status, 200);
        assert.match(first.body, /Load more/);
        const cursor = first.body.match(/name="cursor" value="([^"]+)"/)[1];
        const second = await request(base, '/search?q=Pagination%20Lantern&cursor=' + cursor);
        assert.equal(second.status, 200);
        assert.match(second.body, new RegExp(expected[30]));
        assert.doesNotMatch(second.body, new RegExp(expected[0]));
        assert.equal((await getPage('Other search', cursor)).status, 400);
        assert.equal((await getPage('Pagination Lantern', 'broken')).status, 400);
        assert.equal((await request(base, '/search?q=Pagination%20Lantern&cursor=broken')).status, 400);
    });

    await t.test('JSON authentication requests receive 401 and account status stays private', async () => {
        const guest = await fetch(base + '/profile', { headers: { Accept: 'application/json' }, redirect: 'manual' });
        assert.equal(guest.status, 401);
        assert.equal((await guest.json()).error, 'Log in to continue.');
        const account = await request(base, '/api/account');
        assert.deepEqual(JSON.parse(account.body), { user: null });
    });

    await t.test('React JSON catalog, Passport session, cart, orders and admin guard', async () => {
        const json = async (path, method = 'GET', body, cookie) => {
            const response = await fetch(base + path, { method, redirect: 'manual',
                headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
                body: body === undefined ? undefined : JSON.stringify(body) });
            return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0],
                data: await response.json().catch(() => null) };
        };
        const categories = await json('/api/categories');
        assert.equal(categories.status, 200);
        assert.equal(categories.data.length, 3);
        assert.equal((await json('/api/products?page=1')).data.products.length, 9);
        assert.ok((await json('/api/categories/' + category.id + '/products')).data.products.some(item => item._id === product.id));
        assert.equal((await json('/api/products/' + product.id)).data.name, product.name);
        assert.equal((await json('/api/cart')).status, 401);
        const credentials = { name: 'React Shopper', email: 'react-catalog@example.com', password: 'long-passphrase-42' };
        const signup = await json('/api/auth/signup', 'POST', credentials);
        assert.equal(signup.status, 200);
        assert.ok(signup.cookie);
        const { cookie } = signup;
        assert.equal((await json('/api/categories', 'POST', { name: 'Denied Category' }, cookie)).status, 403);
        assert.equal((await json('/api/cart/items', 'POST', { productId: product.id, quantity: -1 }, cookie)).status, 400);
        assert.equal((await json('/api/cart/items', 'POST', { productId: product.id, quantity: 2, price: .01 }, cookie)).status, 201);
        let cart = (await json('/api/cart', 'GET', undefined, cookie)).data;
        assert.equal(cart.total, product.price * 2);
        const line = cart.items[0]._id;
        assert.equal((await json('/api/cart/items/' + line, 'PATCH', { quantity: 3, price: .01 }, cookie)).status, 200);
        cart = (await json('/api/cart', 'GET', undefined, cookie)).data;
        assert.equal(cart.total, product.price * 3);
        assert.equal(cart.items[0].quantity, 3);
        assert.equal((await json('/api/orders', 'GET', undefined, cookie)).data.length, 0);
        assert.equal((await json('/api/payment', 'POST', cart, cookie)).status, 503);
        assert.equal((await json('/api/cart/items/' + line, 'DELETE', undefined, cookie)).status, 200);
        assert.equal((await json('/api/cart', 'GET', undefined, cookie)).data.items.length, 0);
        assert.equal((await json('/api/account', 'PATCH', { name: 'Updated Shopper', address: 'Test ride' }, cookie)).status, 200);
        assert.equal((await json('/api/auth/logout', 'POST', {}, cookie)).status, 200);
        assert.equal((await json('/api/cart', 'GET', undefined, cookie)).status, 401);
        assert.equal((await json('/api/auth/login', 'POST', credentials)).status, 200);
        await User.deleteOne({ email: credentials.email });
    });

    const protectedRoutes = [
        ['GET', '/profile'], ['GET', '/edit-profile'], ['POST', '/edit-profile'],
        ['POST', '/logout'], ['GET', '/cart'], ['POST', '/product/' + product.id],
        ['POST', '/remove'], ['POST', '/payment'],
        ['GET', '/add-category'], ['POST', '/add-category']
    ];
    await t.test('anonymous requests are redirected before protected actions', async () => {
        for (const [method, path] of protectedRoutes) {
            assertRedirect(await request(base, path, { method }), '/login');
        }
    });

    await t.test('signup, profile editing, cart, logout and login', async () => {
        const email = 'customer@example.invalid';
        const password = 'local-smoke-password';
        const credentials = { email, password };
        assertRedirect(await request(base, '/signup', { method: 'POST', form: { email, password: 'short' } }), '/signup');
        assert.equal(await User.countDocuments(), 0);

        const signup = await request(base, '/signup', {
            method: 'POST', form: { email: ' Customer@Example.Invalid ', password, name: 'Local Shopper', role: 'admin' }
        });
        assertRedirect(signup, '/profile');
        const cookie = signup.cookie;
        assert.ok(cookie);
        const user = await User.findOne({ email });
        assert.equal(user.role, 'customer');
        assert.notEqual(user.password, password);
        assert.ok(user.comparePassword(password));

        assertRedirect(await request(base, '/signup', {
            method: 'POST', form: { ...credentials, name: 'Duplicate' }
        }), '/signup');
        assert.equal(await User.countDocuments({ email }), 1);
        assert.equal((await request(base, '/profile', { cookie })).status, 200);
        assertRedirect(await request(base, '/edit-profile', {
            cookie, method: 'POST', form: { name: 'Updated Shopper', address: 'Local test address' }
        }), '/edit-profile');
        assert.match((await request(base, '/profile', { cookie })).body, /Updated Shopper/);

        assert.equal((await request(base, '/add-category', { cookie })).status, 403);
        assert.equal((await request(base, '/add-category', { cookie, method: 'POST', form: { name: 'restricted' } })).status, 403);
        assert.equal(await Category.countDocuments({ name: 'restricted' }), 0);

        assert.match((await request(base, '/cart', { cookie })).body, /Your cart is empty/);
        assertRedirect(await request(base, '/product/' + product.id, {
            cookie, method: 'POST', form: { quantity: 2 }
        }), '/cart');
        const cart = await request(base, '/cart', { cookie });
        assert.match(cart.body, /Desk Lamp/);
        assert.match(cart.body, /\$24\.00/);
        const item = cart.body.match(/name="item" value="([a-f0-9]{24})"/)[1];
        assertRedirect(await request(base, '/remove', {
            cookie, method: 'POST', form: { item }
        }), '/cart');
        assert.match((await request(base, '/cart', { cookie })).body, /Your cart is empty/);
        assert.equal((await request(base, '/payment', { cookie, method: 'POST' })).status, 503);

        assertRedirect(await request(base, '/logout', { cookie, method: 'POST' }), '/');
        assertRedirect(await request(base, '/profile', { cookie }), '/login');
        assertRedirect(await request(base, '/login', {
            method: 'POST', form: { ...credentials, password: 'wrong-password' }
        }), '/login');
        const login = await request(base, '/login', { method: 'POST', form: credentials });
        assertRedirect(login, '/profile');
        assert.ok(login.cookie);
        assert.notEqual(login.cookie, cookie);
        assert.equal((await request(base, '/profile', { cookie: login.cookie })).status, 200);

        await User.updateOne({ _id: user._id }, { $set: { role: 'admin' } });
        assert.equal((await request(base, '/add-category', { cookie: login.cookie })).status, 200);
        assertRedirect(await request(base, '/add-category', {
            cookie: login.cookie, method: 'POST', form: { name: 'Smoke admin category' }
        }), '/add-category');
        assert.ok(await Category.exists({ name: 'smoke admin category' }));
    });
    await t.test('hosted Passport session sets a Secure cookie and persists across app processes', async () => {
        const hosted = start('server.js', { SESSION_COOKIE_SECURE: '1', TRUST_LOOPBACK_PROXY: '1' });
        try {
            let origin;
            for (let attempt = 0; attempt < 100 && !origin; attempt++) {
                origin = hosted.output().match(/Storefront ready at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
                if (!origin) await new Promise(resolve => setTimeout(resolve, 100));
            }
            assert.ok(origin, hosted.output());

            const credentials = { name: 'Hosted auth check', email: 'hosted-auth@example.invalid', password: 'test-passphrase-36' };
            const response = await fetch(origin + '/api/auth/signup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
                body: JSON.stringify(credentials)
            });
            assert.equal(response.status, 200);
            const session = response.headers.get('set-cookie');
            assert.match(session, /;\s*Secure(?:;|$)/i);
            assert.match(session, /;\s*HttpOnly(?:;|$)/i);
            const cookie = session.split(';')[0];
            assert.equal((await request(origin, '/profile', { cookie })).status, 200);
            const otherProcess = await request(base, '/api/account', { cookie });
            assert.equal(otherProcess.status, 200);
            assert.equal(JSON.parse(otherProcess.body).user.email, credentials.email);

            const local = await fetch(origin + '/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(credentials)
            });
            assert.equal(local.headers.get('set-cookie'), null);
        } finally {
            if (hosted.child.exitCode === null && hosted.child.signalCode === null) {
                hosted.child.kill();
                await hosted.exit;
            }
        }
    });

});

test('startup fails clearly when MongoDB is unavailable', { timeout: 15000 }, async () => {
    const listener = net.createServer(socket => socket.destroy());
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    try {
        const unavailable = 'mongodb://127.0.0.1:' + listener.address().port + '/amazonpro_unavailable';
        const app = start('server.js', { MONGODB_URI: unavailable });
        assert.equal((await app.exit)[0], 1, app.output());
        assert.match(app.output(), /Startup failed\. Check MongoDB/);
        assert.doesNotMatch(app.output(), /Storefront ready/);
    } finally {
        await new Promise(resolve => listener.close(resolve));
    }
});

test('startup rejects live Stripe keys before connecting to Stripe', { timeout: 10000 }, async () => {
    const app = start('server.js', {
        STRIPE_SECRET_KEY: 'sk_live_fixture',
        STRIPE_WEBHOOK_SECRET: 'whsec_fixture'
    });
    assert.equal((await app.exit)[0], 1, app.output());
    assert.match(app.output(), /Checkout accepts only a Stripe sandbox secret key/);
    assert.doesNotMatch(app.output(), /Storefront ready/);
});
