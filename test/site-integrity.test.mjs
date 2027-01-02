import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SITE_ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(SITE_ROOT, 'docs');

const EXPECTED_CREEM_IDS = [
  'prod_4WGfr9iaXR585zlZrOtHfk', // Agent Usage Radar Pro ($14.90)
  'prod_T2ytVQvgiLAWMMxLKnTXU', // TokenGuard Pro ($19)
  'prod_6FAs5ee2liyqtEKnREORms', // ChatVault MD Pro ($6.90)
  'prod_2aSj4jUd8FreAwWjGWk1To', // Structure and Proof in Algorithms ($29)
  'prod_2qDXm2Nbzt1CsgjeHcWllO', // Code-Driven Financial Math ($14)
  'prod_3vWCMOLybKpPnA8tq0NhmN', // Whispers of Algorithms v2.0 ($19)
  'prod_35yiH6unmDrDY91mPxBdhO', // Semiconductor Full-Stack Atlas ($12)
  'prod_7VTp3BZRCs2bQMqByuQXUl', // Ink into Stars ML 108 ($15)
  'prod_1MMnWcqcvxKkNOWEXFdkyX', // Kestrel AI Ops n8n Bundle ($19)
];
const ALLOWED_CREEM_SET = new Set(EXPECTED_CREEM_IDS);

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function readUtf8NoBom(filePath) {
  const buf = fs.readFileSync(filePath);
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  assert.equal(hasBom, false, `UTF-8 BOM detected in ${path.relative(SITE_ROOT, filePath)}`);
  return buf.toString('utf8');
}

test('All HTML, JSON, XML, TXT, and MJS files are BOM-free UTF-8 and JSON files parse cleanly', () => {
  const files = walkFiles(SITE_ROOT, new Set(['.html', '.json', '.xml', '.txt', '.mjs', '.yml', '.md']));
  assert.ok(files.length >= 15, 'Expected site source files');
  for (const f of files) {
    const text = readUtf8NoBom(f);
    if (f.endsWith('.json')) {
      assert.doesNotThrow(() => JSON.parse(text), `Invalid JSON in ${path.relative(SITE_ROOT, f)}`);
    }
  }
});

test('Schema 2 model pricing JSONs and curated-models.json satisfy structural contracts', () => {
  const apiPrices = JSON.parse(readUtf8NoBom(path.join(DOCS_DIR, 'api', 'model-prices.json')));
  const radarV2 = JSON.parse(readUtf8NoBom(path.join(SITE_ROOT, 'scripts', 'radar-prices-v2.json')));
  const curated = JSON.parse(readUtf8NoBom(path.join(SITE_ROOT, 'scripts', 'curated-models.json')));

  for (const [name, obj] of [
    ['docs/api/model-prices.json', apiPrices],
    ['scripts/radar-prices-v2.json', radarV2],
  ]) {
    assert.equal(obj.schemaVersion, 2, `${name} must have schemaVersion === 2`);
    assert.ok(Number.isInteger(obj.revision) && obj.revision >= 1, `${name} must have integer revision`);
    assert.ok(Number.isFinite(obj.usdToCny) && obj.usdToCny > 3 && obj.usdToCny < 15, `${name} valid usdToCny`);
    assert.ok(obj.llmModels && typeof obj.llmModels === 'object', `${name} must include llmModels`);
  }
  assert.equal(apiPrices.usdToCny, radarV2.usdToCny, 'api/model-prices.json and radar-prices-v2.json FX must match');
  assert.equal(apiPrices.revision, radarV2.revision, 'api/model-prices.json and radar-prices-v2.json revision must match');
  assert.ok(Array.isArray(curated.baselineModels) && curated.baselineModels.length >= 29, 'curated-models.json baselineModels populated');
});

test('calc.html enforces connect-src none CSP, preserves sync markers, parses inline JS, and syncs live FX', () => {
  const calcHtml = readUtf8NoBom(path.join(DOCS_DIR, 'calc.html'));
  const apiPrices = JSON.parse(readUtf8NoBom(path.join(DOCS_DIR, 'api', 'model-prices.json')));

  assert.ok(calcHtml.includes("connect-src 'none'"), 'calc.html must keep connect-src none CSP');
  for (const marker of [
    '/* === AUTO_SYNC_MODELS_START === */',
    '/* === AUTO_SYNC_MODELS_END === */',
    '<!-- AUTO_SYNC_DATE_START -->',
    '<!-- AUTO_SYNC_DATE_END -->',
  ]) {
    assert.ok(calcHtml.includes(marker), `calc.html missing marker: ${marker}`);
  }

  const scripts = [...calcHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2, 'calc.html must contain inline script blocks');
  for (const s of scripts) {
    assert.doesNotThrow(() => new Function(s[1]), 'calc.html inline script must parse cleanly');
  }

  const fxMatch = calcHtml.match(/var\s+USD_TO_CNY\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*;/);
  assert.ok(fxMatch, 'calc.html must define var USD_TO_CNY');
  assert.equal(Number(fxMatch[1]), apiPrices.usdToCny, 'calc.html USD_TO_CNY must match api/model-prices.json usdToCny');
  assert.equal(calcHtml.includes('7.15'), false, 'calc.html must not contain stale hardcoded 7.15 FX rate');
  assert.ok(calcHtml.includes(`≈${apiPrices.usdToCny.toFixed(2)}`), 'calc.html RMB toggle should display live rounded FX rate');
  assert.ok(
    calcHtml.includes('"id":"gemini-3.8-flash","region":"global","provider":"Google","label":"Gemini 3.8 Flash","inputPer1M":1.5,"outputPer1M":7.5'),
    'calc.html must reflect Gemini 3.8 Flash post-2027-01-01 official $1.50/$7.50 pricing'
  );
  assert.equal(apiPrices.llmModels['gemini-3.8-flash']?.nextRates?.effectiveFrom, '2027-01-01');
  assert.equal(apiPrices.llmModels['gemini-3.8-flash']?.nextRates?.inputPer1M, 1.5);
  assert.equal(apiPrices.llmModels['gemini-3.8-flash']?.nextRates?.outputPer1M, 7.5);
});

