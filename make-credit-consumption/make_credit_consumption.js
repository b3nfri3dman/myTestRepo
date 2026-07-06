#!/usr/bin/env node
/**
 * make_credit_consumption.js
 *
 * Logs into Make.com through the web UI (no API token needed), opens the
 * "appwork" organization's Credit consumption page, sets the period to the
 * last 30 days, captures the data the UI loads, and writes an analysis.
 *
 * Usage:
 *   MAKE_EMAIL='you@example.com' MAKE_PASSWORD='...' node make_credit_consumption.js
 *
 * Optional env vars:
 *   MAKE_ORG      organization name to open (default: "appwork")
 *   MAKE_ZONE     zone host if known, e.g. "eu1.make.com" (default: discovered after login)
 *   OUT_DIR       output directory (default: ./out)
 *   HEADLESS      "false" to watch the browser (default: true)
 *
 * Outputs (in OUT_DIR):
 *   captured_responses.json  raw JSON payloads the UI fetched for the consumption page
 *   page_text.txt            visible text of the consumption page
 *   tables.json              any HTML tables scraped from the page
 *   analysis.md              computed summary (totals, daily avg, peak day, trend)
 *   *.png                    screenshots of each step (also on failure, for debugging)
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const EMAIL = process.env.MAKE_EMAIL;
const PASSWORD = process.env.MAKE_PASSWORD;
const ORG_NAME = process.env.MAKE_ORG || 'appwork';
const OUT_DIR = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'out'));
const HEADLESS = process.env.HEADLESS !== 'false';
const SELFTEST = process.argv.includes('--selftest');

if (!SELFTEST && (!EMAIL || !PASSWORD)) {
  console.error('Set MAKE_EMAIL and MAKE_PASSWORD environment variables.');
  process.exit(1);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const shot = (page, name) =>
  page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage: true }).catch(() => {});

/** Click the first locator that exists among several candidate selectors. */
async function clickFirst(page, candidates, { timeout = 4000, optional = false } = {}) {
  for (const c of candidates) {
    const loc = typeof c === 'string' ? page.locator(c).first() : c.first();
    try {
      await loc.waitFor({ state: 'visible', timeout });
      await loc.click();
      return true;
    } catch { /* try next candidate */ }
  }
  if (!optional) throw new Error(`None of the candidate elements found: ${candidates.map(String).join(' | ')}`);
  return false;
}

async function dismissCookieBanner(page) {
  await clickFirst(page, [
    '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
    'button:has-text("Accept all")',
    'button:has-text("Allow all")',
    '#onetrust-accept-btn-handler',
  ], { timeout: 3000, optional: true });
}

