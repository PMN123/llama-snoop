import { readFileSync } from 'node:fs';
import { createServer, get } from 'node:http';

export const HOST = '127.0.0.1';
export const PORT = 4766;
const authority = HOST + ':' + PORT;
const files = new Map([
  ['/', ['text/html', readFileSync(new URL('./public/index.html', import.meta.url))]],
  ['/styles.css', ['text/css', readFileSync(new URL('./public/styles.css', import.meta.url))]],
  ['/app.js', ['text/javascript', readFileSync(new URL('./public/app.js', import.meta.url))]],
]);

// Only unlabeled, finite aggregate values reach the browser.
const fields = new Map([
  ['llamacpp:predicted_tokens_seconds', 'decode'],
  ['llamacpp:prompt_tokens_seconds', 'prefill'],
  ['llamacpp:requests_processing', 'active'],
  ['llamacpp:requests_deferred', 'queued'],
  ['llamacpp:tokens_predicted_total', 'generated'],
  ['llamacpp:prompt_tokens_total', 'evaluated'],
  ['llamacpp:kv_cache_usage_ratio', 'cache'],
  ['llamacpp:kv_cache_tokens', 'cached'],
]);

export function metricsPort(value) {
  if (value === undefined) return null;
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535 || Number(value) === PORT) {
    throw new Error('Choose a local metrics port between 1 and 65535, distinct from the dashboard.');
  }
  return Number(value);
}

export function parseMetrics(text) {
  const sample = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^(llamacpp:[a-z_]+)[ \t]+(\+?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)[ \t]*$/.exec(line);
    if (!match) continue;
    const key = fields.get(match[1]);
    const value = Number(match[2]);
    if (!key || !Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER) continue;
    if (key === 'cache' && value > 1) continue;
    if (!['decode', 'prefill', 'cache'].includes(key) && !Number.isSafeInteger(value)) continue;
    if (Object.hasOwn(sample, key)) throw new Error('Duplicate aggregate');
    sample[key] = value;
  }
  if (!Object.keys(sample).length) throw new Error('Missing metrics');
  return sample;
}

// The transport can be replaced by a memory-only test double. The real
// transport has one fixed destination, no redirect handling and no proxy.
export function readMetrics(port, transport = get) {
  return new Promise((resolve, reject) => {
    const request = transport({
      hostname: HOST, port, path: '/metrics', agent: false,
      headers: { Accept: 'text/plain' }, signal: AbortSignal.timeout(1300),
    }, async response => {
      try {
        if (response.statusCode !== 200) throw new Error('Unavailable');
        let total = 0;
        const chunks = [];
        for await (const chunk of response) {
          total += chunk.length;
          if (total > 128 * 1024) throw new Error('Oversized response');
          chunks.push(chunk);
        }
        resolve(parseMetrics(Buffer.concat(chunks).toString('utf8')));
      } catch {
        response.destroy();
        reject(new Error('Metrics unavailable'));
      }
    });
    request.on('error', () => reject(new Error('Metrics unavailable')));
  });
}

export function demo(tick) {
  const phase = tick * 0.21;
  const active = 2 + Math.round(1.5 * Math.sin(phase));
  return {
    decode: Math.round(340 + 63 * Math.sin(phase) + 29 * Math.cos(phase * 3.1)) / 10,
    prefill: Math.round(570 + 140 * Math.sin(phase * 1.6) + 75 * Math.cos(phase * 3.8)),
    active, queued: active === 3 ? 1 : 0,
    generated: 9624 + 68 * tick, evaluated: 41080 + 192 * tick,
    cache: (2100 + 13 * (tick % 90)) / 4096,
    cached: 2100 + 13 * (tick % 90),
  };
}

export function handler({ port, transport, now = Date.now } = {}) {
  const local = metricsPort(port);
  const first = now();
  return async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      });
      res.end(body);
    };
    const headers = req.headers;
    if (headers.host !== authority ||
        (headers.origin !== undefined && headers.origin !== 'http://' + authority) ||
        ![undefined, 'none', 'same-origin'].includes(headers['sec-fetch-site'])) {
      return send(403, 'text/plain', 'Forbidden');
    }
    if (req.method !== 'GET') return send(405, 'text/plain', 'GET only');
    if (files.has(req.url)) return send(200, ...files.get(req.url));
    if (req.url !== '/api/snapshot') return send(404, 'text/plain', 'Missing resource');
    if (local === null) {
      const tick = Math.max(0, Math.floor((now() - first) / 2000));
      const samples = Array.from({ length: 60 }, (_, i) => demo(tick + i));
      return send(200, 'application/json', JSON.stringify({ mode: 'demo', samples }));
    }
    try {
      const sample = await readMetrics(local, transport);
      send(200, 'application/json', JSON.stringify({ mode: 'local', samples: [sample] }));
    } catch {
      send(503, 'application/json', JSON.stringify({ mode: 'local', samples: [] }));
    }
  };
}

if (import.meta.main) {
  createServer(handler({ port: process.env.LLAMA_METRICS_PORT })).listen(PORT, HOST);
}