// The release number is read from radar.html's <title>, which is the one place
// that cannot mean another product. Everything else is checked against it, so a
// release only has to update the pages — never this test.
const radarVersion = (() => {
  const title = readUtf8NoBom(path.join(DOCS_DIR, 'radar.html')).match(/<title>[^<]*Agent Usage Radar v(\d+\.\d+\.\d+)/);
  assert.ok(title, 'radar.html must name the Agent Usage Radar version in its title');
  return title[1];
})();

// References that unambiguously belong to Agent Usage Radar: the npm spec, the
// release tarball, and the product name followed by a version. Version strings
// for TokenGuard, ChatVault, or a loopback IP must not be dragged in.
const RADAR_VERSION_RE = /(?:agent-usage-radar[@-]|Agent Usage Radar\s+v|agent usage radar\s+v)(\d+\.\d+\.\d+)/gi;
const referencesVersion = (text) =>
  [...new Set([...text.matchAll(RADAR_VERSION_RE)].map((m) => m[1]))];

const VERSION_FILES = ['index.html', 'radar.html', 'en.html', 'zh.html', 'en/index.html', 'zh/index.html', 'llms.txt'];

test('Landing pages and llms.txt align on one Agent Usage Radar version, 38+ tools, 119/120 tests, and USD pricing', () => {
  for (const rel of VERSION_FILES) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    const versions = referencesVersion(text);
    assert.equal(versions.length > 0, true, `${rel} must reference an Agent Usage Radar version`);
    // One version per file, and it has to be the newest one any page names.
    // Listing old releases one assertion at a time is what let v1.2.5 survive
    // on the pages after v1.2.6 shipped: the next stale string is simply not
    // in the list yet. Comparing files to each other cannot go stale.
    for (const v of versions) assert.equal(v, radarVersion, `${rel} names ${v} but radar.html ships ${radarVersion}`);
    assert.ok(text.includes('$14.90'), `${rel} must reference $14.90`);
  }

  for (const rel of ['radar.html', 'rules.html', 'llms.txt']) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.ok(text.includes('registry.modelcontextprotocol.io'), `${rel} must link Official MCP Registry`);
  }

  for (const rel of ['index.html', 'radar.html', 'llms.txt']) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.ok(text.includes('38+'), `${rel} must advertise 38+ tools`);
    assert.equal(text.includes('28+'), false, `${rel} must not contain stale 28+`);
    assert.equal(text.includes('82/82'), false, `${rel} must not contain stale 82/82`);
  }

  // Same rule as the version: one claim, checked against itself, so raising the
  // suite size cannot leave the pages advertising the previous count.
  const claimed = new Set();
  for (const rel of ['radar.html', 'llms.txt']) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    for (const m of text.matchAll(/\b(\d{2,3})\/(\d{2,3})\b/g)) {
      const [passed, total] = [Number(m[1]), Number(m[2])];
      if (passed === total || passed === total - 1) claimed.add(`${passed}/${total}`);
    }
    assert.equal(text.includes('88/88'), false, `${rel} must not contain stale 88/88`);
  }
  assert.ok(claimed.size > 0, 'radar.html and llms.txt must advertise the test count');
  assert.equal(claimed.size, 1, `pages disagree on the test count: ${[...claimed].join(', ')}`);

  const indexHtml = readUtf8NoBom(path.join(DOCS_DIR, 'index.html'));
  assert.ok(indexHtml.includes('US$14.90'), 'index.html must include US$14.90');
  assert.ok(indexHtml.includes('$6.90'), 'index.html must include $6.90');
  assert.ok(indexHtml.includes('$19'), 'index.html must include $19');
  for (const id of EXPECTED_CREEM_IDS) {
    assert.ok(indexHtml.includes(id), `index.html missing Creem product ID ${id}`);
  }

  const radarHtml = readUtf8NoBom(path.join(DOCS_DIR, 'radar.html'));
  assert.ok(radarHtml.includes('id="curRMB"'), 'radar.html must preserve benchmark currency toggle id="curRMB"');
  assert.ok(radarHtml.includes('data-rmb="'), 'radar.html must preserve benchmark data-rmb attributes');
  assert.ok(radarHtml.includes('$0 <small>MIT Core</small>'), 'radar.html Community tier must show $0 MIT Core');
  assert.equal(radarHtml.includes('¥0'), false, 'radar.html must not show ¥0 pricing');
});

test('All Creem product links across HTML pages use known IDs and rel="nofollow noopener"', () => {
  const htmlFiles = walkFiles(DOCS_DIR, new Set(['.html']));
  for (const f of htmlFiles) {
    const relPath = path.relative(DOCS_DIR, f);
    const html = readUtf8NoBom(f);
    const anchorMatches = [...html.matchAll(/<a\b[^>]*href="https:\/\/www\.creem\.io\/product\/([^"]+)"[^>]*>/gi)];
    for (const m of anchorMatches) {
      const tag = m[0];
      const prodId = m[1];
      assert.ok(ALLOWED_CREEM_SET.has(prodId), `Unknown/invented Creem product ID ${prodId} in ${relPath}`);
      const relAttr = tag.match(/\brel="([^"]*)"/i);
      assert.ok(relAttr, `Missing rel attribute on Creem link in ${relPath}: ${tag}`);
      const relTokens = new Set(relAttr[1].toLowerCase().split(/\s+/));
      assert.ok(relTokens.has('nofollow') && relTokens.has('noopener'), `Creem link must have rel="nofollow noopener" in ${relPath}: ${tag}`);
    }
    assert.equal(html.includes('creem.io/login'), false, `${relPath} must use official customer portal https://www.creem.io/portal/login instead of broken /login`);
  }
  for (const rel of ['index.html', 'radar.html']) {
    const html = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.ok(html.includes('https://www.creem.io/portal/login'), `${rel} must link to Creem customer portal /portal/login`);
  }
});

