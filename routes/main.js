var router = require('express').Router(); 
var Product = require('../models/product');
var Cart = require('../models/cart');
const Order = require('../models/order');
const { cartVersion } = require('../services/checkout');

const { randomUUID } = require('node:crypto');
const { checkoutToken } = require('../middlewares/checkout-token');
const { isAuthenticated } = require('../config/passport');

function paginate (req, res, next) {
    var perPage = 9;
    var page = Number(req.params.page || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return res.sendStatus(404);
        
        Product
        .find()
        .sort({ _id: 1 })
        .skip(perPage * (page - 1))
        .limit(perPage)
        .populate('category')
        .exec(function(err, products) {
            if (err) return next(err);
            Product.countDocuments().exec(function(err, count){
                if (err) return next(err);
                res.render('main/product-main', {
                    products: products,
                    pages: Math.ceil(count / perPage)
                });
            });
        });
}

async function getCart(owner) {
    return Cart.findOneAndUpdate(
        { owner }, { $setOnInsert: { owner, items: [], total: 0 } },
        { upsert: true, new: true, useFindAndModify: false }
    );
}

router.get('/cart', isAuthenticated, async (req, res, next) => {
    try {
        const foundCart = await getCart(req.user._id);
        await foundCart.populate('items.item').execPopulate();
        const activeOrder = req.app.locals.checkoutEnabled
            ? await Order.findOne({ owner: req.user._id, active: true }).select('_id') : null;
        res.render('main/cart', {
            foundCart, activeOrder, message: req.flash('remove'),
            cartVersion: cartVersion(foundCart),
            checkoutToken: checkoutToken(req), requestKey: randomUUID()
        });
    } catch (error) {
        next(error);
    }
});

router.post('/product/:product_id', isAuthenticated, async (req, res, next) => {
    const quantity = Number(req.body.quantity);
    if (!/^[a-f0-9]{24}$/i.test(req.params.product_id)) return res.sendStatus(404);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).send('Quantity must be a whole number from 1 to 99.');
    }

    try {
        const product = await Product.findById(req.params.product_id);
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
        res.redirect('/cart');
    } catch (error) {
        next(error);
    }
});

router.post('/remove', isAuthenticated, async (req, res, next) => {
    if (typeof req.body.item !== 'string' || !/^[a-f0-9]{24}$/i.test(req.body.item)) {
        return res.sendStatus(404);
    }

    try {
        const cart = await Cart.findOne({ owner: req.user._id });
        const item = cart && cart.items.id(req.body.item);
        if (!item) return res.sendStatus(404);

        const result = await Cart.updateOne(
            { _id: cart._id, 'items._id': item._id },
            { $pull: { items: { _id: item._id } }, $inc: { total: -item.price } }
        );
        if (!result.nModified) return res.sendStatus(404);
        req.flash('remove', 'Item removed.');
        res.redirect('/cart');
    } catch (error) {
        next(error);
    }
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


router.get('/product/:id', function(req, res, next) {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
    Product.findById(req.params.id, function(err, product) {
        if (err) return next(err);
        if (!product) return res.sendStatus(404);
        res.render('main/product', {
            product: product
        });
    });
});

module.exports = router;