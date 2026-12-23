const express = require('express');
const fs = require('node:fs');
const mongoose = require('mongoose');
const engine = require('ejs-mate');
const session = require('express-session');
const { MongoStore } = require('connect-mongo');
const passport = require('passport');
const flash = require('express-flash');
const morgan = require('morgan');
const path = require('node:path');
const config = require('./config/local');
const Category = require('./models/category');
const { createStripe, webhookSecret, StripeConfigurationError } = require('./config/stripe');
const checkout = require('./routes/checkout');
const { firebaseRoute } = require('./config/firebase-auth');
const { createEmailOtp } = require('./services/email-otp');

async function start({ stripe = createStripe(), signingSecret = webhookSecret, verifyFirebase, otp = createEmailOtp() } = {}) {
    await mongoose.connect(config.database, config.mongoOptions);
    await Promise.all([
        Category.init(),
        require('./models/user').init(),
        require('./models/cart').init(),
        require('./models/order').init()
    ]);

    const app = express();
    app.locals.emailOtp = otp;
    if (otp) await require('./models/email-otp').init();
    app.disable('x-powered-by');
    if (config.trustRenderProxy) app.set('trust proxy', 1);
    else if (config.trustLoopbackProxy) app.set('trust proxy', 'loopback');
    app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    app.set('views', path.join(__dirname, 'views'));
    app.engine('ejs', engine);
    app.set('view engine', 'ejs');
    app.use(express.static(path.join(__dirname, 'public')));
    app.use(morgan('dev'));
    app.locals.checkoutEnabled = Boolean(stripe);
    app.post('/stripe/webhook', express.raw({ type: 'application/json' }), checkout.webhook(stripe, signingSecret));
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));

    const store = MongoStore.create({
        client: mongoose.connection.getClient(),
        dbName: mongoose.connection.name
    });
    store.on('error', error => console.error('Session store error:', error.name));
    app.use(session({
        store,
        secret: config.sessionSecret,
        resave: false,
        saveUninitialized: false,
        cookie: { httpOnly: true, sameSite: 'lax', secure: config.secureSessionCookie, maxAge: 86400000 }
    }));
    app.use(flash());
    app.use(passport.initialize());
    app.use(passport.session());
    app.get('/api/account', (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (!req.user) return res.json({ user: null });
        const { email, role, profile, address } = req.user;
        res.json({ user: { email, role, profile: { name: profile.name }, address } });
    });
    app.use('/api/auth/otp', require('./routes/email-otp')(otp));
    app.post('/api/auth/firebase', firebaseRoute(verifyFirebase, Boolean(otp)));
    app.post('/api/auth/logout', require('./config/passport').isAuthenticated, (req, res, next) => {
        req.logout();
        req.session.destroy(error => {
            if (error) return next(error);
            res.clearCookie('connect.sid');
            res.json({ signedOut: true });
        });
    });

    app.use((req, res, next) => {
        res.locals.user = req.user;
        next();
    });
    app.use(require('./middlewares/middlewares'));
    app.use(async (req, res, next) => {
        try {
            res.locals.categories = await Category.find().sort('name').lean();
            next();
        } catch (error) {
            next(error);
        }
    });

    if (process.env.AMAZONPRO_REACT === '1') {
        const dist = path.join(__dirname, 'frontend', 'dist');
        const index = path.join(dist, 'index.html');
        if (!fs.existsSync(index)) throw new Error('Build the React storefront before enabling it.');
        app.use(express.static(dist, { index: false }));
        app.get('*', (req, res, next) => {
            if (req.path === '/api' || req.path.startsWith('/api/') ||
                req.path.startsWith('/stripe/') || path.extname(req.path) ||
                req.accepts(['html', 'json']) !== 'html') return next();
            res.sendFile(index);
        });
    }

    app.use(require('./routes/main'));
    app.use(require('./routes/user'));
    app.use(require('./routes/admin'));
    app.use(checkout.routes(stripe));
    app.use('/api', require('./api/api'));
    app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

    app.use((error, req, res, next) => {
        console.error('Request failed:', error.name);
        if (res.headersSent) return next(error);
        if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'The request could not be completed.' });
        res.status(500).send('The request could not be completed.');
    });

    const server = app.listen(config.port, config.bindHost, () => {
        console.log('Storefront ready at http://' + config.bindHost + ':' + server.address().port);
    });
    server.on('error', async error => {
        console.error('Storefront could not listen:', error.code);
        process.exitCode = 1;
        await mongoose.disconnect();
    });
}

if (require.main === module) {
    start().catch(async error => {
        const reason = error instanceof StripeConfigurationError
            ? error.message : 'Check MongoDB availability and configuration (' + error.name + ').';
        console.error('Startup failed. ' + reason);
        process.exitCode = 1;
        await mongoose.disconnect();
    });
}

module.exports = { start };