// This is a product-specific contract, not a general RMB exemption.
const ML108_OFFERS = [
  { priceCurrency: 'CNY', price: '39', url: 'https://mbd.pub/o/bread/YZaZlpltZQ==', display: '¥39', channel: /RMB|Mianbaoduo|面包多/, otherChannel: /USD|美元|Creem/i },
  { priceCurrency: 'USD', price: '15', url: 'https://www.creem.io/product/prod_7VTp3BZRCs2bQMqByuQXUl', display: '$15', channel: /USD|Creem/, otherChannel: /RMB|CNY|人民币|面包多|Mianbaoduo/i },
];
const moneyIn = (html) => html.replace(/<[^>]*>/g, '').match(/[¥￥$]\s*\d+(?:\.\d+)?/g) || [];
const linksIn = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];

function assertMl108Ctas(html, context) {
  const pricedLinks = linksIn(html).filter((m) => moneyIn(m[2]).length);
  assert.equal(pricedLinks.length, 2, `${context}: exactly two priced purchase links required`);
  for (const offer of ML108_OFFERS) {
    const matches = pricedLinks.filter((m) => m[1] === offer.url);
    assert.equal(matches.length, 1, `${context}: missing or duplicate ${offer.priceCurrency} product link`);
    const link = matches[0];
    for (const lang of ['en', 'zh']) {
      const labels = [...link[2].matchAll(new RegExp(`<span class="${lang}">([\\s\\S]*?)<\\/span>`, 'g'))];
      assert.equal(labels.length, 1, `${context}: ${lang} purchase label required`);
      assert.deepEqual(moneyIn(labels[0][1]), [offer.display], `${context}: ${lang} price/currency must match its checkout`);
      assert.match(labels[0][1], offer.channel, `${context}: ${lang} payment channel must match its checkout`);
      assert.doesNotMatch(labels[0][1], offer.otherChannel, `${context}: ${lang} must not mix payment channels`);
    }
    assert.deepEqual(moneyIn(link[2]), [offer.display, offer.display], `${context}: no extra CTA prices`);
    const rel = link[0].match(/\brel="([^"]*)"/i)?.[1].split(/\s+/) || [];
    assert.ok(rel.includes('nofollow') && rel.includes('noopener'), `${context}: purchase link rel required`);
  }
}

function verifiedMl108PriceOffset(html) {
  // Anchor to the product heading, not the surrounding card (which also contains Chip Atlas).
  const sections = [...html.matchAll(/<h3>\s*<span class="en">Ink into Stars: ML 108 Lectures<\/span>[\s\S]*?<\/h3>[\s\S]*?<div class="cta-row">[\s\S]*?<\/div>/g)];
  assert.equal(sections.length, 1, 'index.html: exactly one ML 108 section required');
  const section = sections[0];
  const prices = [...section[0].matchAll(/<div class="price"[^>]*>([\s\S]*?)<\/div>/gi)];
  assert.equal(prices.length, 1, 'index.html: ML 108 must have exactly one price block');
  assert.match(prices[0][1], /^\$15 USD \/ ¥39 RMB(?:\s|<)/, 'index.html: ML 108 requires explicit USD/RMB labels');
  assert.deepEqual(moneyIn(prices[0][1]), ['$15', '¥39'], 'index.html: ML 108 prices must be exact');
  assertMl108Ctas(section[0], 'index.html ML 108');
  return section.index + prices[0].index;
}

test('Storefront pages allow only the verified ML 108 RMB offer and zero frozen domestic channels', () => {
  const checkedPages = ['index.html', 'radar.html', 'pr-shield.html', 'adguard.html', 'packages.html'];
  const frozenChannels = ['闲鱼', '小红书', '知乎', '电鸭', '微信号', '飞书'];

  for (const rel of checkedPages) {
    const html = readUtf8NoBom(path.join(DOCS_DIR, rel));
    for (const ch of frozenChannels) {
      assert.equal(html.includes(ch), false, `${rel} must not contain frozen domestic channel "${ch}"`);
    }
    assert.equal(/¥\s*(?:299|69|99)\b/.test(html), false, `${rel} must not contain RMB pricing tiers`);
    const allowedPriceOffset = rel === 'index.html' ? verifiedMl108PriceOffset(html) : -1;
    const priceBlocks = [...html.matchAll(/<div class="price"[^>]*>([\s\S]*?)<\/div>/gi)];
    for (const pb of priceBlocks) {
      if (pb.index === allowedPriceOffset) continue; // Only this exact, fully verified product block.
      assert.equal(/¥\s*\d+/.test(pb[1]), false, `${rel} .price block must not contain RMB pricing: ${pb[1]}`);
    }
  }

  const adguardHtml = readUtf8NoBom(path.join(DOCS_DIR, 'adguard.html'));
  assert.ok(adguardHtml.includes('$0'), 'adguard.html must frame tool as $0 MIT self-serve');
  assert.ok(adguardHtml.includes('MIT'), 'adguard.html must mention MIT license');
  assert.equal(/¥\s*0/.test(adguardHtml), false, 'adguard.html must not contain ¥0');
});

test('ML 108 landing page binds both currencies to the correct CTA, FAQ and structured offer', () => {
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'ml108.html'));
  const description = html.match(/<meta name="description" content="([^"]+)"/);
  assert.ok(description, 'ml108.html: search description required');
  assert.deepEqual(moneyIn(description[1]), ['¥39', '$15'], 'ml108.html: search description prices must match');
  assert.match(description[1], /RMB \(¥39 Mianbaoduo\) and USD \(\$15 Creem\)/, 'ml108.html: search description channels must match');
  const ctas = [...html.matchAll(/<div class="cta-row">([\s\S]*?)<\/div>/g)];
  assert.equal(ctas.length, 1, 'ml108.html: exactly one hero CTA row required');
  assertMl108Ctas(ctas[0][1], 'ml108.html hero');

  const faqs = [...html.matchAll(/<div class="faq-item">([\s\S]*?)<\/div>/g)];
  for (const [i, offer] of ML108_OFFERS.entries()) {
    assert.ok(faqs[i], `ml108.html: ${offer.priceCurrency} delivery FAQ required`);
    const faq = faqs[i][1];
    assert.deepEqual(moneyIn(faq), [offer.display, offer.display], `ml108.html: ${offer.priceCurrency} FAQ prices must match`);
    assert.doesNotMatch(faq, offer.otherChannel, `ml108.html: ${offer.priceCurrency} FAQ must not mix payment channels`);
    const paymentLinks = linksIn(faq).filter((m) => !m[1].startsWith('./'));
    assert.deepEqual(paymentLinks.map((m) => m[1]), [offer.url, offer.url], `ml108.html: ${offer.priceCurrency} FAQ checkout links must match`);
  }

  const metadata = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(metadata.length, 1, 'ml108.html: Book structured data required');
  const book = JSON.parse(metadata[0][1]);
  assert.equal(book['@type'], 'Book');
  assert.deepEqual(book.offers.map(({ priceCurrency, price, url }) => ({ priceCurrency, price, url })),
    ML108_OFFERS.map(({ priceCurrency, price, url }) => ({ priceCurrency, price, url })),
    'ml108.html: structured offer prices/currencies/URLs must match the visible checkout options');
});

