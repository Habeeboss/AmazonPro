var mongoose = require('mongoose');
var Schema = mongoose.Schema;

var CartSchema = new Schema({
    owner: {type: Schema.Types.ObjectId, ref:'User', required: true, unique: true},
    total: {type: Number, default: 0},
    items: [{
        item: {type: Schema.Types.ObjectId, ref: 'Product'},
        quantity: {type: Number, default: 1},
        price: {type: Number, default: 0},
    }]
});

module.exports = mongoose.model('Cart',CartSchema);

// 64b7fc26bf0de42bb0362dde
