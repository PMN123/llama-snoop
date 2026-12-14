import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { HOST, PORT, handler, metricsPort, parseMetrics } from './server.js';

const authority = HOST + ':' + PORT;
const fixture = [
  '# HELP synthetic fixture',
  'llamacpp:predicted_tokens_seconds 3.14e+1',
  'llamacpp:prompt_tokens_seconds 450.5',
  'llamacpp:requests_processing 2',
  'llamacpp:requests_deferred 0',
  'llamacpp:kv_cache_usage_ratio 0.375',
  'llamacpp:kv_cache_tokens 1536',
  'llamacpp:tokens_predicted_total 880',
  'llamacpp:prompt_tokens_total 6000',
  'llamacpp:requests_processing{label="discard-me"} 6',
  'unrecognized_series 8',
  'discard-me',
].join('\n');

function mock(body, statusCode = 200) {
  return (options, callback) => {
    assert.equal(options.hostname, '127.0.0.1');
    assert.equal(options.port, 8080);
    assert.equal(options.path, '/metrics');
    assert.equal(options.agent, false);
    assert.deepEqual(options.headers, { Accept: 'text/plain' });
    const response = Readable.from([Buffer.from(body)]);
    response.statusCode = statusCode;
    callback(response);
    return new EventEmitter();
  };
}

async function visit(serve, url = '/api/snapshot', headers = {}, method = 'GET') {
  const result = {};
  await serve({ url, method, headers: { host: authority, ...headers } }, {
    writeHead(status, headers) { Object.assign(result, { status, headers }); },
    end(body) { result.body = body.toString(); },
  });
  return result;
}

test('demo advances without a transport call', async () => {
  let time = 0;
  let calls = 0;
  const serve = handler({ now: () => time, transport: () => { calls++; throw new Error(); } });
  const first = JSON.parse((await visit(serve)).body);
  time += 2000;
  const next = JSON.parse((await visit(serve)).body);
  assert.equal(calls, 0);
  assert.equal(first.mode, 'demo');
  assert.equal(first.samples.length, 60);
  assert.deepEqual(next.samples[0], first.samples[1]);
});

test('only numeric allowlisted fields survive a mock metrics response', async () => {
  const result = await visit(handler({ port: '8080', transport: mock(fixture) }));
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), { mode: 'local', samples: [{
    decode: 31.4, prefill: 450.5, active: 2, queued: 0, cache: 0.375,
    cached: 1536, generated: 880, evaluated: 6000,
  }] });
  assert.equal(result.headers['Cache-Control'], 'no-store');
});

test('invalid numeric values, ambiguous counters and labels are rejected', () => {
  for (const value of ['NaN', '-1', 'Inf', '1e200', '3.7', '3 metadata']) {
    assert.throws(() => parseMetrics('llamacpp:requests_processing ' + value));
  }
  assert.throws(() => parseMetrics('llamacpp:kv_cache_usage_ratio 1.1'));
  assert.throws(() => parseMetrics('llamacpp:requests_processing{label="ignored"} 2'));
  assert.throws(() => parseMetrics(fixture + '\nllamacpp:requests_deferred 3'));
});

test('malformed responses, redirects and large bodies do not leak upstream data', async () => {
  for (const transport of [mock('discard-me'), mock(fixture, 302), mock('x'.repeat(131073)),
    () => { throw new Error('discard-me'); }]) {
    const result = await visit(handler({ port: '8080', transport }));
    assert.equal(result.status, 503);
    assert.deepEqual(JSON.parse(result.body), { mode: 'local', samples: [] });
  }
});

test('only an explicit decimal port can enable local reads', () => {
  assert.equal(metricsPort(undefined), null);
  assert.equal(metricsPort('8080'), 8080);
  for (const value of ['', '0', '-1', '65536', '127.0.0.1:1234', '8080/path', String(PORT)]) {
    assert.throws(() => metricsPort(value));
  }
});

test('reject foreign hosts, origins and non-read routes before consulting upstream', async () => {
  let calls = 0;
  const serve = handler({ port: '8080', transport: () => { calls++; throw new Error(); } });
  for (const headers of [{ host: 'invalid.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await visit(serve, undefined, headers)).status, 403);
  }
  assert.equal((await visit(serve, '/', {}, 'POST')).status, 405);
  for (const path of ['/server.js', '/../package.json', '/api/snapshot?port=8080', '/.env']) {
    assert.equal((await visit(serve, path)).status, 404);
  }
  assert.equal(calls, 0);
});

test('UI labels the demo and renders mock rates without contacting a service', async () => {
  const serve = handler();
  const page = (await visit(serve, '/')).body;
  const script = (await visit(serve, '/app.js')).body;
  const css = (await visit(serve, '/styles.css')).body;
  assert.match(css, /--accent/);
  const elements = new Map([...page.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, {
    dataset: {}, addEventListener() {}, getBoundingClientRect: () => ({ width: 360, height: 120 }),
    getContext: () => new Proxy({}, { get: () => () => {} }),
  }]));
  for (const [source, title] of [[serve, 'SIMULATED DEMO'],
    [handler({ port: '8080', transport: mock(fixture) }), 'LOCAL METRICS'],
    [handler({ port: '8080', transport: mock('invalid') }), 'UNAVAILABLE']]) {
    const data = await visit(source);
    await runInNewContext(script, {
      document: { getElementById: id => elements.get(id) },
      window: { addEventListener() {} },
      fetch: async () => ({ ok: data.status === 200, json: async () => JSON.parse(data.body) }),
      getComputedStyle: () => ({ getPropertyValue: () => '#123' }),
      setTimeout() {}, AbortController,
    });
    assert.equal(elements.get('source').textContent, title);
    if (title === 'LOCAL METRICS') assert.equal(elements.get('active').textContent, '2');
    if (title === 'UNAVAILABLE') assert.equal(elements.get('active').textContent, '—');
  }
});