test('No PII or live secret tokens or local username paths appear in site files', () => {
  const files = walkFiles(SITE_ROOT, new Set(['.html', '.json', '.xml', '.txt', '.mjs', '.yml', '.md']));
  const secretAndPathPatterns = [
    /\bcreem_live_[A-Za-z0-9_-]{10,}\b/,
    /\bapify_api_[A-Za-z0-9]{10,}\b/,
    /\bghp_[A-Za-z0-9]{20,}\b/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    /\bnpm_[A-Za-z0-9]{20,}\b/,
    /\bsk_live_[A-Za-z0-9]{16,}\b/,
    /[A-Za-z]:\\Users\\[^\s"'`<>]+/,
    /\/Users\/[^\s"'`<>]+/,
    /\/home\/[^\s"'`<>]+/,
  ];

  for (const f of files) {
    const rel = path.relative(SITE_ROOT, f);
    const text = readUtf8NoBom(f);
    for (const re of secretAndPathPatterns) {
      assert.equal(re.test(text), false, `Potential secret or local path matched ${re} in ${rel}`);
    }
  }
});

// The FX rate previously lived in two places with nothing tying them together:
// the daily sync refreshed api/model-prices.json while calc.html kept a hardcoded
// USD_TO_CNY, and the two drifted (6.7017 vs 6.713) without any test failing on
// the pipeline. This pins the writer, not just the current value.
test('The daily sync writes calc.html FX from the same value it publishes to the API', () => {
  const script = readUtf8NoBom(path.join(SITE_ROOT, 'scripts', 'sync-calc-models.mjs'));

  assert.ok(
    /var\\s\+USD_TO_CNY/.test(script),
    'sync-calc-models.mjs must patch the USD_TO_CNY declaration, or calc.html drifts again'
  );
  assert.ok(
    script.includes('fxRate'),
    'sync-calc-models.mjs must derive the HTML FX rate from the API object (fxRate)'
  );
  assert.ok(
    /RMB\\s\*\\\(≈/.test(script),
    'sync-calc-models.mjs must also refresh the displayed RMB toggle label'
  );

  // It must read the rate off the object it is about to write, never a second source.
  const apiObjUse = script.indexOf('buildApiPricingJson(liveFx)');
  const fxUse = script.indexOf('apiPricesObj.usdToCny');
  assert.ok(apiObjUse !== -1 && fxUse !== -1, 'expected apiPricesObj.usdToCny to be assigned');
  assert.ok(
    fxUse > apiObjUse,
    'fxRate must be read from apiPricesObj after it is built from the live rate'
  );
});

// The ML 108 book shipped with 53 inlined figures while every page promised 165,
// and 112 "图暂缺" placeholders sat in 43 lectures. Both were buyer-visible.
// These assertions read the *artifact*, not a build script's counter, so the ad
// copy and the file can never drift apart again.
test('ML 108 figures and equations quoted on the site match the shipped file', () => {
  const shipped = path.join(SITE_ROOT, '..', 'deliverables', 'ML108-offline-108-lectures-mbd.html');
  if (!fs.existsSync(shipped)) return; // source-only checkout: nothing to cross-check

  const book = readUtf8NoBom(shipped);
  const figures = (book.match(/data:image\/png;base64,/g) || []).length;
  const equations = (book.match(/<math[\s>]/g) || []).length;
  const lectures = (book.match(/<template data-lecture=/g) || []).length;

  assert.equal(figures, 165, 'shipped book must inline all 165 figures');
  assert.equal(lectures, 108, 'shipped book must contain 108 lectures');
  assert.equal(book.includes('图暂缺'), false, 'shipped book must not contain missing-figure placeholders');

  // Every page that quotes a figure count or equation count must quote these.
  for (const rel of ['index.html', 'ml108.html', 'llms.txt']) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.ok(text.includes(String(figures)), `${rel} must quote the real figure count (${figures})`);
    assert.ok(
      text.includes(equations.toLocaleString('en-US')),
      `${rel} must quote the real equation count (${equations.toLocaleString('en-US')})`
    );
    assert.equal(text.includes('53,156'), false, `${rel} must not quote the stale 53,156 count`);
  }
});

test('ML 108 sample page links resolve and carry real figures', () => {
  const sample = readUtf8NoBom(path.join(DOCS_DIR, 'ml108', 'index.html'));
  assert.ok(sample.includes('data:image/png;base64,'), 'sample must embed at least one real figure');
  assert.equal(sample.includes('图暂缺'), false, 'sample must not contain missing-figure placeholders');

  const sitemap = readUtf8NoBom(path.join(DOCS_DIR, 'sitemap.xml'));
  assert.ok(sitemap.includes('https://kestreldevtools.site/ml108/'), 'sitemap must list the sample page');

  const landing = readUtf8NoBom(path.join(DOCS_DIR, 'index.html'));
  assert.ok(landing.includes('href="./ml108/"'), 'index.html must link the sample page');
});

test('shipped book ships a real full-book search, not just a Ctrl+F claim', () => {
  const shipped = path.join(SITE_ROOT, '..', 'deliverables', 'ML108-offline-108-lectures-mbd.html');
  if (!fs.existsSync(shipped)) return;
  const book = readUtf8NoBom(shipped);

  // The lectures sit inside <template>, so the browser's own Ctrl+F cannot reach
  // them. Any page that advertises "Ctrl+F full-text search" is selling a feature
  // that does not work. The file must carry its own index instead.
  assert.ok(book.includes('id="searchdata"') === false, 'search must not ship a duplicated text index');
  assert.ok(book.includes('function buildIndex'), 'book must build a search index over all lectures');
  assert.ok(book.includes("querySelectorAll('math,svg,script,style')"),
            'search index must strip math before indexing, or digit queries flood results');
  assert.ok(book.includes('id="results"'), 'search must render a result list, not only in-place marks');
  assert.ok(book.includes('分布在'), 'search must report how many lectures matched');

  // The advertised shortcut has to match the shipped behaviour.
  for (const rel of ['index.html', 'ml108.html']) {
    const text = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.equal(
      /Ctrl\+F/.test(text), false,
      `${rel} must not advertise Ctrl+F: template-held lectures are invisible to the browser's find`
    );
  }
});

test('every storefront page carries the $0 cookieless analytics beacon without CSP conflicts, offline security tools stay zero-network, and privacy.html discloses both', () => {
  const ANALYTICS_HOST = 'kestrel-site-analytics.kestrel-devtools.workers.dev';
  const ZERO_NET_TOOLS = new Set(['calc.html', 'second-look/Second-Look.html']);
  const pages = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) pages.push(full);
    }
  };
  walk(DOCS_DIR);
  assert.ok(pages.length >= 20, `expected the full site, found ${pages.length} pages`);
  for (const full of pages) {
    const rel = path.relative(DOCS_DIR, full).replace(/\\/g, '/');
    const html = readUtf8NoBom(full);
    assert.equal(html.includes('plausible.io'), false, `${rel} must not load paid Plausible script`);

    if (ZERO_NET_TOOLS.has(rel)) {
      assert.ok(html.includes("connect-src 'none'"), `${rel} must preserve strict connect-src 'none'`);
      assert.equal(html.includes(ANALYTICS_HOST), false, `${rel} offline zero-network tool must not carry an external analytics beacon`);
      continue;
    }

    assert.ok(html.includes(`${ANALYTICS_HOST}/b.js`), `${rel} is not measured by the $0 self-hosted beacon`);
    // If a page sets a meta CSP, verify it does not silently block the beacon it includes.
    const cspMatch = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
    if (cspMatch) {
      const csp = cspMatch[1];
      assert.ok(csp.includes(ANALYTICS_HOST), `${rel} CSP must allow ${ANALYTICS_HOST} so the beacon is not silently blocked`);
      assert.equal(csp.includes("connect-src 'none'"), false, `${rel} CSP must not use connect-src 'none' on a measured page`);
    }
  }

  const policy = readUtf8NoBom(path.join(DOCS_DIR, 'privacy.html'));
  assert.match(policy, /kestrel-site-analytics\.kestrel-devtools\.workers\.dev/, 'privacy policy must name our self-hosted analytics endpoint');
  assert.match(policy, /no cookies|不写入 Cookie/, 'policy must state that no cookies are set');
  assert.match(policy, /no IP addresses|不保存 IP/, 'policy must state that no IP addresses are stored');
  assert.match(policy, /calc\.html/, 'policy must disclose offline zero-network exception for calc.html');
  assert.match(policy, /zero behavioral analytics|不包含任何行为埋点/,
    'the zero-telemetry promise for the CLI and extensions must remain');
});

