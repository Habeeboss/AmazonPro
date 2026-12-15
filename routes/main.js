var router = require('express').Router(); 
var Product = require('../models/product');
var Cart = require('../models/cart');
const Order = require('../models/order');
const Category = require('../models/category');
const { cartVersion } = require('../services/checkout');

const { randomUUID } = require('node:crypto');
const { checkoutToken } = require('../middlewares/checkout-token');
const { isAuthenticated } = require('../config/passport');

async function paginate(req, res, next) {
    const perPage = 9;
    const page = Number(req.params.page || req.query.page || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return res.sendStatus(404);
    try {
        const [products, count] = await Promise.all([
            Product.find().sort({ _id: 1 }).skip(perPage * (page - 1)).limit(perPage).populate('category'),
            Product.countDocuments()
        ]);
        const data = { products, pages: Math.ceil(count / perPage) };
        if (req.path.startsWith('/api/')) return res.json(data);
        res.render('main/product-main', data);
    } catch (error) { next(error); }
}

async function getCart(owner) {
    return Cart.findOneAndUpdate(
        { owner }, { $setOnInsert: { owner, items: [], total: 0 } },
        { upsert: true, new: true, useFindAndModify: false }
    );
}

router.get(['/cart', '/api/cart'], isAuthenticated, async (req, res, next) => {
    try {
        const foundCart = await getCart(req.user._id);
        await foundCart.populate('items.item').execPopulate();
        const activeOrder = req.app.locals.checkoutEnabled
            ? await Order.findOne({ owner: req.user._id, active: true }).select('_id') : null;
        const options = { cartVersion: cartVersion(foundCart), checkoutToken: checkoutToken(req), requestKey: randomUUID() };
        if (req.path === '/api/cart') {
            res.set('Cache-Control', 'no-store');
            return res.json({ ...options, items: foundCart.items, total: foundCart.total,
                activeOrder: activeOrder?._id ?? null, checkoutEnabled: req.app.locals.checkoutEnabled });
        }
        res.render('main/cart', { ...options, foundCart, activeOrder, message: req.flash('remove') });
    } catch (error) {
        next(error);
    }
});

router.post(['/product/:product_id', '/api/cart/items'], isAuthenticated, async (req, res, next) => {
    const quantity = req.path === '/api/cart/items' ? req.body.quantity : Number(req.body.quantity);
    const productId = req.params.product_id || req.body.productId;
    if (typeof productId !== 'string' || !/^[a-f0-9]{24}$/i.test(productId)) return res.sendStatus(404);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).send('Quantity must be a whole number from 1 to 99.');
    }

    try {
        const product = await Product.findById(productId);
        if (!product) return res.sendStatus(404);
        if (!Number.isFinite(product.price) || product.price < 0) {
            return res.status(409).send('This product is unavailable.');
        }

        const price = Math.round(product.price * 100) * quantity / 100;
        const cart = await getCart(req.user._id);
        await Cart.updateOne(
            { _id: cart._id },
            { $push: { items: { item: product._id, price, quantity } }, $inc: { total: price } }
        );
        if (req.path === '/api/cart/items') return res.status(201).json({ updated: true });
        res.redirect('/cart');
    } catch (error) {
        next(error);
    }
});

router.post('/remove', isAuthenticated, removeCartLine);
router.delete('/api/cart/items/:lineId', isAuthenticated, removeCartLine);

async function removeCartLine(req, res, next) {
    const lineId = req.params.lineId || req.body.item;
    if (typeof lineId !== 'string' || !/^[a-f0-9]{24}$/i.test(lineId)) {
        return res.sendStatus(404);
    }

    try {
        const cart = await Cart.findOne({ owner: req.user._id });
        const item = cart && cart.items.id(lineId);
        if (!item) return res.sendStatus(404);

        const result = await Cart.updateOne(
            { _id: cart._id, items: { $elemMatch: { _id: item._id, price: item.price, quantity: item.quantity } } },
            { $pull: { items: { _id: item._id } }, $inc: { total: -item.price } }
        );
        if (!result.nModified) return res.sendStatus(404);
        if (req.params.lineId) return res.json({ updated: true });
        req.flash('remove', 'Item removed.');
        res.redirect('/cart');
    } catch (error) {
        next(error);
    }
}

router.patch('/api/cart/items/:lineId', isAuthenticated, async (req, res, next) => {
    const { quantity } = req.body;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).json({ error: 'Quantity must be a whole number from 1 to 99.' });
    }
    if (!/^[a-f0-9]{24}$/i.test(req.params.lineId)) return res.sendStatus(404);

    try {
        const cart = await Cart.findOne({ owner: req.user._id });
        const line = cart?.items.id(req.params.lineId);
        if (!line) return res.sendStatus(404);
        const product = await Product.findById(line.item);
        if (!product || !Number.isFinite(product.price) || product.price < 0) {
            return res.status(409).json({ error: 'This product is unavailable.' });
        }
        const price = Math.round(product.price * 100) * quantity / 100;
        const result = await Cart.updateOne(
            { _id: cart._id, items: { $elemMatch: { _id: line._id, price: line.price, quantity: line.quantity } } },
            { $set: { 'items.$.quantity': quantity, 'items.$.price': price }, $inc: { total: price - line.price } }
        );
        if (!result.n) return res.status(409).json({ error: 'Your cart changed. Try again.' });
        res.json({ updated: true });
    } catch (error) { next(error); }
});

router.get('/api/products', paginate);

router.get('/api/categories', async (req, res, next) => {
    try { res.json(await Category.find().sort('name').lean()); }
    catch (error) { next(error); }
});

router.get('/api/categories/:id/products', async (req, res, next) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
    try {
        const category = await Category.findById(req.params.id).lean();
        if (!category) return res.sendStatus(404);
        const products = await Product.find({ category: category._id }).sort('_id').populate('category').lean();
        res.json({ category, products });
    } catch (error) { next(error); }
});

router.post('/search', (req, res) => {
    const query = typeof req.body.q === 'string' ? req.body.q : '';
    res.redirect('/search?q=' + encodeURIComponent(query));
});

router.get('/search', async (req, res, next) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    try {
        const { products, nextCursor } = await Product.searchCatalog(query, req.query.cursor);
        const data = products.map(product => ({ _id: product._id, _source: product }));
        res.render('main/search-result', { query, data, nextCursor });
    } catch (error) {
        if (error.code === 'INVALID_SEARCH_CURSOR') return res.status(400).send(error.message);
        next(error);
    }
});

router.get('/', function(req, res, next) {
    if (req.user) {
        paginate(req, res, next)
        } else {
        res.render('main/home');
    }
});

router.get('/page/:page', function(req, res, next) {
paginate(req, res, next);
});

router.get('/about', function(req, res) {
    res.render('main/about');
});

router.get('/products/:id', function(req, res, next) {
    Product
    .find({ category: req.params.id})
    .populate('category')
    .exec(function(err, products) {
        if (err) return next(err);
        res.render('main/category', {
            products: products
        });
    });
});


router.get(['/product/:id', '/api/products/:id'], function(req, res, next) {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
    Product.findById(req.params.id).populate('category').exec(function(err, product) {
        if (err) return next(err);
        if (!product) return res.sendStatus(404);
        if (req.path.startsWith('/api/')) return res.json(product);
        res.render('main/product', {
            product: product
        });
    });
});

module.exports = router;
