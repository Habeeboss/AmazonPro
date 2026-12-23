const router = require('express').Router();
const User = require('../models/user');
const passport = require('passport');
const { isAuthenticated } = require('../config/passport');
const { normalizeEmail } = require('../services/email-otp');

function signIn(req, res, next, user) {
    req.session.regenerate(error => {
        if (error) return next(error);
        req.logIn(user, error => {
            if (error) return next(error);
            req.session.save(error => {
                if (error) return next(error);
                if (req.path.startsWith('/api/')) return res.json({ signedIn: true });
                res.redirect('/profile');
            });
        });
    });
}

router.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.render('accounts/login', { message: req.flash('loginMessage') });
});

router.post(['/login', '/api/auth/login'], (req, res, next) => {
    if (typeof req.body.email !== 'string' || typeof req.body.password !== 'string') {
        return res.status(400).send('Email and password are required.');
    }
    req.body.email = req.body.email.trim().toLowerCase();
    passport.authenticate('local-login', (error, user) => {
        if (error) return next(error);
        if (!user) {
            if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Invalid email or password.' });
            req.flash('loginMessage', 'Invalid email or password.');
            return res.redirect('/login');
        }
        signIn(req, res, next, user);
    })(req, res, next);
});

router.get('/profile', isAuthenticated, (req, res) => {
    res.render('accounts/profile', { user: req.user });
});

router.get('/signup', (req, res) => {
    res.render('accounts/signup', { errors: req.flash('errors'), emailOtp: Boolean(req.app.locals.emailOtp) });
});

router.post(['/signup', '/api/auth/signup'], async (req, res, next) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = normalizeEmail(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!name || name.length > 100 || !email ||
        password.length < 8 || Buffer.byteLength(password) > 72) {
        if (req.path.startsWith('/api/')) return res.status(400).json({ error: 'Enter a valid name, email and password (8 characters minimum, 72 bytes maximum).' });
        req.flash('errors', 'Enter a name, a valid email, and a password with at least 8 characters and at most 72 bytes.');
        return res.redirect('/signup');
    }

    try {
        const otp = req.app.locals.emailOtp;
        if (otp && !await otp.verify(email, 'signup', req.body.code)) {
            const error = 'Enter a valid, unused email code.';
            if (req.path.startsWith('/api/')) return res.status(400).json({ error });
            req.flash('errors', error);
            return res.redirect('/signup');
        }
        const user = new User({ profile: { name }, email, password });
        user.profile.picture = user.gravatar();
        await user.save();
        signIn(req, res, next, user);
    } catch (error) {
        if (error.code !== 11000) return next(error);
        if (req.path.startsWith('/api/')) return res.status(409).json({ error: 'An account with that email address already exists.' });
        req.flash('errors', 'An account with that email address already exists.');
        res.redirect('/signup');
    }
});

router.post('/logout', isAuthenticated, (req, res, next) => {
    req.logout();
    req.session.destroy(error => {
        if (error) return next(error);
        res.clearCookie('connect.sid');
        res.redirect('/');
    });
});

router.get('/edit-profile', isAuthenticated, (req, res) => {
    res.render('accounts/edit-profile', { message: req.flash('success') });
});

router.post('/edit-profile', isAuthenticated, editProfile);
router.patch('/api/account', isAuthenticated, editProfile);

async function editProfile(req, res, next) {
    const { name, address } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 ||
        typeof address !== 'string' || address.trim().length > 300) {
        return res.status(400).send('Enter a valid name and address.');
    }
    try {
        req.user.profile.name = name.trim();
        req.user.address = address.trim();
        await req.user.save();
        if (req.path === '/api/account') return res.json({ updated: true });
        req.flash('success', 'Profile updated.');
        res.redirect('/edit-profile');
    } catch (error) {
        next(error);
    }
}

module.exports = router;