test('the guestbook renders from the live GitHub API, not a mock or fixture', () => {
  const rel = 'docs/board.html';
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'board.html'));

  // It must point at the real REST endpoint for this repo, with the guestbook label.
  // The page composes the URL from OWNER/REPO constants, so assert the parts and
  // resolve them the same way the page does instead of demanding one literal string.
  assert.match(html, /api\.github\.com\/repos\//, `${rel} must read issues from the GitHub REST API`);
  const ownerM = html.match(/var\s+OWNER\s*=\s*'([^']+)'/);
  const repoM = html.match(/var\s+REPO\s*=\s*'([^']+)'/);
  assert.ok(ownerM, `${rel} must define OWNER`);
  assert.ok(repoM, `${rel} must define REPO`);
  assert.equal(ownerM[1], 'augustfu-droid', `${rel} OWNER must be this repo's owner`);
  assert.equal(repoM[1], 'kestrel-devtools-site', `${rel} REPO must be this site's repo`);
  assert.match(html, /LABEL\s*=\s*'guestbook'/, `${rel} must filter on the guestbook label`);
  assert.match(html, /fetch\(/, `${rel} must actually fetch at runtime`);

  // The classic way this page silently rots is a hardcoded array quietly
  // replacing the fetch. A local fixture would show up as an inline JS array of
  // message-shaped objects with no network call behind it.
  assert.equal(
    /const\s+(?:MESSAGES|MOCK|FAKE|SAMPLE_MESSAGES|FIXTURE)\s*=/i.test(html),
    false,
    `${rel} must not ship a hardcoded message array`
  );

  // No third-party comment vendor, and no secret can live in a static page.
  assert.equal(
    /giscus\.app|utteranc\.es|disqus\.com|commento\.io/i.test(html),
    false,
    `${rel} must not outsource comments to a third-party widget`
  );
  assert.equal(
    /(?:creem_live_|apify_api_|ghp_|github_pat_|npm_[A-Za-z0-9]{20,}|sk_live_)/.test(html),
    false,
    `${rel} must not contain any live secret`
  );

  // Every rendered field has to pass through the escaper before innerHTML.
  // Checking each occurrence's immediate prefix is exact; a regex over the whole
  // statement gives false positives whenever one call nests inside another.
  assert.match(html, /function esc\(/, `${rel} must define an HTML escaper`);
  const contentHits = [...html.matchAll(/\bit\.(?:body|title)\b/g)];
  assert.ok(contentHits.length > 0, `${rel} must render message body/title`);
  for (const hit of contentHits) {
    const prefix = html.slice(Math.max(0, hit.index - 4), hit.index);
    const suffix = html.slice(hit.index, hit.index + 24);
    // A truthiness test (`it.body ? ... : ''`) is not content output; the branches
    // it guards are checked as their own occurrences.
    const isGuard = /^\s*\?\s*$/.test(html.slice(hit.index + ('it.body'.length), hit.index + 26))
      || /^\s*\?/.test(html.slice(hit.index + 7, hit.index + 12));
    if (isGuard) continue;
    assert.equal(
      prefix,
      'fmt(',
      `${rel} must route every it.body / it.title through fmt(), found raw use at offset ${hit.index} (${JSON.stringify(suffix)})`
    );
  }

  // A visitor who posts and comes back must see their own message. GitHub serves
  // the issue list with a short cache lifetime, so an unqualified fetch can show
  // a board that silently omits the newest post.
  assert.match(html, /cache:\s*'no-store'/, `${rel} must bypass the HTTP cache when reading the board`);
  assert.match(html, /pageshow/, `${rel} must reload after a bfcache back-navigation`);
  assert.match(html, /visibilitychange/, `${rel} must refresh when the tab regains focus`);

  // GitHub's list endpoint reports a `comments` count that lags behind reality
  // (verified: a real reply came back as comments=0). Gating the reply slot on
  // that number hides the very answers the page promises, so the slot must be
  // mounted unconditionally and removed when the fetch finds nothing.
  assert.equal(
    /comments\s*>\s*0\s*\?/.test(html),
    false,
    `${rel} must not gate the reply slot on the lagging comments count`
  );
  assert.match(html, /data-comments/, `${rel} must mount a reply slot per message`);
  assert.match(html, /removeChild\(slot\)/, `${rel} must drop the slot when a message has no reply`);

  // A static page shares the 60 req/h anonymous rate limit, so reply fetching
  // has to be budgeted rather than one request per message forever.
  const budgetM = html.match(/var\s+budget\s*=\s*(\d+)/);
  assert.ok(budgetM, `${rel} must set a reply request budget`);
  const budgetN = Number(budgetM[1]);
  assert.ok(
    budgetN >= 1 && budgetN <= 10,
    `${rel} reply budget must stay between 1 and 10, got ${budgetN}`
  );

  // A dead board is worse than no board: the failure path must be visible.
  assert.match(html, /\.catch\(/, `${rel} must handle a failed fetch`);
  assert.match(html, /Could not load messages|暂时读不到留言/, `${rel} must surface load failures to the visitor`);
});

test('the guestbook is reachable from the home page and every product page', () => {
  const home = readUtf8NoBom(path.join(DOCS_DIR, 'index.html'));
  assert.match(home, /href="\.\/board\.html"/, 'index.html must link to the guestbook');

  // The pages where someone is actually deciding whether to buy are the ones
  // that need a way to ask a question. A board linked only from the home page
  // is a board nobody finds at the moment they have something to say.
  for (const page of ['radar.html', 'ml108.html']) {
    const html = readUtf8NoBom(path.join(DOCS_DIR, page));
    assert.match(html, /href="\.\/board\.html"/, `${page} must link to the guestbook`);
  }

  const sitemapPath = path.join(DOCS_DIR, 'sitemap.xml');
  if (fs.existsSync(sitemapPath)) {
    const sitemap = readUtf8NoBom(sitemapPath);
    assert.match(sitemap, /board\.html/, 'sitemap.xml must list the guestbook once it exists');
  }
});

test('radar.html sells the one capability competitors cannot copy: the agent checks its own budget', () => {
  const rel = 'docs/radar.html';
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'radar.html'));

  // `check_daily_token_budget` is a real tool in src/mcp/server.mjs. It is the
  // only thing here a competitor cannot trivially match: a ledger reads history,
  // an MCP tool lets the agent act on a budget BEFORE spending. It was buried as
  // a half-line in the feature list, which is why nobody knew it existed.
  assert.match(html, /check_daily_token_budget/, `${rel} must name the real MCP tool`);
  assert.match(
    html,
    /before the overspend|在超支之前/,
    `${rel} must frame the benefit as prevention, not reporting`
  );
  assert.match(
    html,
    /remaining daily budget|还剩多少预算/,
    `${rel} must state what the agent can actually ask for`
  );

  // The hero must not promise a forecast the code does not implement: there is
  // no forecast/budget CLI command yet (only the MCP tool), so the page must not
  // claim a `budget` subcommand exists.
  assert.equal(
    /agent-radar budget\b/.test(html),
    false,
    `${rel} must not advertise a budget subcommand that does not exist`
  );
});