async function login(page) {
  console.log('[1/5] Logging in via the Make.com UI...');
  await page.goto('https://www.make.com/en/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await dismissCookieBanner(page);

  const emailField = page.locator('input[name="email"], input[type="email"]').first();
  await emailField.waitFor({ state: 'visible', timeout: 30000 });
  await emailField.fill(EMAIL);
  await page.locator('input[name="password"], input[type="password"]').first().fill(PASSWORD);
  await shot(page, '01_login_filled');

  await Promise.all([
    page.waitForURL(/\.make\.com\/(?!.*\/login)/, { timeout: 60000 }).catch(() => {}),
    clickFirst(page, ['button[type="submit"]', 'button:has-text("Sign in")', 'button:has-text("Log in")']),
  ]);
  // Give the SPA time to bootstrap and settle on the zone host (eu1/eu2/us1...).
  await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
  await shot(page, '02_after_login');

  if (/\/login/.test(page.url())) {
    throw new Error(`Still on a login page after submit (${page.url()}) — wrong credentials, captcha, or 2FA. See 02_after_login.png`);
  }
  console.log('    Logged in. Landed on:', page.url());
}

async function openOrganization(page) {
  console.log(`[2/5] Opening organization "${ORG_NAME}"...`);
  // The org switcher lives in the top/left navigation. Try clicking an element
  // that already shows the org name; otherwise open the switcher and pick it.
  const orgDirect = page.locator(`nav >> text=${ORG_NAME}`).first();
  const opened = await clickFirst(page, [
    orgDirect,
    page.getByText(new RegExp(`^\\s*${ORG_NAME}\\s*$`, 'i')),
  ], { timeout: 5000, optional: true });

  if (!opened) {
    // Open whatever switcher/menu exists, then click the org by name.
    await clickFirst(page, [
      '[data-testid*="organization"]',
      '[class*="org-switcher"], [class*="organization-switcher"]',
      'header button:has([class*="avatar"])',
    ], { timeout: 5000, optional: true });
    await clickFirst(page, [page.getByText(new RegExp(ORG_NAME, 'i'))], { timeout: 8000 });
  }
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  await shot(page, '03_organization');
  console.log('    Organization page:', page.url());
}

async function openCreditConsumption(page) {
  console.log('[3/5] Opening the Credit consumption page...');
  const clicked = await clickFirst(page, [
    page.getByRole('link', { name: /credit consumption/i }),
    page.getByRole('tab', { name: /credit consumption/i }),
    page.getByText(/credit consumption/i),
    page.getByRole('link', { name: /consumption/i }),
  ], { timeout: 6000, optional: true });

  if (!clicked) {
    // Fall back to known URL patterns on the current zone + org id.
    const m = page.url().match(/^(https:\/\/[^/]+)\/(?:organization\/)?(\d+)/);
    if (!m) throw new Error(`Could not find a Credit consumption link and cannot infer org URL from ${page.url()}`);
    const [, origin, orgId] = m;
    for (const suffix of ['consumption', 'credit-consumption', 'dashboard']) {
      const url = `${origin}/organization/${orgId}/${suffix}`;
      const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
      if (resp && resp.ok()) break;
    }
  }
  await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
  await shot(page, '04_credit_consumption');
  console.log('    Consumption page:', page.url());
}

async function selectLast30Days(page) {
  console.log('[4/5] Setting the period to the last 30 days...');
  // Open the period picker, then choose a 30-day option.
  await clickFirst(page, [
    page.getByRole('combobox').filter({ hasText: /days|period|month/i }),
    page.getByRole('button', { name: /last \d+ days|period|date range/i }),
    '[class*="date-range"], [data-testid*="period"], [data-testid*="date"]',
  ], { timeout: 5000, optional: true });

  const picked = await clickFirst(page, [
    page.getByRole('option', { name: /last 30 days|30 days/i }),
    page.getByText(/last 30 days/i),
    page.getByText(/^30 days$/i),
  ], { timeout: 5000, optional: true });

  console.log(picked
    ? '    Period set to last 30 days.'
    : '    Could not find an explicit "Last 30 days" control — the page default period is used (check screenshots).');
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  await shot(page, '05_last_30_days');
}

async function scrapePage(page, captured) {
  console.log('[5/5] Capturing data...');
  const text = await page.locator('main, body').first().innerText().catch(() => '');
  fs.writeFileSync(path.join(OUT_DIR, 'page_text.txt'), text);

  // Scrape any tables (Make renders consumption breakdowns as tables/lists).
  const tables = await page.$$eval('table', (els) =>
    els.map((t) => Array.from(t.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th,td')).map((c) => c.innerText.trim())))
  ).catch(() => []);
  fs.writeFileSync(path.join(OUT_DIR, 'tables.json'), JSON.stringify(tables, null, 2));

  fs.writeFileSync(path.join(OUT_DIR, 'captured_responses.json'), JSON.stringify(captured, null, 2));
  console.log(`    Saved ${captured.length} captured API payload(s), ${tables.length} table(s), and the page text.`);
  return { text, tables };
}

/* ---------------------------- analysis ---------------------------------- */

/** Find date+number series inside arbitrary captured JSON payloads. */
function extractSeries(captured) {
  const series = [];
  const visit = (node) => {
    if (Array.isArray(node)) {
      const points = node
        .map((row) => {
          if (!row || typeof row !== 'object') return null;
          const entries = Object.entries(row);
          const dateEntry = entries.find(([k, v]) =>
            /date|day|time|period/i.test(k) && (typeof v === 'string' || typeof v === 'number'));
          const numEntry = entries.find(([k, v]) =>
            /credit|consum|usage|total|count|value|operations/i.test(k) && typeof v === 'number');
          return dateEntry && numEntry
            ? { date: String(dateEntry[1]), field: numEntry[0], value: numEntry[1] }
            : null;
        })
        .filter(Boolean);
      if (points.length >= 3) series.push(points);
      node.forEach(visit);
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(visit);
    }
  };
  captured.forEach((c) => visit(c.body));
  return series;
}

function analyze(captured, pageText) {
  const lines = ['# Make.com credit consumption — last 30 days', ''];
  lines.push(`Organization: **${ORG_NAME}**  •  Generated: ${new Date().toISOString()}`, '');

  // Headline numbers the UI displays (e.g. "12,345 credits").
  const headline = [...pageText.matchAll(/([\d,.]+)\s*(credits?|operations?)\b/gi)]
    .map((m) => `${m[1]} ${m[2]}`).slice(0, 10);
  if (headline.length) {
    lines.push('## Headline figures shown in the UI', '', ...headline.map((h) => `- ${h}`), '');
  }

  const allSeries = extractSeries(captured);
  if (allSeries.length) {
    // Use the longest series found — that's almost always the daily breakdown.
    const daily = allSeries.sort((a, b) => b.length - a.length)[0]
      .slice().sort((a, b) => a.date.localeCompare(b.date));
    const values = daily.map((p) => p.value);
    const total = values.reduce((a, b) => a + b, 0);
    const avg = total / values.length;
    const peak = daily.reduce((a, b) => (b.value > a.value ? b : a));
    const half = Math.floor(daily.length / 2);
    const firstHalf = values.slice(0, half).reduce((a, b) => a + b, 0);
    const secondHalf = values.slice(-half).reduce((a, b) => a + b, 0);
    const trendPct = firstHalf ? (((secondHalf - firstHalf) / firstHalf) * 100).toFixed(1) : 'n/a';

    lines.push(
      '## Daily consumption analysis', '',
      `- Days with data: **${daily.length}**`,
      `- Total (${daily[0].field}): **${total.toLocaleString()}**`,
      `- Daily average: **${avg.toFixed(1)}**`,
      `- Peak day: **${peak.date}** with **${peak.value.toLocaleString()}**`,
      `- Trend (2nd half vs 1st half of period): **${trendPct}%**`,
      '',
      '| Date | Consumption |', '|---|---|',
      ...daily.map((p) => `| ${p.date} | ${p.value.toLocaleString()} |`),
      '');
  } else {
    lines.push('## Daily consumption analysis', '',
      '_No time series detected in the captured payloads — inspect `captured_responses.json`,',
      '`tables.json`, and the screenshots, then adjust `extractSeries()` field patterns._', '');
  }

  const md = lines.join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'analysis.md'), md);
  console.log('\n' + md);
}

/* ------------------------------ main ------------------------------------ */

(async () => {
  const browser = await chromium.launch({ headless: HEADLESS });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // Capture every JSON response the consumption UI loads (this *is* the UI's
  // own traffic — no separate API auth involved).
  const captured = [];
  page.on('response', async (resp) => {
    try {
      if (!/consumption|credit|usage|analytics/i.test(resp.url())) return;
      if (!(resp.headers()['content-type'] || '').includes('json')) return;
      captured.push({ url: resp.url(), status: resp.status(), body: await resp.json() });
    } catch { /* non-JSON or stream already closed */ }
  });

  try {
    if (SELFTEST) {
      // Offline smoke test: verifies the browser launches and the analysis
      // pipeline works, using a bundled fixture instead of make.com.
      await page.goto('about:blank');
      await page.setContent('<main>Selftest: 1,234 credits used</main>');
      const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sample_consumption.json'), 'utf8'));
      captured.push({ url: 'selftest://consumption', status: 200, body: fixture });
      const { text } = await scrapePage(page, captured);
      analyze(captured, text);
      console.log('\nSelf-test finished OK.');
      return;
    }

    await login(page);
    await openOrganization(page);
    await openCreditConsumption(page);
    await selectLast30Days(page);
    const { text } = await scrapePage(page, captured);
    analyze(captured, text);
    console.log(`\nDone. All outputs are in ${OUT_DIR}`);
  } catch (err) {
    await shot(page, '99_failure');
    fs.writeFileSync(path.join(OUT_DIR, 'captured_responses.json'), JSON.stringify(captured, null, 2));
    console.error(`\nFAILED: ${err.message}`);
    console.error(`Debug screenshots and any captured payloads are in ${OUT_DIR}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
