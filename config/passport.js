const passport = require('passport');
const { Strategy } = require('passport-local');
const User = require('../models/user');

passport.serializeUser((user, done) => done(null, { id: user.id, version: user.authVersion }));
passport.deserializeUser(async (sessionUser, done) => {
    let user;
    try {
        const { id, version } = typeof sessionUser === 'string' ? { id: sessionUser, version: 0 } : sessionUser;
        user = await User.findById(id);
        if (user?.authVersion !== version) user = null;
    } catch (error) {
        return done(error);
    }
    done(null, user);
});

passport.use('local-login', new Strategy({ usernameField: 'email' }, async (email, password, done) => {
    let user;
    try {
        user = await User.findOne({ email });
        if (!user || !user.password || !user.comparePassword(password)) user = false;
    } catch (error) {
        return done(error);
    }
    done(null, user);
}));

function isAuthenticated(req, res, next) {
    if (req.isAuthenticated()) return next();
    if (req.path.startsWith('/api/') || req.accepts(['html', 'json']) === 'json') {
        return res.status(401).json({ error: 'Log in to continue.' });
    }
    res.redirect('/login');
}

function isAdmin(req, res, next) {
    if (req.user.role === 'admin') return next();
    if (req.path.startsWith('/api/') || req.accepts(['html', 'json']) === 'json') {
        return res.status(403).json({ error: 'Administrator access required.' });
    }
    res.status(403).send('Administrator access required.');
}

module.exports = { isAuthenticated, isAdmin };
