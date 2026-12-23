const User = require('../models/user');

function firebaseAuth() {
    const projectId = process.env.FIREBASE_PROJECT_ID;
    if (!projectId) return null;
    const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    if (emulator && (process.env.NODE_ENV === 'production' || !projectId.startsWith('demo-') ||
        !/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(emulator))) {
        throw new Error('Firebase Auth emulator requires a local demo project outside production.');
    }
    const { initializeApp, getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const name = 'amazonpro-auth';
    const app = getApps().find(candidate => candidate.name === name) || initializeApp({ projectId }, name);
    return getAuth(app);
}

function firebaseRoute(verify, otpRequired = false) {
    if (verify === undefined) {
        const auth = firebaseAuth();
        if (auth) verify = token => auth.verifyIdToken(token);
    }
    return async (req, res, next) => {
        if (!verify) return res.status(503).json({ error: 'Firebase sign-in is unavailable.' });
        const token = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/i)?.[1];
        if (!token || token.length > 8192) return res.status(401).json({ error: 'A valid Firebase ID token is required.' });

        let identity;
        try {
            identity = await verify(token);
        } catch {
            return res.status(401).json({ error: 'The Firebase ID token is invalid or expired.' });
        }
        if (otpRequired && (identity.firebase?.sign_in_provider !== 'custom' || identity.amazonproEmailOtp !== true)) {
            return res.status(403).json({ error: 'Sign in with an email code.' });
        }

        const email = typeof identity.email === 'string' && identity.email.trim().toLowerCase();
        if (!identity.uid || !email || email.length > 254 || identity.email_verified !== true) {
            return res.status(403).json({ error: 'Verify your Firebase email before signing in.' });
        }

        try {
            let user = await User.findOne({ firebaseUid: identity.uid });
            if (!user) {
                const name = typeof identity.name === 'string' && identity.name.trim().slice(0, 100);
                try {
                    user = await User.create({ firebaseUid: identity.uid, email, profile: { name: name || email.split('@')[0].slice(0, 100) } });
                } catch (error) {
                    if (error.code !== 11000) throw error;
                    user = await User.findOne({ firebaseUid: identity.uid });
                    if (!user) return res.status(409).json({ error: 'This email already belongs to an existing AmazonPro account. Use your existing login.' });
                }
            }
            req.session.regenerate(error => {
                if (error) return next(error);
                req.logIn(user, error => {
                    if (error) return next(error);
                    req.session.save(error => error ? next(error) : res.json({ signedIn: true }));
                });
            });
        } catch (error) {
            next(error);
        }
    };
}

module.exports = { firebaseRoute, firebaseAuth };
