const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const mongoose = require('mongoose');
const { mongoOptions } = require('../config/local');
const Category = require('../models/category');
const Product = require('../models/product');

const localDatabase = 'mongodb://127.0.0.1:27017/amazonpro_catalog_staging';

function validateCatalog(payload) {
    assert.ok(Array.isArray(payload?.products) && payload.products.length > 0, 'Expected a non-empty products array.');
    const seen = new Set();
    return payload.products.map((row, index) => {
        const label = 'Product at row ' + (index + 1);
        assert.ok(Number.isSafeInteger(row?.id) && row.id > 0 && !seen.has(row.id), label + ' has an invalid or duplicate ID.');
        seen.add(row.id);
        assert.ok(typeof row.title === 'string' && row.title.trim(), label + ' needs a title.');
        assert.ok(typeof row.price === 'number' && Number.isFinite(row.price) && row.price > 0, label + ' needs a positive numeric price.');
        assert.ok(typeof row.category === 'string' && row.category.trim(), label + ' needs a category.');
        assert.ok(typeof row.thumbnail === 'string' && URL.canParse(row.thumbnail), label + ' needs an image URL.');
        const image = new URL(row.thumbnail);
        assert.ok(image.protocol === 'https:' && !image.username && !image.password, label + ' needs an HTTPS image URL.');
        return {
            sampleKey: 'dummyjson:' + row.id,
            name: row.title.trim(),
            price: row.price,
            categoryName: row.category.trim().toLowerCase(),
            image: image.href
        };
    });
}

async function importCatalog() {
    const args = process.argv.slice(2);
    const atlas = args[0] === '--atlas';
    if (atlas) args.shift();
    assert.ok(args.length <= 1 && !args[0]?.startsWith('--'), 'Usage: node scripts/import-dummyjson.js [--atlas] [file]');
    const file = args[0] || '.local/dummyjson-products.json';
    const database = atlas ? process.env.MONGODB_URI : localDatabase;
    if (atlas) {
        assert.ok(database?.startsWith('mongodb+srv://') && URL.canParse(database),
            'Set MONGODB_URI to your Atlas SRV connection URI.');
        assert.ok(new URL(database).pathname.length > 1, 'Specify the staging database in MONGODB_URI.');
    }
    const products = validateCatalog(JSON.parse(await fs.readFile(file, 'utf8')));
    await mongoose.connect(database, mongoOptions);
    await Promise.all([Category.init(), Product.init()]);

    const categories = new Map();
    for (const name of new Set(products.map(product => product.categoryName))) {
        const category = await Category.findOneAndUpdate(
            { name },
            { $setOnInsert: { name } },
            { upsert: true, new: true }
        );
        categories.set(name, category._id);
    }

    const result = await Product.bulkWrite(products.map(({ sampleKey, categoryName, ...product }) => ({
        updateOne: {
            filter: { sampleKey },
            update: { $set: { ...product, category: categories.get(categoryName) } },
            upsert: true
        }
    })));
    console.log(JSON.stringify({
        database: mongoose.connection.name,
        products: products.length,
        categories: categories.size,
        inserted: result.upsertedCount,
        modified: result.modifiedCount,
        storedProducts: await Product.countDocuments({ sampleKey: { $in: products.map(product => product.sampleKey) } }),
        storedCategories: await Category.countDocuments({ name: { $in: [...categories.keys()] } })
    }));
}

importCatalog().catch(error => {
    console.error(error instanceof assert.AssertionError ? error.message : 'Catalog import failed (' + error.name + ').');
    process.exitCode = 1;
}).finally(() => mongoose.disconnect());

