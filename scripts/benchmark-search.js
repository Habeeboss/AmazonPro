const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Category = require('../models/category');
const Product = require('../models/product');
const { mongoOptions } = require('../config/local');

const root = require('node:path').resolve(__dirname, '..');
const port = Number(process.env.MONGODB_TEST_PORT || 27017);
const catalogSizes = process.argv.slice(2).map(Number);
const names = ['Desk Lamp', 'Desk Mat', 'Desk Organizer', 'Travel Mug', 'Travel Bag',
    'Notebook Stand', 'Pocket Atlas', 'Cabinet Handle', 'Packing Cubes', 'Cable Organizer'];
const queries = ['desk', 'travel', 'a', 'Lamp Desk', 'Desk Lamp Series 00001', 'dsek lamp', 'zxqv nmpz'];

function percentile(values, percentileRank) {
    const sorted = [...values].sort((first, second) => first - second);
    return Number(sorted[Math.ceil(sorted.length * percentileRank) - 1].toFixed(1));
}

async function benchmark(size) {
    const database = 'amazonpro_benchmark_' + randomUUID().replaceAll('-', '');
    const databaseUri = 'mongodb://127.0.0.1:' + port + '/' + database;
    let app;
    let appExit;
    await mongoose.connect(databaseUri, mongoOptions);
    try {
        const category = await Category.create({ name: 'benchmark' });
        for (let offset = 0; offset < size; offset += 1000) {
            const count = Math.min(1000, size - offset);
            await Product.insertMany(Array.from({ length: count }, (_, index) => {
                const number = offset + index + 1;
                return {
                    category: category._id,
                    name: names[(number - 1) % names.length] + ' Series ' + String(number).padStart(5, '0'),
                    price: 12
                };
            }));
        }

        app = spawn(process.execPath, ['server.js'], {
            cwd: root,
            env: { ...process.env, MONGODB_URI: databaseUri, PORT: '0',
                STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' }
        });
        appExit = once(app, 'exit');
        let output = '';
        for (const stream of [app.stdout, app.stderr]) {
            stream.on('data', chunk => { output = (output + chunk).slice(-4000); });
        }
        let origin;
        for (let attempt = 0; attempt < 150 && !origin && app.exitCode === null; attempt++) {
            origin = output.match(/Storefront ready at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
            if (!origin) await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(origin, output);

        async function search(term) {
            const start = performance.now();
            const response = await fetch(origin + '/api/search', {
                method: 'POST', body: new URLSearchParams({ search_term: term }),
                signal: AbortSignal.timeout(30000)
            });
            assert.equal(response.status, 200, term);
            const result = await response.json();
            return { term, ms: performance.now() - start, count: result.hits.hits.length };
        }
        for (const term of queries) await search(term);
        const coverage = [];
        for (const term of ['desk', 'travel', 'a']) {
            const total = await Product.countDocuments({ name: { $regex: term, $options: 'i' } });
            const api = await search(term);
            assert.equal(api.count, 30);
            coverage.push({ term, total, shown: api.count });
        }
        console.log(JSON.stringify({ size, coverage }));

        // Weight traffic toward ordinary browsing, with deliberate typo and no-result requests.
        const traffic = ['desk', 'travel', 'a', 'desk', 'travel', 'Lamp Desk',
            'Desk Lamp Series 00001', 'dsek lamp', 'zxqv nmpz', 'desk'];
        for (const concurrency of [1, 8, 24]) {
            let next = 0;
            const results = [];
            const started = performance.now();
            await Promise.all(Array.from({ length: concurrency }, async () => {
                while (next < 100) {
                    const index = next++;
                    results.push(await search(traffic[index % traffic.length]));
                }
            }));
            const times = results.map(result => result.ms);
            const perQuery = Object.fromEntries(queries.map(term => {
                const matches = results.filter(result => result.term === term);
                return [term, { shown: matches[0].count, p95: percentile(matches.map(result => result.ms), .95) }];
            }));
            console.log(JSON.stringify({ size, concurrency, requests: results.length,
                rps: Number((results.length * 1000 / (performance.now() - started)).toFixed(1)),
                p50: percentile(times, .5), p95: percentile(times, .95), perQuery }));
        }
    } finally {
        try {
            if (app && app.exitCode === null && app.signalCode === null) {
                app.kill();
                await appExit;
            }
            await mongoose.connection.dropDatabase();
        } finally {
            await mongoose.disconnect();
        }
    }
}

(async () => {
    const sizes = catalogSizes.length ? catalogSizes : [1000, 10000];
    assert.ok(sizes.every(size => Number.isInteger(size) && size >= 1000 && size <= 100000));
    for (const size of sizes) await benchmark(size);
})().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});

