const mongoose = require('mongoose');
const { Schema } = mongoose;
const { searchIndexed } = require('../services/indexed-search');

const ProductSchema = new Schema({
    category: { type: Schema.Types.ObjectId, ref: 'Category' },
    name: String,
    price: Number,
    image: String,
    sampleKey: String
});

ProductSchema.index({ sampleKey: 1 }, { unique: true, sparse: true });

const resultLimit = 30;

function escapeRegex(text) {
    return text.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, '\\$&');
}

function isOneEditApart(term, word) {
    if (Math.abs(term.length - word.length) > 1) return false;
    if (term.length > word.length) [term, word] = [word, term];

    let position = 0;
    while (position < term.length && term[position] === word[position]) position++;
    if (term.length < word.length) {
        return term.slice(position) === word.slice(position + 1);
    }
    return term.slice(position + 1) === word.slice(position + 1) ||
        (term[position] === word[position + 1] &&
         term[position + 1] === word[position] &&
         term.slice(position + 2) === word.slice(position + 2));
}

function decodeCursor(token, query) {
    if (token === undefined) return null;
    try {
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(token)) throw new Error();
        const page = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
        if (page.query !== query || typeof page.name !== 'string' ||
            typeof page.id !== 'string' || !/^[a-f0-9]{24}$/.test(page.id) ||
            ![null, 0, 1, 2].includes(page.rank)) throw new Error();
        return { ...page, id: new mongoose.Types.ObjectId(page.id) };
    } catch {
        const error = new Error('Invalid search cursor. Start a new search.');
        error.code = 'INVALID_SEARCH_CURSOR';
        throw error;
    }
}

function afterCursor(page) {
    return [
        { name: { $gt: page.name } },
        { name: page.name, _id: { $gt: page.id } }
    ];
}

async function formatPage(Product, results, query, fuzzy) {
    const products = results.slice(0, resultLimit);
    let nextCursor = null;
    if (results.length > resultLimit) {
        const last = products[products.length - 1];
        nextCursor = Buffer.from(JSON.stringify({
            query, name: last.name, id: String(last._id),
            rank: fuzzy ? null : last.searchRank
        })).toString('base64url');
    }
    for (const product of products) delete product.searchRank;
    await Product.populate(products, { path: 'category', options: { lean: true } });
    return { products, nextCursor };
}

async function findTypoMatches(Product, terms, page) {
    const minimumLength = terms.length > 1 ? 3 : 4;
    if (!terms.some(term => term.length >= minimumLength) ||
        !terms.every(term => /^[\p{L}\p{N}]+$/u.test(term))) return [];

    const matches = [];
    const filter = page ? { $or: afterCursor(page) } : {};
    const cursor = Product.find(filter).sort({ name: 1, _id: 1 }).lean().cursor();
    try {
        for await (const product of cursor) {
            const name = (product.name || '').toLowerCase();
            const words = name.match(/[\p{L}\p{N}]+/gu) || [];
            if (terms.every(term => name.includes(term) ||
                (term.length >= minimumLength && /\p{L}/u.test(term) &&
                    words.some(word => isOneEditApart(term, word))))) {
                matches.push(product);
                if (matches.length > resultLimit) break;
            }
        }
    } finally {
        await cursor.close();
    }

    return matches;
}

ProductSchema.statics.searchCatalog = async function (input, cursor) {
    const query = typeof input === 'string'
        ? input.trim().replace(/\s+/g, ' ').slice(0, 80).trim() : '';
    const normalized = query.toLowerCase();
    if (process.env.MONGODB_SEARCH_BACKEND === 'indexed') {
        return searchIndexed(this, normalized, cursor, resultLimit);
    }
    const page = decodeCursor(cursor, normalized);
    if (!query) return { products: [], nextCursor: null };

    const terms = normalized.split(' ');
    if (page && page.rank === null) {
        return formatPage(this, await findTypoMatches(this, terms, page), normalized, true);
    }
    const orderedPhrase = terms.map(escapeRegex).join('\\s+');
    const results = await this.aggregate([
        { $match: { $and: terms.map(term => ({
            name: { $regex: escapeRegex(term), $options: 'i' }
        })) } },
        { $addFields: { searchRank: { $switch: {
            branches: [
                { case: { $regexMatch: { input: '$name', regex: '^' + orderedPhrase + '$', options: 'i' } }, then: 0 },
                { case: { $regexMatch: { input: '$name', regex: orderedPhrase, options: 'i' } }, then: 1 }
            ],
            default: 2
        } } } },
        ...(page ? [{ $match: { $or: [
            { searchRank: { $gt: page.rank } },
            { searchRank: page.rank, $or: afterCursor(page) }
        ] } }] : []),
        { $sort: { searchRank: 1, name: 1, _id: 1 } },
        { $limit: resultLimit + 1 }
    ]);

    if (results.length || page) return formatPage(this, results, normalized, false);
    return formatPage(this, await findTypoMatches(this, terms, null), normalized, true);
};

module.exports = mongoose.model('Product', ProductSchema);
