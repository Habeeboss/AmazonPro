const { randomBytes } = require('node:crypto');

module.exports = {
    database: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/amazonpro_local',
    port: Number(process.env.PORT || 3000),
    bindHost: process.env.BIND_HOST || '127.0.0.1',
    sessionSecret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
    secureSessionCookie: process.env.SESSION_COOKIE_SECURE === '1',
    trustLoopbackProxy: process.env.TRUST_LOOPBACK_PROXY === '1',
    trustRenderProxy: process.env.TRUST_RENDER_PROXY === '1',
    mongoOptions: {
        useNewUrlParser: true,
        useUnifiedTopology: true,
        useCreateIndex: true,
        serverSelectionTimeoutMS: 5000
    }
};
