const indexName = 'amazonpro_catalog_v1';
const maxGrams = 15;
const keyword = {
    name: 'catalogKeyword',
    tokenizer: { type: 'keyword' },
    tokenFilters: [{ type: 'lowercase' }]
};
const definition = {
    mappings: {
        dynamic: false,
        fields: {
            _id: { type: 'objectId' },
            name: [
                { type: 'token' },
                {
                    type: 'string',
                    analyzer: 'lucene.standard',
                    multi: {
                        whole: { type: 'string', analyzer: keyword.name },
                        substring: { type: 'string', analyzer: 'catalogSubstrings', searchAnalyzer: keyword.name }
                    }
                }
            ]
        }
    },
    analyzers: [keyword, {
        ...keyword,
        name: 'catalogSubstrings',
        tokenFilters: [...keyword.tokenFilters, { type: 'nGram', minGram: 1, maxGram: maxGrams }]
    }]
};

function invalidCursor() {
    const error = new Error('Invalid search cursor. Start a new search.');
    error.code = 'INVALID_SEARCH_CURSOR';
    return error;
}

function parseCursor(cursor, query) {
    if (cursor === undefined) return null;
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(cursor)) throw invalidCursor();
    let page;
    try {
        page = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
        throw invalidCursor();
    }
    if (!page || page.query !== query || page.index !== indexName || typeof page.fuzzy !== 'boolean' ||
        typeof page.token !== 'string' || !/^[A-Za-z0-9+/_=-]{1,4096}$/.test(page.token)) throw invalidCursor();
    return page;
}

function substring(query) {
    if ([...query].length <= maxGrams) {
        return { text: { query, path: { value: 'name', multi: 'substring' } } };
    }
    const literal = query.replace(/[\\*?]/g, '\\$&');
    return { wildcard: { query: '*' + literal + '*', path: { value: 'name', multi: 'whole' }, allowAnalyzedField: true } };
}

function matchCondition(terms, fuzzy) {
    const minimumLength = terms.length > 1 ? 3 : 4;
    return terms.map(term => {
        const literal = substring(term);
        if (!fuzzy || term.length < minimumLength || !/\p{L}/u.test(term)) return literal;
        return { compound: { should: [
            literal,
            { text: { query: term, path: 'name', fuzzy: { maxEdits: 1, maxExpansions: 50 } } }
        ], minimumShouldMatch: 1 } };
    });
}

function buildPipeline(query, terms, page, fuzzy, limit) {
    const ordered = substring(query);
    const operator = ordered.text || ordered.wildcard;
    operator.score = { constant: { value: 1 } };

    const search = {
        index: indexName,
        compound: {
            filter: matchCondition(terms, fuzzy),
            should: [
                { text: { query, path: { value: 'name', multi: 'whole' }, score: { constant: { value: 2 } } } },
                ordered
            ]
        },
        sort: { score: { $meta: 'searchScore' }, name: 1, _id: 1 }
    };
    if (page) search.searchAfter = page.token;
    return [
        { $search: search },
        { $limit: limit + 1 },
        { $addFields: { searchToken: { $meta: 'searchSequenceToken' } } }
    ];
}

async function searchIndexed(Product, query, cursor, limit) {
    const page = parseCursor(cursor, query);
    if (!query) return { products: [], nextCursor: null };
    const terms = query.split(' ');
    let fuzzy = Boolean(page?.fuzzy);
    let results = await Product.aggregate(buildPipeline(query, terms, page, fuzzy, limit));
    if (!page && !results.length && terms.every(term => /^[\p{L}\p{N}]+$/u.test(term)) &&
        terms.some(term => term.length >= (terms.length > 1 ? 3 : 4) && /\p{L}/u.test(term))) {
        fuzzy = true;
        results = await Product.aggregate(buildPipeline(query, terms, null, fuzzy, limit));
    }

    const products = results.slice(0, limit);
    let nextCursor = null;
    if (results.length > limit) {
        nextCursor = Buffer.from(JSON.stringify({
            query, index: indexName, fuzzy, token: products[products.length - 1].searchToken
        })).toString('base64url');
    }
    for (const product of products) delete product.searchToken;
    await Product.populate(products, { path: 'category', options: { lean: true } });
    return { products, nextCursor };
}

async function ensureSearchIndex(db, collection) {
    const indexes = () => db.collection(collection).aggregate([{ $listSearchIndexes: { name: indexName } }]).toArray();
    if (!(await indexes()).length) {
        await db.command({ createSearchIndexes: collection, indexes: [{ name: indexName, definition }] });
    }
    for (let attempt = 0; attempt < 180; attempt++) {
        const [index] = await indexes();
        if (index?.queryable && index.status === 'READY') return;
        if (index?.status === 'FAILED') throw new Error('The MongoDB Search index failed to build.');
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('Timed out waiting for the MongoDB Search index.');
}

module.exports = { searchIndexed, ensureSearchIndex };