test('radar.html pairs the buy button with the refund it can actually honour', () => {
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'radar.html'));

  // The storefront sells to first-time buyers who have never seen the tool run.
  // With no reviews and no stars, the refund is the only thing that makes a
  // $14.90 payment reversible, so it has to sit next to the button rather than
  // on a policy page nobody opens.
  assert.match(html, /14\s*天内不满意可全额退款|Full refund within 14 days/,
    'the buy area must state the 14-day refund next to the button');

  // A promise is only worth what the policy page backs it with. If refund.html
  // ever loses the clause, this test should fail before a buyer discovers it.
  const refund = readUtf8NoBom(path.join(DOCS_DIR, 'refund.html'));
  assert.match(refund, /14 calendar days|14 个自然日/,
    'refund.html must keep the 14-day window the radar page promises');
  assert.match(refund, /no-questions-asked|无需说明理由|无理由|无门槛退款/i,
    'refund.html must keep the no-questions-asked wording');

  // The claim has to stay runnable: the reader is told to check fit for free
  // before paying, and that command must be the real one.
  assert.match(html, /npx agent-usage-radar scan/, 'the pre-purchase check must be a real command');
});

test('every page that sells Pro also says the purchase is reversible', () => {
  // A price with no way out is the hardest thing to ask of a stranger. Each
  // entry point that links Creem has to carry the refund next to it, including
  // the English landing page, which reaches checkout without going via radar.
  for (const [page, pattern] of [
    ['radar.html', /14\s*天内不满意可全额退款|Full refund within 14 days/],
    ['en.html', /full refund within 14 days/i],
  ]) {
    const html = readUtf8NoBom(path.join(DOCS_DIR, page));
    assert.match(html, /creem\.io\/product/, `${page} sells Pro`);
    assert.match(html, pattern, `${page} must state the refund beside the price`);
    assert.match(html, /refund\.html/, `${page} must link the policy it promises`);
  }
});

