#!/usr/bin/env node
/**
 * Syncs curated & newly released flagship LLMs (Chinese + Global) into docs/calc.html.
 * Fetches OpenRouter's free public model feed at CI/build time so docs/calc.html
 * stays 100% browser-offline with Content-Security-Policy connect-src 'none'.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CATALOG_PATH = path.join(REPO_ROOT, 'scripts', 'curated-models.json');
const RADAR_V2_PATH = path.join(REPO_ROOT, 'scripts', 'radar-prices-v2.json');
const CALC_HTML_PATH = path.join(REPO_ROOT, 'docs', 'calc.html');
const API_PRICES_PATH = path.join(REPO_ROOT, 'docs', 'api', 'model-prices.json');

const START_MARKER = '/* === AUTO_SYNC_MODELS_START === */';
const END_MARKER = '/* === AUTO_SYNC_MODELS_END === */';
const DATE_START = '<!-- AUTO_SYNC_DATE_START -->';
const DATE_END = '<!-- AUTO_SYNC_DATE_END -->';

const DRY_RUN = process.argv.includes('--dry-run') || process.argv.includes('--check');

function roundPrice(v) {
  return Number(Number(v).toFixed(4));
}

function cleanLabel(rawName, idSlug) {
  let label = String(rawName || idSlug || '').trim();
  const colonIdx = label.indexOf(':');
  if (colonIdx !== -1 && colonIdx < 20) {
    label = label.slice(colonIdx + 1).trim();
  }
  return label;
}

function renderModelsArray(models) {
  const cn = models.filter((m) => m.region === 'cn');
  const gl = models.filter((m) => m.region === 'global');
  const formatItem = (m) => {
    const obj = {
      id: m.id,
      region: m.region,
      provider: m.provider,
      label: m.label,
      inputPer1M: m.inputPer1M,
      outputPer1M: m.outputPer1M,
      contextWindow: m.contextWindow,
    };
    return '        ' + JSON.stringify(obj);
  };
  return [
    '      var MODELS = [',
    '        // Chinese Flagships (' + cn.length + ')',
    cn.map(formatItem).join(',\n') + ',',
    '        // Global Flagships (' + gl.length + ')',
    gl.map(formatItem).join(',\n'),
    '      ];',
  ].join('\n');
}

