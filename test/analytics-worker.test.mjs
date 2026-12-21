import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  normalizePath,
  normalizeReferrer,
  normalizeCountry,
  isBotUa,
  buildBeaconScript,
} from '../analytics-worker/src/worker.mjs';

function createMockDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async run() {
              if (sql.startsWith('INSERT INTO pageviews')) {
                const [day, p, ref, country] = params;
                const key = `${day}|${p}|${ref}|${country}`;
                const cur = rows.get(key) || { day, path: p, ref, country, views: 0 };
                cur.views += 1;
                rows.set(key, cur);
              }
              return { success: true };
            },
            async all() {
              const cutoff = params[0];
              const list = [...rows.values()].filter((r) => r.day >= cutoff);
              const group = (field) => {
                const acc = new Map();
                for (const r of list) acc.set(r[field], (acc.get(r[field]) || 0) + r.views);
                return [...acc.entries()]
                  .map(([k, v]) => ({ [field]: k, views: v }))
                  .sort((a, b) => b.views - a.views);
              };
              if (sql.includes('GROUP BY day')) return { results: group('day').sort((a, b) => b.day.localeCompare(a.day)) };
              if (sql.includes('GROUP BY path')) return { results: group('path') };
              if (sql.includes('GROUP BY ref')) return { results: group('ref') };
              if (sql.includes('GROUP BY country')) return { results: group('country') };
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

test('analytics normalization strips queries, tokens, and self-referrals (Zero-PII)', () => {
  assert.equal(normalizePath('/radar.html?token=secret&email=a@b.com#buy'), '/radar.html');
  assert.equal(normalizePath('/index.html'), '/');
  assert.equal(normalizePath('/ml108/index.html'), '/ml108/');
  assert.equal(normalizeReferrer('https://news.ycombinator.com/item?id=50983240'), 'news.ycombinator.com');
  assert.equal(normalizeReferrer('https://kestreldevtools.site/radar.html'), 'direct');
  assert.equal(normalizeReferrer('https://www.kestreldevtools.site/'), 'direct');
  assert.equal(normalizeReferrer(''), 'direct');
  assert.equal(normalizeCountry('us'), 'US');
  assert.equal(normalizeCountry('invalid'), 'XX');
  assert.equal(isBotUa('curl/8.4.0'), true);
  assert.equal(isBotUa('Mozilla/5.0 (compatible; Googlebot/2.1)'), true);
  assert.equal(isBotUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0'), false);
});

test('analytics worker serves valid cookieless /b.js, filters bots/cross-origin, and aggregates /stats', async () => {
  const env = { DB: createMockDb() };

  const jsRes = await worker.fetch(new Request('https://kestrel-site-analytics.kestrel-devtools.workers.dev/b.js'), env);
  assert.equal(jsRes.status, 200);
  const jsText = await jsRes.text();
  assert.doesNotThrow(() => new Function(jsText), '/b.js must parse cleanly');
  assert.equal(/cookie|localStorage|sessionStorage/i.test(jsText), false, '/b.js must never touch cookies or web storage');

  // Cross-origin spam rejected
  const spamRes = await worker.fetch(new Request('https://kestrel-site-analytics.kestrel-devtools.workers.dev/e', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'User-Agent': 'Mozilla/5.0 Chrome/131.0' },
    body: JSON.stringify({ p: '/radar.html', r: '' }),
  }), env);
  assert.equal(spamRes.status, 403);
  assert.equal(env.DB.rows.size, 0);

  // Bot ignored without writing
  const botRes = await worker.fetch(new Request('https://kestrel-site-analytics.kestrel-devtools.workers.dev/e', {
    method: 'POST',
    headers: { Origin: 'https://kestreldevtools.site', 'User-Agent': 'curl/8.0' },
    body: JSON.stringify({ p: '/radar.html', r: '' }),
  }), env);
  assert.equal(botRes.status, 204);
  assert.equal(env.DB.rows.size, 0);

  // Real visit recorded with zero cookies
  const humanReq = new Request('https://kestrel-site-analytics.kestrel-devtools.workers.dev/e', {
    method: 'POST',
    headers: { Origin: 'https://kestreldevtools.site', 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/537.36 Chrome/131.0' },
    body: JSON.stringify({ p: '/radar.html?lang=en', r: 'https://news.ycombinator.com/item?id=123' }),
  });
  Object.defineProperty(humanReq, 'cf', { value: { country: 'US' } });
  const okRes = await worker.fetch(humanReq, env);
  assert.equal(okRes.status, 204);
  assert.equal(okRes.headers.get('set-cookie'), null);

  const statsRes = await worker.fetch(new Request('https://kestrel-site-analytics.kestrel-devtools.workers.dev/stats?days=7'), env);
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.equal(stats.ok, true);
  assert.equal(stats.totalViews, 1);
  assert.equal(stats.topPaths[0].path, '/radar.html');
  assert.equal(stats.topReferrers[0].ref, 'news.ycombinator.com');
  assert.equal(stats.topCountries[0].country, 'US');
});
