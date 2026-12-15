const passport = require('passport');
const { Strategy } = require('passport-local');
const User = require('../models/user');

passport.serializeUser((user, done) => done(null, user._id));
passport.deserializeUser((id, done) => {
    User.findById(id, (error, user) => done(error, user));
});

passport.use('local-login', new Strategy({ usernameField: 'email' }, (email, password, done) => {
    User.findOne({ email }, (error, user) => {
        if (error) return done(error);
        if (!user || !user.password || !user.comparePassword(password)) return done(null, false);
        done(null, user);
    });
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