async function fetchLiveUsdToCny() {
  const sources = [
    {
      name: 'open.er-api.com',
      url: 'https://open.er-api.com/v6/latest/USD',
      parse: (data) => {
        const rate = Number(data?.rates?.CNY);
        const dt = data?.time_last_update_unix
          ? new Date(data.time_last_update_unix * 1000).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10);
        return { rate, date: dt };
      },
    },
    {
      name: 'frankfurter.app',
      url: 'https://api.frankfurter.app/latest?from=USD&to=CNY',
      parse: (data) => ({ rate: Number(data?.rates?.CNY), date: String(data?.date || '').slice(0, 10) }),
    },
  ];
  for (const src of sources) {
    try {
      const res = await fetch(src.url, {
        headers: { 'User-Agent': 'kestrel-devtools-fx-sync/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const body = await res.json();
      const { rate, date } = src.parse(body);
      if (Number.isFinite(rate) && rate > 3 && rate < 15 && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { rate: Number(rate.toFixed(4)), date, source: src.name };
      }
    } catch {}
  }
  return null;
}

function buildApiPricingJson(liveFx) {
  // Preserve Agent Usage Radar's strict schemaVersion 2 contract (nativeCurrency,
  // pricingStatus, exact SKU aliases, effective-dated rate schedules & non-fabricated credits).
  const raw = fs.readFileSync(RADAR_V2_PATH, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  if (parsed.schemaVersion !== 2 || !Number.isInteger(parsed.revision)) {
    throw new Error('scripts/radar-prices-v2.json must be schemaVersion 2 with integer revision');
  }
  if (liveFx && (parsed.usdToCny !== liveFx.rate || parsed.fx?.asOf !== liveFx.date || parsed.fx?.status !== 'verified')) {
    parsed.usdToCny = liveFx.rate;
    parsed.fx = {
      status: 'verified',
      asOf: liveFx.date,
      note: `Reference USD/CNY rate (${liveFx.source}, ${liveFx.date} UTC); refreshed daily via sync-prices.`,
    };
    if (liveFx.date > String(parsed.updatedAt || '')) {
      parsed.updatedAt = liveFx.date;
    }
    parsed.revision += 1;
    console.log(`Updated USD/CNY FX rate to ${liveFx.rate} (${liveFx.date}, ${liveFx.source}), revision=${parsed.revision}.`);
  }
  return parsed;
}

function verifyCalcHtml(html) {
  if (!html.includes("connect-src 'none'")) {
    throw new Error("Missing CSP connect-src 'none' in docs/calc.html");
  }
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (!scripts.length) {
    throw new Error('No inline <script> blocks found in docs/calc.html');
  }
  for (const s of scripts) {
    new Function(s[1]);
  }
}

async function main() {
  const catalogRaw = fs.readFileSync(CATALOG_PATH, 'utf8').replace(/^\uFEFF/, '');
  const catalog = JSON.parse(catalogRaw);
  const excludeRe = new RegExp(catalog.excludeIdRegex, 'i');
  const watched = catalog.watchedVendors || {};

  let liveModels = [];
  let feedFetched = false;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { 'User-Agent': 'kestrel-devtools-model-sync/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    liveModels = Array.isArray(body?.data) ? body.data : [];
    feedFetched = true;
    console.log(`Fetched ${liveModels.length} live models from OpenRouter.`);
  } catch (err) {
    console.warn(`OpenRouter fetch skipped/failed (${err.message}); syncing from curated baseline.`);
  }

  const byOpenRouterId = new Map(liveModels.map((m) => [m.id, m]));
  const knownOrIds = new Set(
    catalog.baselineModels.map((m) => m.openrouterId).filter(Boolean)
  );
  const knownLabels = new Set(
    catalog.baselineModels.map((m) => m.label.toLowerCase().replace(/[^a-z0-9.]/g, ''))
  );

  let updatedPrices = 0;
  for (const m of catalog.baselineModels) {
    if (m.lockDirectPrice || !m.openrouterId) continue;
    const remote = byOpenRouterId.get(m.openrouterId);
    if (!remote) continue;
    const inM = roundPrice(Number(remote.pricing?.prompt || 0) * 1e6);
    const outM = roundPrice(Number(remote.pricing?.completion || 0) * 1e6);
    const ctx = Number(remote.context_length || m.contextWindow);
    if (inM > 0 && outM > 0 && (inM !== m.inputPer1M || outM !== m.outputPer1M || ctx !== m.contextWindow)) {
      console.log(`Price/ctx update for ${m.label}: $${m.inputPer1M}/$${m.outputPer1M} -> $${inM}/$${outM} (ctx ${ctx})`);
      m.inputPer1M = inM;
      m.outputPer1M = outM;
      m.contextWindow = ctx;
      updatedPrices += 1;
    }
  }

  const newlyDiscovered = [];
  let maxCreated = Number(catalog.cutoffCreatedUnix || 0);
  if (feedFetched) {
    const candidates = liveModels
      .filter((remote) => {
        const vendor = String(remote.id || '').split('/')[0].toLowerCase();
        if (!watched[vendor]) return false;
        if (excludeRe.test(remote.id)) return false;
        if (knownOrIds.has(remote.id)) return false;
        if (Number(remote.created || 0) <= Number(catalog.cutoffCreatedUnix || 0)) return false;
        const inM = Number(remote.pricing?.prompt || 0) * 1e6;
        const outM = Number(remote.pricing?.completion || 0) * 1e6;
        return Number.isFinite(inM) && Number.isFinite(outM) && inM > 0 && outM > 0;
      })
      .sort((a, b) => (b.created || 0) - (a.created || 0));

    for (const remote of candidates) {
      const vendor = remote.id.split('/')[0].toLowerCase();
      const meta = watched[vendor];
      const label = cleanLabel(remote.name, remote.id.split('/')[1]);
      const norm = label.toLowerCase().replace(/[^a-z0-9.]/g, '');
      if (knownLabels.has(norm)) continue;
      knownLabels.add(norm);
      knownOrIds.add(remote.id);
      if (Number(remote.created || 0) > maxCreated) {
        maxCreated = Number(remote.created);
      }
      const entry = {
        id: remote.id.replace(/[^a-z0-9._-]+/gi, '-').toLowerCase(),
        openrouterId: remote.id,
        region: meta.region,
        provider: meta.provider,
        label,
        inputPer1M: roundPrice(Number(remote.pricing.prompt) * 1e6),
        outputPer1M: roundPrice(Number(remote.pricing.completion) * 1e6),
        contextWindow: Number(remote.context_length || 200000),
      };
      newlyDiscovered.push(entry);
      console.log(`Discovered new model: [${entry.region}] ${entry.provider} / ${entry.label} ($${entry.inputPer1M}/$${entry.outputPer1M}, ctx=${entry.contextWindow})`);
    }
  }

  if (newlyDiscovered.length > 0) {
    const newCn = newlyDiscovered.filter((m) => m.region === 'cn');
    const newGl = newlyDiscovered.filter((m) => m.region === 'global');
    const oldCn = catalog.baselineModels.filter((m) => m.region === 'cn');
    const oldGl = catalog.baselineModels.filter((m) => m.region === 'global');
    catalog.baselineModels = [...newCn, ...oldCn, ...newGl, ...oldGl];
    catalog.cutoffCreatedUnix = maxCreated;
  }

  const bjtDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (newlyDiscovered.length > 0 || updatedPrices > 0) {
    catalog.lastSyncedDate = bjtDate;
  }

  const origHtml = fs.readFileSync(CALC_HTML_PATH, 'utf8').replace(/^\uFEFF/, '');
  const sIdx = origHtml.indexOf(START_MARKER);
  const eIdx = origHtml.indexOf(END_MARKER);
  if (sIdx === -1 || eIdx === -1 || eIdx <= sIdx) {
    throw new Error('AUTO_SYNC_MODELS markers not found in docs/calc.html');
  }

  const before = origHtml.slice(0, sIdx + START_MARKER.length);
  const after = origHtml.slice(eIdx);
  let nextHtml = before + '\n' + renderModelsArray(catalog.baselineModels) + '\n      ' + after;

  nextHtml = nextHtml.replace(
    new RegExp(`${DATE_START}[\\s\\S]*?${DATE_END}`, 'g'),
    `${DATE_START}${catalog.lastSyncedDate}${DATE_END}`
  );

  // The FX rate used to be maintained in two places: buildApiPricingJson() refreshes
  // api/model-prices.json, while calc.html kept its own hardcoded USD_TO_CNY. Nothing
  // tied them together, so they drifted (html said 6.7017 while the published API said
  // 6.713) and the calculator displayed a rate its own API contradicted. Patch the
  // HTML from the same value that is written to the API, and fail loudly if the
  // pattern is not found, so this cannot silently drift again.
  const liveFx = await fetchLiveUsdToCny();
  const apiPricesObj = buildApiPricingJson(liveFx);
  const fxRate = apiPricesObj.usdToCny;
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    throw new Error(`Refusing to sync a non-finite FX rate: ${fxRate}`);
  }

  const fxConstRe = /(var\s+USD_TO_CNY\s*=\s*)([0-9]+(?:\.[0-9]+)?)(\s*;)/;
  if (!fxConstRe.test(nextHtml)) {
    throw new Error('calc.html USD_TO_CNY declaration not found; cannot sync FX rate');
  }
  nextHtml = nextHtml.replace(fxConstRe, `$1${fxRate}$3`);

  const fxLabelRe = /(¥\s*RMB\s*\(≈)([0-9]+(?:\.[0-9]+)?)(\))/;
  if (!fxLabelRe.test(nextHtml)) {
    throw new Error('calc.html RMB toggle label not found; cannot sync displayed FX rate');
  }
  nextHtml = nextHtml.replace(fxLabelRe, `$1${fxRate.toFixed(2)}$3`);

  verifyCalcHtml(nextHtml);

  const nextCatalogStr = JSON.stringify(catalog, null, 2) + '\n';
  const apiPricesStr = JSON.stringify(apiPricesObj, null, 2) + '\n';
  if (!DRY_RUN) {
    fs.writeFileSync(CATALOG_PATH, nextCatalogStr, 'utf8');
    fs.writeFileSync(CALC_HTML_PATH, nextHtml, 'utf8');
    fs.mkdirSync(path.dirname(API_PRICES_PATH), { recursive: true });
    fs.writeFileSync(API_PRICES_PATH, apiPricesStr, 'utf8');
    fs.writeFileSync(RADAR_V2_PATH, apiPricesStr, 'utf8');
  }

  console.log(
    `SYNC_DONE: total=${catalog.baselineModels.length} (cn=${catalog.baselineModels.filter((m) => m.region === 'cn').length}, global=${catalog.baselineModels.filter((m) => m.region === 'global').length}) new=${newlyDiscovered.length} priceUpdates=${updatedPrices} date=${catalog.lastSyncedDate} dryRun=${DRY_RUN}`
  );
}

main().catch((err) => {
  console.error('SYNC_FAILED:', err);
  process.exit(1);
});
