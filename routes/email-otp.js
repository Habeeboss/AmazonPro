const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/user');
const { normalizeEmail, purposes } = require('../services/email-otp');

module.exports = function emailOtpRoutes(otp) {
    const router = Router();
    router.get('/', (_req, res) => res.json({ enabled: Boolean(otp) }));
    if (!otp) return router;

    const limit = rateLimit({
        windowMs: 15 * 60_000, limit: 30, legacyHeaders: false, standardHeaders: 'draft-8',
        message: { error: 'Too many code requests. Try again later.' }
    });
    const invalid = res => res.status(400).json({ error: 'Enter a valid, unused email code.' });

    router.post('/send', limit, async (req, res, next) => {
        const email = normalizeEmail(req.body.email);
        const { purpose } = req.body;
        if (!email || !purposes.has(purpose)) return res.status(400).json({ error: 'Enter a valid email address.' });
        try {
            await otp.send(email, purpose);
            res.status(202).json({ accepted: true });
        } catch (error) {
            next(error);
        }
    });

    router.post('/reset', limit, async (req, res, next) => {
        const email = normalizeEmail(req.body.email);
        const { code, password } = req.body;
        if (!email || typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
            return res.status(400).json({ error: 'Enter an email and a new password of at least 8 characters and at most 72 bytes.' });
        }
        try {
            if (!await otp.verify(email, 'reset', code)) return invalid(res);
            const user = await User.findOne({ email, password: { $type: 'string', $ne: '' } });
            if (user) {
                user.password = password;
                user.$inc('authVersion', 1);
                await user.save();
            }
            res.json({ complete: true });
        } catch (error) {
            next(error);
        }
    });

    return router;
};
