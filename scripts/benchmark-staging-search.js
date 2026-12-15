const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

const timeoutMs = 15000;
const maxInFlight = 128;

function endpoint(value) {
    const url = new URL(value);
    assert.ok(!url.username && !url.password && !url.search && !url.hash,
        'Use a plain endpoint URL and configure authentication through the environment.');
    assert.ok(url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)),
    'Use HTTPS for remote endpoints.');
    return url;
}

async function search(target, term) {
    const start = performance.now();
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (target.authorization) headers.Authorization = target.authorization;
        const response = await fetch(target.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ search_term: term }),
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (!response.ok) {
            await response.body?.cancel();
            return { error: 'HTTP ' + response.status };
        }

        const page = await response.json();
        const hits = page?.hits?.hits;
        if (!Array.isArray(hits) || hits.length > 30 ||
            hits.some(hit => typeof hit?._id !== 'string' || !hit._source) ||
            !Object.hasOwn(page, 'nextCursor') ||
            (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor))) {
            return { error: 'Invalid search response' };
        }
        const ids = new Set(hits.map(hit => hit._id));
        if (ids.size !== hits.length) return { error: 'Duplicate IDs on the first page' };
        return { ms: performance.now() - start, empty: hits.length === 0, hasMore: Boolean(page.nextCursor) };
    } catch (error) {
        return { error: error.name === 'TimeoutError' ? 'Timed out' : 'Request failed' };
    }
}

async function run(target, workload) {
    const results = [];
    const active = new Set();
    const { queries, requests, requestsPerSecond } = workload;
    const start = performance.now();

    for (let index = 0; index < requests; index++) {
        const wait = start + index * 1000 / requestsPerSecond - performance.now();
        if (wait > 0) await delay(wait);
        if (active.size >= maxInFlight) {
            results.push({ error: 'Runner in-flight limit reached' });
            continue;
        }
        const pending = search(target, queries[index % queries.length])
            .then(result => results.push(result)).finally(() => active.delete(pending));
        active.add(pending);
    }
    await Promise.all(active);

    const successes = results.filter(result => !result.error);
    const timings = successes.map(result => result.ms).sort((first, second) => first - second);
    const percentile = rank => timings.length
        ? Number(timings[Math.ceil(rank * timings.length) - 1].toFixed(1)) : null;
    const failures = {};
    for (const result of results) {
        if (result.error) failures[result.error] = (failures[result.error] || 0) + 1;
    }
    return {
        backend: target.name,
        offeredRequests: requests,
        targetRequestsPerSecond: requestsPerSecond,
        completedRequestsPerSecond: Number((successes.length * 1000 / (performance.now() - start)).toFixed(1)),
        successes: successes.length,
        failures,
        emptyPages: successes.filter(result => result.empty).length,
        pagesWithContinuation: successes.filter(result => result.hasMore).length,
        p50Ms: percentile(.5),
        p95Ms: percentile(.95),
        p99Ms: percentile(.99)
    };
}

async function main() {
    assert.ok(process.argv[2], 'Pass a JSON workload file.');
    const workload = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
    const { queries, requests, requestsPerSecond } = workload;
    assert.ok(Array.isArray(queries) && queries.length > 0 &&
        queries.every(query => typeof query === 'string' && query.trim()),
    'Provide a non-empty array of sanitized search terms.');
    assert.ok(Number.isInteger(requests) && requests >= 1 &&
        Number.isFinite(requestsPerSecond) && requestsPerSecond > 0, 'Set a valid request count and traffic rate.');

    const targets = [
        { name: 'scan', url: endpoint(process.env.STAGING_SCAN_SEARCH_URL),
            authorization: process.env.STAGING_SCAN_AUTHORIZATION },
        { name: 'indexed', url: endpoint(process.env.STAGING_INDEXED_SEARCH_URL),
            authorization: process.env.STAGING_INDEXED_AUTHORIZATION }
    ];
    assert.notEqual(targets[0].url.href, targets[1].url.href, 'Provide separate URLs for the two backends.');

    for (const target of targets) {
        const warmup = await search(target, queries[0]);
        assert.ok(!warmup.error, target.name + ' preflight failed: ' + warmup.error);
    }

    let failed = false;
    for (const [round, order] of [targets, [...targets].reverse()].entries()) {
        for (const target of order) {
            const result = await run(target, workload);
            console.log(JSON.stringify({ round: round + 1, ...result }));
            if (Object.keys(result.failures).length) failed = true;
        }
    }
    if (failed) process.exitCode = 1;
}

main().catch(error => {
    console.error(error.name === 'AssertionError' ? error.message : 'Could not start the staging benchmark. Check the workload and endpoint configuration.');
    process.exitCode = 1;
});
