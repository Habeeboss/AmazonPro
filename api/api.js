const router = require('express').Router();
const Product = require('../models/product');

router.post('/search', async (req, res, next) => {
    try {
        const { products, nextCursor } = await Product.searchCatalog(req.body.search_term, req.body.cursor);
        res.json({ hits: { hits: products.map(product => ({ _id: product._id, _source: product })) }, nextCursor });
    } catch (error) {
        if (error.code === 'INVALID_SEARCH_CURSOR') return res.status(400).json({ error: error.message });
        next(error);
    }
});

module.exports = router;
