const ALLOWED_ORIGINS = new Set([
  'https://kestreldevtools.site',
  'https://www.kestreldevtools.site',
  'https://augustfu-droid.github.io',
]);

const SELF_HOSTS = new Set([
  'kestreldevtools.site',
  'www.kestreldevtools.site',
]);

const BOT_UA_RE = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|curl|wget|python|node|go-http|httpclient|scrapy|axios|playwright|puppeteer|selenium|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|preview|scanner|monitor/i;

export function normalizePath(raw) {
  let s = String(raw || '/').trim();
  const q = s.search(/[?#]/);
  if (q !== -1) s = s.slice(0, q);
  if (!s.startsWith('/')) s = '/' + s;
  s = s.replace(/\/{2,}/g, '/');
  if (s.length > 1 && s.endsWith('/index.html')) {
    s = s.slice(0, -'index.html'.length);
  }
  s = s.replace(/[^A-Za-z0-9/._-]/g, '');
  if (!s) s = '/';
  return s.slice(0, 120);
}

export function normalizeReferrer(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'direct';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'direct';
    const host = u.hostname.toLowerCase().replace(/^www\./, '').slice(0, 80);
    if (!host || SELF_HOSTS.has(host) || SELF_HOSTS.has('www.' + host)) return 'direct';
    return host;
  } catch {
    return 'direct';
  }
}

export function normalizeCountry(raw) {
  const s = String(raw || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : 'XX';
}

export function isBotUa(ua) {
  const s = String(ua || '').trim();
  if (!s || s.length < 8) return true;
  return BOT_UA_RE.test(s);
}

export function utcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function buildBeaconScript(endpointOrigin) {
  const ep = `${endpointOrigin}/e`;
  return `(function(){try{if(navigator.webdriver)return;var h=location.hostname;if(!h||h==="localhost"||h==="127.0.0.1"||location.protocol==="file:")return;var d=JSON.stringify({p:location.pathname||"/",r:document.referrer||""});if(navigator.sendBeacon){navigator.sendBeacon(${JSON.stringify(ep)},new Blob([d],{type:"text/plain;charset=UTF-8"}));}else{fetch(${JSON.stringify(ep)},{method:"POST",body:d,headers:{"Content-Type":"text/plain;charset=UTF-8"},keepalive:true,credentials:"omit",mode:"cors"}).catch(function(){});}}catch(e){}})();\n`;
}

function corsHeaders(origin, forRead = false) {
  const allow = forRead ? '*' : (ALLOWED_ORIGINS.has(origin) ? origin : 'https://kestreldevtools.site');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': forRead ? 'GET, OPTIONS' : 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, url.pathname === '/stats') });
    }

    if (url.pathname === '/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'kestrel-site-analytics',
          cookies: false,
          ipStored: false,
          freeTier: true,
          dbBound: Boolean(env && env.DB),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/b.js' && request.method === 'GET') {
      const body = buildBeaconScript(url.origin);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
      });
    }

    if (url.pathname === '/e' && request.method === 'POST') {
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return new Response(null, { status: 403, headers: corsHeaders(origin, false) });
      }
      const ua = request.headers.get('User-Agent') || '';
      if (isBotUa(ua)) {
        return new Response(null, { status: 204, headers: corsHeaders(origin, false) });
      }

      let payload = {};
      try {
        const text = await request.text();
        if (text && text.length <= 2048) payload = JSON.parse(text);
      } catch {
        return new Response(null, { status: 204, headers: corsHeaders(origin, false) });
      }

      const day = utcDay();
      const pagePath = normalizePath(payload.p);
      const ref = normalizeReferrer(payload.r);
      const country = normalizeCountry(request.cf?.country);

      if (env && env.DB) {
        await env.DB.prepare(
          `INSERT INTO pageviews (day, path, ref, country, views)
           VALUES (?1, ?2, ?3, ?4, 1)
           ON CONFLICT(day, path, ref, country) DO UPDATE SET views = views + 1`
        ).bind(day, pagePath, ref, country).run();
      }

      return new Response(null, {
        status: 204,
        headers: { ...corsHeaders(origin, false), 'Cache-Control': 'no-store' },
      });
    }

    if (url.pathname === '/stats' && request.method === 'GET') {
      const daysParam = Number(url.searchParams.get('days') || '14');
      const days = Number.isFinite(daysParam) ? Math.min(90, Math.max(1, Math.floor(daysParam))) : 14;
      const cutoff = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);

      if (!env || !env.DB) {
        return new Response(JSON.stringify({ ok: false, error: 'DB not bound' }), {
          status: 503,
          headers: { ...corsHeaders(origin, true), 'Content-Type': 'application/json; charset=utf-8' },
        });
      }

      const [byDayRes, byPathRes, byRefRes, byCountryRes] = await Promise.all([
        env.DB.prepare(
          'SELECT day, SUM(views) AS views FROM pageviews WHERE day >= ?1 GROUP BY day ORDER BY day DESC'
        ).bind(cutoff).all(),
        env.DB.prepare(
          'SELECT path, SUM(views) AS views FROM pageviews WHERE day >= ?1 GROUP BY path ORDER BY views DESC LIMIT 30'
        ).bind(cutoff).all(),
        env.DB.prepare(
          'SELECT ref, SUM(views) AS views FROM pageviews WHERE day >= ?1 GROUP BY ref ORDER BY views DESC LIMIT 20'
        ).bind(cutoff).all(),
        env.DB.prepare(
          'SELECT country, SUM(views) AS views FROM pageviews WHERE day >= ?1 GROUP BY country ORDER BY views DESC LIMIT 20'
        ).bind(cutoff).all(),
      ]);

      const byDay = byDayRes.results || [];
      const totalViews = byDay.reduce((sum, r) => sum + Number(r.views || 0), 0);

      return new Response(
        JSON.stringify({
          ok: true,
          cost: '$0/mo Cloudflare Workers + D1 Free Tier',
          cookies: false,
          ipStored: false,
          days,
          since: cutoff,
          totalViews,
          byDay,
          topPaths: byPathRes.results || [],
          topReferrers: byRefRes.results || [],
          topCountries: byCountryRes.results || [],
        }, null, 2),
        {
          status: 200,
          headers: {
            ...corsHeaders(origin, true),
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    return new Response('Not Found', { status: 404 });
  },
};
