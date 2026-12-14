const express = require('express');
const mongoose = require('mongoose');
const engine = require('ejs-mate');
const session = require('express-session');
const MongoStore = require('connect-mongo')(session);
const passport = require('passport');
const flash = require('express-flash');
const morgan = require('morgan');
const path = require('node:path');
const config = require('./config/local');
const Category = require('./models/category');
const { createStripe, webhookSecret, StripeConfigurationError } = require('./config/stripe');
const checkout = require('./routes/checkout');

async function start({ stripe = createStripe(), signingSecret = webhookSecret } = {}) {
    await mongoose.connect(config.database, config.mongoOptions);
    await Promise.all([
        Category.init(),
        require('./models/user').init(),
        require('./models/cart').init(),
        require('./models/order').init()
    ]);

    const app = express();
    app.disable('x-powered-by');
    app.set('views', path.join(__dirname, 'views'));
    app.engine('ejs', engine);
    app.set('view engine', 'ejs');
    app.use(express.static(path.join(__dirname, 'public')));
    app.use(morgan('dev'));
    app.locals.checkoutEnabled = Boolean(stripe);
    app.post('/stripe/webhook', express.raw({ type: 'application/json' }), checkout.webhook(stripe, signingSecret));
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));

    const store = new MongoStore({ mongooseConnection: mongoose.connection });
    store.on('error', error => console.error('Session store error:', error.name));
    app.use(session({
        store,
        secret: config.sessionSecret,
        resave: false,
        saveUninitialized: false,
        cookie: { httpOnly: true, sameSite: 'lax', maxAge: 86400000 }
    }));
    app.use(flash());
    app.use(passport.initialize());
    app.use(passport.session());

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

    app.use(require('./routes/main'));
    app.use(require('./routes/user'));
    app.use(require('./routes/admin'));
    app.use(checkout.routes(stripe));
    app.use('/api', require('./api/api'));

    app.use((error, req, res, next) => {
        console.error('Request failed:', error.name);
        if (res.headersSent) return next(error);
        res.status(500).send('The request could not be completed.');
    });

    const server = app.listen(config.port, '127.0.0.1', () => {
        console.log('Storefront ready at http://127.0.0.1:' + server.address().port);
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
