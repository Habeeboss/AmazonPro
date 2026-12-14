const { randomBytes, timingSafeEqual } = require('node:crypto');

function checkoutToken(req) {
    if (!req.session.checkoutToken) req.session.checkoutToken = randomBytes(32).toString('hex');
    return req.session.checkoutToken;
}

function requireCheckoutToken(req, res, next) {
    const submitted = req.body.checkoutToken;
    const expected = req.session.checkoutToken;
    if (typeof submitted !== 'string' || !/^[a-f0-9]{64}$/.test(submitted) ||
        !expected || !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(submitted, 'hex'))) {
        return res.status(403).send('Reload the page before submitting this checkout form.');
    }
    next();
}

module.exports = { checkoutToken, requireCheckoutToken };
