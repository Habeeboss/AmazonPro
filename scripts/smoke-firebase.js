const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const storefront = process.env.FIREBASE_SMOKE_ORIGIN || 'http://127.0.0.1:5174';
const emulator = 'http://127.0.0.1:9099';
const password = randomUUID();

async function request(url, { body, headers } = {}) {
    const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(10000)
    });
    return {
        status: response.status,
        data: await response.json().catch(() => null),
        cookie: response.headers.get('set-cookie')?.split(';')[0]
    };
}

async function identity(action, body) {
    const result = await request(emulator + '/identitytoolkit.googleapis.com/v1/accounts:' + action + '?key=demo-key', { body });
    assert.equal(result.status, 200, 'Firebase emulator rejected ' + action);
    return result.data;
}

function api(path, options) {
    return request(storefront + '/api/' + path, options);
}

async function main() {
    const email = 'firebase-smoke-' + randomUUID() + '@example.invalid';
    const exchange = idToken => api('auth/firebase', { body: {}, headers: { Authorization: 'Bearer ' + idToken } });
    const legacy = await identity('signUp', {
        email: 'legacy-' + randomUUID() + '@example.invalid', password, returnSecureToken: true
    });
    assert.equal((await exchange(legacy.idToken)).status, 403, 'A non-Google identity must be rejected.');
    const googleId = randomUUID();
    const google = (address, sub = googleId) => identity('signInWithIdp', {
        requestUri: storefront + '/login',
        postBody: new URLSearchParams({
            providerId: 'google.com',
            id_token: JSON.stringify({ sub, email: address, email_verified: true, name: 'Google smoke' })
        }).toString(),
        returnSecureToken: true
    });
    const first = await google(email);
    const login = await exchange(first.idToken);
    assert.equal(login.status, 200);
    assert.ok(login.cookie);
    const authenticated = await api('account', { headers: { Cookie: login.cookie } });
    assert.equal(authenticated.data.user.email, email);
    assert.equal(authenticated.data.user.role, 'customer');
    assert.equal((await api('cart', { headers: { Cookie: login.cookie } })).status, 200);
    assert.equal((await api('auth/logout', { body: {}, headers: { Cookie: login.cookie } })).status, 200);
    assert.equal((await api('cart', { headers: { Cookie: login.cookie } })).status, 401);
    const returning = await google(email);
    assert.equal(returning.localId, first.localId);
    const resumed = await exchange(returning.idToken);
    assert.equal(resumed.status, 200);
    assert.equal((await api('cart', { headers: { Cookie: resumed.cookie } })).status, 200);
    assert.equal((await api('auth/logout', { body: {}, headers: { Cookie: resumed.cookie } })).status, 200);
    console.log('Firebase: Google signup, returning sign-in, protected cart, and logout passed.');

    const local = { name: 'Passport smoke', email: 'passport-smoke-' + randomUUID() + '@example.invalid', password };
    const signup = await api('auth/signup', { body: local });
    assert.equal(signup.status, 200);
    assert.ok(signup.cookie);
    assert.equal((await api('auth/logout', { body: {}, headers: { Cookie: signup.cookie } })).status, 200);
    const passport = await api('auth/login', { body: { email: local.email, password } });
    assert.equal(passport.status, 200);
    assert.ok(passport.cookie);
    assert.equal((await api('account', { headers: { Cookie: passport.cookie } })).data.user.email, local.email);
    assert.equal((await api('auth/logout', { body: {}, headers: { Cookie: passport.cookie } })).status, 200);
    const conflicting = await google(local.email, randomUUID());
    assert.equal((await exchange(conflicting.idToken)).status, 409);
    console.log('Passport: signup, login, profile, and logout passed.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