test('the free tier advertised on radar.html is the free tier the CLI implements', () => {
  // The page used to sell Community as `scan` + `sync-prices` only, while the
  // product is now tiered: a last-7-days JSON export and a permanently free
  // MCP budget check. Marketing that understates the free tier loses the user
  // before the trial starts — and marketing that overstates it produces refund
  // requests. So the command names and the window are both pinned here.
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'radar.html'));

  const community = html.slice(html.indexOf('Community CLI'), html.indexOf('Pro Perpetual'));
  assert.ok(community.length > 0, 'the Community column must exist');
  for (const cmd of ['agent-radar scan', 'agent-radar json', 'agent-radar mcp', 'agent-radar sync-prices']) {
    assert.ok(community.includes(cmd), `Community must advertise ${cmd}, it is free`);
  }
  // The window length is a product constant shared with the CLI's
  // FREE_EXPORT_DAYS. If the page says 7 days and the code says something else,
  // one of them is lying to a buyer.
  assert.match(community, /7\s*天|last[- ]7|last 7 days/i, 'Community must state the export window');

  // The paywalled MCP tools must be sold on the Pro side, not given away.
  const pro = html.slice(html.indexOf('Pro Perpetual'), html.indexOf('</section>', html.indexOf('Pro Perpetual')));
  assert.ok(pro.includes('get_model_cost_breakdown'), 'Pro must name the cost-breakdown tool it sells');
  assert.equal(/get_model_cost_breakdown/.test(community), false,
    'the Pro-only MCP tools must not appear in the Community column');
});

test('every indexable page declares a canonical URL and a usable description', () => {
  // Found by audit, not by a failing build: 14 of 26 pages had no canonical and
  // 7 had no meta description. Neither breaks the page for a reader, which is
  // exactly why they went unnoticed -- but a search engine that cannot tell
  // which URL is canonical, or has nothing to show under the title, is a page
  // that does not get clicked. Two pages are exempt: the offline zero-network
  // tools, which are meant to be opened from disk and have no site URL.
  const EXEMPT = new Set(['calc.html', 'second-look/Second-Look.html']);

  const pages = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) pages.push(full);
    }
  };
  walk(DOCS_DIR);

  const missingCanonical = [];
  const missingDescription = [];
  const shortDescription = [];

  for (const full of pages) {
    const rel = path.relative(DOCS_DIR, full).replace(/\\/g, '/');
    if (EXEMPT.has(rel)) continue;
    const html = readUtf8NoBom(full);

    if (!/rel="canonical"\s+href="https:\/\/kestreldevtools\.site\//.test(html)) {
      missingCanonical.push(rel);
    }

    const m = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
    // A description under ~70 characters is too thin to survive a search
    // snippet, so it counts as missing rather than as present.
    if (!m || m[1].trim().length < 70) {
      (m ? shortDescription : missingDescription).push(rel);
    }
  }

  assert.deepEqual(missingCanonical, [], 'every page needs a canonical URL');
  assert.deepEqual(missingDescription, [], 'every page needs a meta description');
  assert.deepEqual(shortDescription, [], 'a description under 70 chars is not usable in search');
});

