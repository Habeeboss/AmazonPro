const mongoose = require('mongoose');
const config = require('../config/local');
const Category = require('../models/category');
const Product = require('../models/product');

const catalog = {
    books: ['Pocket Atlas', 'Field Notes', 'The Design Handbook', 'City Walks'],
    desk: ['Desk Lamp', 'Cable Organizer', 'Notebook Stand', 'Felt Desk Mat'],
    travel: ['Packing Cubes', 'Luggage Tag', 'Travel Mug', 'Day Pack']
};

async function seed() {
    await mongoose.connect(config.database, config.mongoOptions);
    await Promise.all([Category.init(), Product.init()]);

    let productCount = 0;
    for (const [name, products] of Object.entries(catalog)) {
        const category = await Category.findOneAndUpdate(
            { name },
            { $setOnInsert: { name } },
            { upsert: true, new: true, useFindAndModify: false }
        );

        await Product.bulkWrite(products.map((product, index) => ({
            updateOne: {
                filter: { sampleKey: 'local-' + name + '-' + index },
                update: {
                    $setOnInsert: {
                        name: product,
                        category: category._id,
                        price: 12 + index * 5,
                        image: '/images/sample-product.svg'
                    }
                },
                upsert: true
            }
        })));
        productCount += products.length;
    }
    console.log('Sample catalog ready: ' + Object.keys(catalog).length + ' categories, ' + productCount + ' products.');
}

seed().catch(error => {
    console.error('Seeding failed (' + error.name + '). Check the local MongoDB connection and data indexes.');
    process.exitCode = 1;
}).finally(() => mongoose.disconnect());
