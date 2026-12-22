const Cart = require('../models/cart');

module.exports = async function(req, res, next) {
    if (!req.user) return next();

    try {
        const cart = await Cart.findOne({ owner: req.user._id });
        res.locals.cart = cart ? cart.items.reduce((total, item) => total + item.quantity, 0) : 0;
    } catch (error) {
        return next(error);
    }
    next();
};