test('homepage wires live Firefox AMO ChatVault MD and PR Shield App links without leaking pre-buy notes', () => {
  const html = readUtf8NoBom(path.join(DOCS_DIR, 'index.html'));
  assert.ok(
    html.includes('https://addons.mozilla.org/en-US/firefox/addon/chatvault-md/'),
    'index.html must link to live Firefox AMO ChatVault MD add-on page'
  );
  assert.ok(
    html.includes('https://github.com/apps/kestrel-pr-shield/installations/new'),
    'index.html must link to live Kestrel PR Shield GitHub App install URL'
  );
  const enNoteMatches = html.match(/Please install the <a href="https:\/\/addons\.mozilla\.org\/en-US\/firefox\/addon\/chatvault-md\//g) || [];
  const zhNoteMatches = html.match(/请先安装 <a href="https:\/\/addons\.mozilla\.org\/en-US\/firefox\/addon\/chatvault-md\//g) || [];
  const copyMdMatches = html.match(/Copy Markdown/g) || [];
  assert.equal(enNoteMatches.length, 1, 'EN ChatVault pre-buy note must appear exactly once on index.html');
  assert.equal(zhNoteMatches.length, 1, 'ZH ChatVault pre-buy note must appear exactly once on index.html');
  assert.equal(copyMdMatches.length, 2, 'Copy Markdown should appear only once in EN and once in ZH on the ChatVault card');
  assert.ok(html.includes('Works on Firefox and Chrome'), 'ChatVault card must clarify Firefox and Chrome license compatibility');
  assert.ok(html.includes('click Deactivate while online'), 'ChatVault card must instruct online Deactivate before uninstall/migration');
  assert.equal(html.includes('reinstalling on the same browser does not consume another seat'), false, 'ChatVault card must not claim browser extension reinstall auto-reuses random UUID seat without Deactivate');
  assert.equal(html.includes('同设备重装不重复占额'), false, 'ChatVault ZH card must not claim reinstall auto-reuses random UUID seat without Deactivate');
});

test('packages.html enforces 100% Creem Live MoR isolation, strict CSP & analytics beacon, 4 fixed-scope B2B SKUs, Zero-PII intake, and internal nav/sitemap wiring', () => {
  const pkgPath = path.join(DOCS_DIR, 'packages.html');
  assert.equal(fs.existsSync(pkgPath), true, 'docs/packages.html must exist');
  const html = readUtf8NoBom(pkgPath);

  // Hard Creem Live MoR firewall: 0 creem.io URLs, scripts, or substrings anywhere on packages.html.
  assert.equal(/creem\.io/i.test(html), false, 'packages.html must contain ZERO creem.io occurrences (Creem Live MoR isolation)');
  assert.equal(/creem/i.test(html), false, 'packages.html must not mention Creem checkout on custom/fixed-scope B2B page');

  // Strict CSP + cookieless Cloudflare D1 beacon + clean inline JS syntax.
  const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, 'packages.html must declare a strict Content-Security-Policy meta tag');
  assert.ok(
    cspMatch[1].includes('https://kestrel-site-analytics.kestrel-devtools.workers.dev'),
    'packages.html CSP must allow self-hosted cookieless analytics worker'
  );
  assert.ok(
    html.includes('https://kestrel-site-analytics.kestrel-devtools.workers.dev/b.js'),
    'packages.html must include the $0 cookieless D1 analytics beacon'
  );

  const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(inlineScripts.length >= 2, 'packages.html must include inline language & [KESTREL-PKG] brief builder scripts');
  for (const s of inlineScripts) {
    assert.doesNotThrow(() => new Function(s[1]), 'packages.html inline script must parse cleanly');
  }

  // Zero-PII contact invariant: uses existing GitHub Issues / Guestbook intake, 0 personal Gmail / mailto leaks.
  assert.equal(/mailto:/i.test(html), false, 'packages.html must not invent or expose personal mailto addresses');
  assert.equal(/gmail\.com/i.test(html), false, 'packages.html must not expose personal Gmail addresses');
  assert.ok(
    html.includes('https://github.com/augustfu-droid/kestrel-devtools-site/issues/new'),
    'packages.html must wire Zero-PII pre-filled GitHub scope intake matching site conventions'
  );

  // Showcase all 4 fixed-scope tool-backed B2B packages, pricing tiers, escrow isolation notice, and [KESTREL-PKG] brief template.
  for (const requiredToken of [
    '[KESTREL-PKG]',
    'Strict 1-Revision Cap',
    '0 Open-Ended Hourly Billing',
    'Upwork Project Catalog',
    'Contra',
    'Fiverr',
    './#software',
    '$195',
    'rules-lint v1.1.0',
    'mcp-bloat v1.1.0',
    'Kestrel PR Shield',
    'SARIF 2.1.0',
    '.mcp-lock.json',
    '$395',
    '$595',
    'Streamable-HTTP',
    'registry.modelcontextprotocol.io',
    '$295',
    '$950',
    'OR-Tools',
    'Pyomo',
    'checker.py',
    '$495',
    '$750',
    'Twilio ConversationRelay',
    'Telnyx',
    'Gemini Live',
    'OpenAI Realtime',
  ]) {
    assert.ok(html.includes(requiredToken), `packages.html missing required B2B package specification token: ${requiredToken}`);
  }

  // Sitemap & subtle internal navigation links across index.html, calc.html, rules.html, and pr-shield.html.
  const sitemap = readUtf8NoBom(path.join(DOCS_DIR, 'sitemap.xml'));
  assert.ok(
    sitemap.includes('<loc>https://kestreldevtools.site/packages.html</loc>'),
    'docs/sitemap.xml must list https://kestreldevtools.site/packages.html'
  );

  for (const rel of ['index.html', 'calc.html', 'rules.html', 'pr-shield.html']) {
    const pageHtml = readUtf8NoBom(path.join(DOCS_DIR, rel));
    assert.ok(
      pageHtml.includes('href="./packages.html"'),
      `${rel} must include internal navigation/footer link to ./packages.html`
    );
    assert.ok(
      pageHtml.includes('企业定版方案'),
      `${rel} must include bilingual ZH label 企业定版方案 for ./packages.html`
    );
  }
});

test('packages.html and board.html omit privileged ?labels= on GitHub issue compose links, lock read-only brief preview, and resolve fallback anchors', () => {
  const pkgHtml = readUtf8NoBom(path.join(DOCS_DIR, 'packages.html'));
  const boardHtml = readUtf8NoBom(path.join(DOCS_DIR, 'board.html'));
  const indexHtml = readUtf8NoBom(path.join(DOCS_DIR, 'index.html'));

  // Non-collaborators cannot set labels via /issues/new?labels=..., which risks GitHub 404 or broken query handling.
  assert.equal(/issues\/new\?labels=/i.test(pkgHtml), false, 'packages.html must not pass ?labels= on /issues/new');
  assert.ok(
    pkgHtml.includes("https://github.com/augustfu-droid/kestrel-devtools-site/issues/new?title="),
    'packages.html must prefill only title and body on /issues/new'
  );
  assert.match(
    pkgHtml,
    /<textarea\s+id="briefOutput"[^>]*\baria-describedby="briefHelp"[^>]*\breadonly\b/i,
    'packages.html briefOutput must be readonly and linked to #briefHelp so copy and GitHub prefill never desync'
  );
  assert.ok(pkgHtml.includes('id="briefHelp"'), 'packages.html must define #briefHelp');
  assert.ok(
    pkgHtml.includes("if (pkgSelect.value.split(' ')[0] !== codePrefix)"),
    'packages.html card button must preserve an already-selected higher tier of the same package'
  );
  assert.equal(
    pkgHtml.includes('Zero-PII Check   : Confirmed'),
    false,
    'packages.html must ask the buyer to review private details rather than pre-asserting Zero-PII check'
  );

  // Guestbook compose links must also omit ?labels= while preserving LABEL = 'guestbook' on API reads.
  assert.equal(/issues\/new[\s\S]{0,160}\?labels=/i.test(boardHtml), false, 'board.html compose links must not pass ?labels=');
  assert.match(boardHtml, /\?title='\s*\+\s*encodeURIComponent/, 'board.html compose links must prefill ?title= directly');
  assert.equal(/href="\.\/#contact"/i.test(boardHtml), false, 'board.html must not link to non-existent ./#contact');
  assert.ok(boardHtml.includes('href="./#support"'), 'board.html must route software/book support to ./#support');
  assert.ok(boardHtml.includes('href="./packages.html#scope-brief"'), 'board.html must route project briefs to ./packages.html#scope-brief');
  assert.ok(/\bid="support"/.test(indexHtml), 'index.html must expose #support target referenced by board.html');
  assert.ok(/\bid="scope-brief"/.test(pkgHtml), 'packages.html must expose #scope-brief target referenced by board.html');
});

