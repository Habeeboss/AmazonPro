const { createHmac, randomInt } = require('node:crypto');
const nodemailer = require('nodemailer');
const EmailOtp = require('../models/email-otp');

const purposes = new Set(['signup', 'firebase', 'reset']);
const lifetime = 10 * 60_000;
const cooldown = 60_000;

function normalizeEmail(value) {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return email.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) ? email : '';
}

function createEmailOtp() {
    if (process.env.EMAIL_OTP_ENABLED !== '1') return null;
    const { SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM, EMAIL_OTP_SECRET } = process.env;
    const port = Number(process.env.SMTP_PORT || 587);
    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !SMTP_FROM ||
        !EMAIL_OTP_SECRET || Buffer.byteLength(EMAIL_OTP_SECRET) < 32 ||
        !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Email OTP requires SMTP settings and a dedicated EMAIL_OTP_SECRET of at least 32 bytes.');
    }
    const transporter = nodemailer.createTransport({
        host: SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
        auth: { user: SMTP_USER, pass: SMTP_PASS },
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000
    });
    return emailOtp(EMAIL_OTP_SECRET, async (email, code, purpose) => {
        try {
            await transporter.sendMail({
                from: SMTP_FROM, to: { address: email }, subject: 'Your AmazonPro verification code',
                text: 'Your AmazonPro code to ' + { signup: 'verify your signup', firebase: 'sign in', reset: 'reset your password' }[purpose] +
                    ' is ' + code + '. It expires in 10 minutes.'
            });
        } catch (error) {
            console.error('OTP SMTP delivery failed:', {
                code: /^[A-Z][A-Z0-9_]{0,24}$/.test(error.code) ? error.code : undefined,
                command: /^(CONN|EHLO|HELO|STARTTLS|AUTH(?: [A-Z0-9-]+)?|MAIL FROM|RCPT TO|DATA|API)$/.test(error.command)
                    ? error.command : undefined,
                responseCode: Number.isInteger(error.responseCode) ? error.responseCode : undefined
            });
            throw error;
        }
    });
}

function emailOtp(secret, deliver) {
    function digest(id, code) {
        return createHmac('sha256', secret).update(JSON.stringify([id, code])).digest('hex');
    }
    return {
        async send(email, purpose) {
            const id = purpose + ':' + email;
            const now = Date.now();
            const code = String(randomInt(1_000_000)).padStart(6, '0');
            const hash = digest(id, code);
            try {
                await EmailOtp.updateOne({ _id: id, sentAt: { $lte: new Date(now - cooldown) } }, {
                    $set: { digest: hash, attempts: 5, sentAt: new Date(now), expiresAt: new Date(now + lifetime) }
                }, { upsert: true });
            } catch (error) {
                if (error.code === 11000) return;
                throw error;
            }
            try {
                await deliver(email, code, purpose);
            } catch (error) {
                // Keep the cooldown even when the SMTP provider is unavailable.
                await EmailOtp.updateOne({ _id: id, digest: hash }, { $set: { attempts: 0 } });
                throw error;
            }
        },
        async verify(email, purpose, code) {
            if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
            const id = purpose + ':' + email;
            const hash = digest(id, code);
            const current = { _id: id, expiresAt: { $gt: new Date() }, attempts: { $gt: 0 } };
            const used = await EmailOtp.updateOne({ ...current, digest: hash }, { $set: { attempts: 0 } });
            if (used.modifiedCount) return true;
            await EmailOtp.updateOne({ ...current, digest: { $ne: hash } }, { $inc: { attempts: -1 } });
            return false;
        }
    };
}

module.exports = { createEmailOtp, emailOtp, normalizeEmail, purposes };
