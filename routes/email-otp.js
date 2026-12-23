const { randomBytes } = require('node:crypto');
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/user');
const { firebaseAuth } = require('../config/firebase-auth');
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
        if (purpose === 'firebase' && !process.env.FIREBASE_PROJECT_ID) {
            return res.status(503).json({ error: 'Firebase sign-in is unavailable.' });
        }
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

    router.post('/firebase', limit, async (req, res, next) => {
        const email = normalizeEmail(req.body.email);
        if (!email) return invalid(res);
        try {
            const auth = firebaseAuth();
            if (!auth) return res.status(503).json({ error: 'Firebase sign-in is unavailable.' });
            if (!await otp.verify(email, 'firebase', req.body.code)) return invalid(res);
            const existing = await User.findOne({ email }).select('firebaseUid').lean();
            if (existing && !existing.firebaseUid) {
                return res.status(409).json({ error: 'Use your AmazonPro password or reset it to access this account.' });
            }
            let identity;
            try {
                identity = await auth.getUserByEmail(email);
            } catch (error) {
                if (error.code !== 'auth/user-not-found') throw error;
                if (existing) return res.status(409).json({ error: 'The Firebase account linked to this email is unavailable.' });
                const displayName = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
                identity = await auth.createUser({ email, emailVerified: true, ...(displayName ? { displayName } : {}) });
            }
            if (identity.disabled || (existing && existing.firebaseUid !== identity.uid)) {
                return res.status(403).json({ error: 'Firebase sign-in is unavailable for this account.' });
            }
            if (!identity.emailVerified) {
                // Remove any unverified password's ability to authenticate before asserting ownership.
                await auth.updateUser(identity.uid, { password: randomBytes(32).toString('base64url') });
                await auth.revokeRefreshTokens(identity.uid);
                await auth.updateUser(identity.uid, { emailVerified: true });
            }
            const token = await auth.createCustomToken(identity.uid, { amazonproEmailOtp: true });
            res.json({ token });
        } catch (error) {
            next(error);
        }
    });
    return router;
};
