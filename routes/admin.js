var router = require('express').Router();
var Category = require('../models/category');
const { isAuthenticated, isAdmin } = require('../config/passport');



router.get('/add-category', isAuthenticated, isAdmin, function(req, res, next) {
    res.render('admin/add-category', {message: req.flash('success') });
});


router.post(['/add-category', '/api/categories'], isAuthenticated, isAdmin, async function(req, res, next) {
    var category = new Category();
    if (typeof req.body.name !== 'string' || !req.body.name.trim() || req.body.name.trim().length > 80) {
        return res.status(400).send('Enter a category name up to 80 characters.');
    }
    category.name = req.body.name.trim();

    try {
        await category.save();
    } catch (err) {
        if (err.code === 11000) return res.status(409).send('Category already exists.');
        return next(err);
    }
    if (req.path === '/api/categories') return res.status(201).json(category);
    req.flash('success', 'Successfully added a category');
    return res.redirect('/add-category');
})


module.exports = router;
