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

function buildApiPricingJson(catalog) {
  const models = {};
  for (const m of catalog.baselineModels) {
    const cacheReadPer1M = roundPrice(m.inputPer1M * 0.1);
    const cacheWritePer1M = roundPrice(m.provider === 'Anthropic' ? m.inputPer1M * 1.25 : m.inputPer1M);
    models[m.id] = {
      id: m.id,
      openrouterId: m.openrouterId || null,
      region: m.region,
      provider: m.provider,
      label: m.label,
      inputPer1M: m.inputPer1M,
      cacheReadPer1M,
      cacheWritePer1M,
      outputPer1M: m.outputPer1M,
      contextWindow: m.contextWindow,
    };
  }

  // Historical / agent-internal / gateway model baselines & aliases
  const extraModels = {
    'gemini-4-argon': { region: 'global', provider: 'Google', label: 'Gemini 4 Argon', inputPer1M: 2.0, cacheReadPer1M: 0.2, cacheWritePer1M: 2.0, outputPer1M: 10.0, contextWindow: 1048576 },
    'gemini-3.6-flash': { region: 'global', provider: 'Google', label: 'Gemini 3.6 Flash', inputPer1M: 0.5, cacheReadPer1M: 0.05, cacheWritePer1M: 0.5, outputPer1M: 2.5, contextWindow: 1048576 },
    'gemini-3.1-pro-preview': { region: 'global', provider: 'Google', label: 'Gemini 3.1 Pro Preview', inputPer1M: 1.25, cacheReadPer1M: 0.125, cacheWritePer1M: 1.25, outputPer1M: 5.0, contextWindow: 1048576 },
    'gemini-3.1-flash-lite-preview': { region: 'global', provider: 'Google', label: 'Gemini 3.1 Flash Lite', inputPer1M: 0.1, cacheReadPer1M: 0.01, cacheWritePer1M: 0.1, outputPer1M: 0.4, contextWindow: 1048576 },
    'gemini-3-flash-preview': { region: 'global', provider: 'Google', label: 'Gemini 3 Flash Preview', inputPer1M: 0.3, cacheReadPer1M: 0.03, cacheWritePer1M: 0.3, outputPer1M: 1.2, contextWindow: 1048576 },
    'gpt-6-astra': { region: 'global', provider: 'OpenAI', label: 'GPT-6 Astra', inputPer1M: 8.0, cacheReadPer1M: 0.8, cacheWritePer1M: 8.0, outputPer1M: 40.0, contextWindow: 1050000 },
    'gpt-5.4': { region: 'global', provider: 'OpenAI', label: 'GPT-5.4', inputPer1M: 2.5, cacheReadPer1M: 0.25, cacheWritePer1M: 2.5, outputPer1M: 10.0, contextWindow: 400000 },
    'codex-auto-review': { region: 'global', provider: 'OpenAI', label: 'Codex Auto Review', inputPer1M: 1.5, cacheReadPer1M: 0.15, cacheWritePer1M: 1.5, outputPer1M: 6.0, contextWindow: 400000 },
    'deepseek-chat': { region: 'cn', provider: 'DeepSeek', label: 'DeepSeek Chat', inputPer1M: 0.28, cacheReadPer1M: 0.028, cacheWritePer1M: 0.28, outputPer1M: 1.1, contextWindow: 128000 },
    'deepseek-reasoner': { region: 'cn', provider: 'DeepSeek', label: 'DeepSeek Reasoner', inputPer1M: 0.55, cacheReadPer1M: 0.055, cacheWritePer1M: 0.55, outputPer1M: 2.19, contextWindow: 128000 },
    'deepseek-v4-flash': { region: 'cn', provider: 'DeepSeek', label: 'DeepSeek V4 Flash', inputPer1M: 0.3, cacheReadPer1M: 0.03, cacheWritePer1M: 0.3, outputPer1M: 1.2, contextWindow: 1048576 },
    'qwen3.7-max': { region: 'cn', provider: '阿里 Qwen', label: 'Qwen3.7-Max', inputPer1M: 1.6, cacheReadPer1M: 0.16, cacheWritePer1M: 1.6, outputPer1M: 4.8, contextWindow: 1000000 },
    'qwen3.7-plus': { region: 'cn', provider: '阿里 Qwen', label: 'Qwen3.7-Plus', inputPer1M: 0.4, cacheReadPer1M: 0.04, cacheWritePer1M: 0.4, outputPer1M: 1.2, contextWindow: 1000000 },
    'qwen3.6-plus': { region: 'cn', provider: '阿里 Qwen', label: 'Qwen3.6-Plus', inputPer1M: 0.35, cacheReadPer1M: 0.035, cacheWritePer1M: 0.35, outputPer1M: 1.05, contextWindow: 1000000 },
    'glm-5.2': { region: 'cn', provider: '智谱 GLM', label: 'GLM-5.2', inputPer1M: 1.0, cacheReadPer1M: 0.1, cacheWritePer1M: 1.0, outputPer1M: 3.2, contextWindow: 200000 },
    'glm-5.1': { region: 'cn', provider: '智谱 GLM', label: 'GLM-5.1', inputPer1M: 0.8, cacheReadPer1M: 0.08, cacheWritePer1M: 0.8, outputPer1M: 2.5, contextWindow: 200000 },
    'glm-latest': { region: 'cn', provider: '智谱 GLM', label: 'GLM Latest', inputPer1M: 0.56, cacheReadPer1M: 0.056, cacheWritePer1M: 0.56, outputPer1M: 1.76, contextWindow: 1000000 },
    'minimax-h3': { region: 'cn', provider: 'MiniMax', label: 'MiniMax-H3 / Hailuo', inputPer1M: 0.4, cacheReadPer1M: 0.04, cacheWritePer1M: 0.4, outputPer1M: 1.6, contextWindow: 512000 },
    'ark-code-latest': { region: 'cn', provider: '字节豆包 / 火山方舟', label: 'Volcengine Ark Coding Plan', inputPer1M: 0.5, cacheReadPer1M: 0.05, cacheWritePer1M: 0.5, outputPer1M: 2.0, contextWindow: 256000 },
    'doubao-seed-2.1-pro': { region: 'cn', provider: '字节豆包 / 火山方舟', label: 'Doubao Seed 2.1 Pro', inputPer1M: 0.88, cacheReadPer1M: 0.088, cacheWritePer1M: 0.88, outputPer1M: 4.41, contextWindow: 256000 },
  };
  for (const [k, v] of Object.entries(extraModels)) {
    if (!models[k]) models[k] = { id: k, ...v };
  }

  return {
    schemaVersion: 1,
    updatedAt: catalog.lastSyncedDate,
    source: 'https://kestreldevtools.site/api/model-prices.json',
    usdToCny: 7.15,
    llmModels: models,
    aigcCredits: {
      dreamina_jimeng: {
        label: '即梦 Dreamina / Jimeng Credits',
        creditUnitCny: 0.04,
        creditUnitUsd: 0.0056,
        subtypes: {
          seedance_25_1080p: 640,
          seedance_25_720p: 270,
          seedance_20_pro_1080p: 165,
          image_basic_v50_pro_2k: 8,
        },
      },
      minimax_hailuo: {
        label: 'MiniMax H3 / 海螺多模态算力',
        creditUnitCny: 0.08,
        creditUnitUsd: 0.0112,
      },
      workbuddy_credits: {
        label: 'WorkBuddy / CodeBuddy Credits',
        creditUnitCny: 0.1,
        creditUnitUsd: 0.014,
      },
    },
  };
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

  verifyCalcHtml(nextHtml);

  const nextCatalogStr = JSON.stringify(catalog, null, 2) + '\n';
  const apiPricesStr = JSON.stringify(buildApiPricingJson(catalog), null, 2) + '\n';
  if (!DRY_RUN) {
    fs.writeFileSync(CATALOG_PATH, nextCatalogStr, 'utf8');
    fs.writeFileSync(CALC_HTML_PATH, nextHtml, 'utf8');
    fs.mkdirSync(path.dirname(API_PRICES_PATH), { recursive: true });
    fs.writeFileSync(API_PRICES_PATH, apiPricesStr, 'utf8');
  }

  console.log(
    `SYNC_DONE: total=${catalog.baselineModels.length} (cn=${catalog.baselineModels.filter((m) => m.region === 'cn').length}, global=${catalog.baselineModels.filter((m) => m.region === 'global').length}) new=${newlyDiscovered.length} priceUpdates=${updatedPrices} date=${catalog.lastSyncedDate} dryRun=${DRY_RUN}`
  );
}

main().catch((err) => {
  console.error('SYNC_FAILED:', err);
  process.exit(1);
});
