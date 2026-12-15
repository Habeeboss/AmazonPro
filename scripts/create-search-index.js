const mongoose = require('mongoose');
const config = require('../config/local');
const Product = require('../models/product');
const { ensureSearchIndex } = require('../services/indexed-search');

async function main() {
    await mongoose.connect(config.database, config.mongoOptions);
    await ensureSearchIndex(mongoose.connection.db, Product.collection.name);
    console.log('MongoDB Search index is ready.');
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
}).finally(() => mongoose.disconnect());
