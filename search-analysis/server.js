#!/usr/bin/env node
/**
 * Search-listening analysis server (AnswerThePublic-style).
 *
 * Zero dependencies — Node 18+ (built-in fetch). Serves the static frontend
 * from ./public and exposes /api/analyze, which fans a seed keyword out into
 * question / preposition / comparison / alphabetical permutations, runs each
 * through a search-engine autocomplete API, and returns the grouped results.
 *
 * Usage: node server.js [port]   (default 3000)
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------------------------------------------------------------------------
// Modifier sets (the "searches" AnswerThePublic generates)
// ---------------------------------------------------------------------------

const QUESTIONS = ['how', 'what', 'why', 'when', 'where', 'which', 'who', 'will', 'can', 'are'];
const PREPOSITIONS = ['for', 'with', 'without', 'near', 'to', 'is', 'versus'];
const COMPARISONS = ['vs', 'or', 'and', 'like', 'versus'];
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'.split('');

// ---------------------------------------------------------------------------
// Autocomplete sources. All return OpenSearch-style JSON: [query, [s1, s2..]]
// ---------------------------------------------------------------------------

const SOURCES = {
  google: (q, lang, country) =>
    `https://suggestqueries.google.com/complete/search?client=firefox&hl=${lang}&gl=${country}&q=${encodeURIComponent(q)}`,
  youtube: (q, lang) =>
    `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${lang}&q=${encodeURIComponent(q)}`,
  bing: (q, lang, country) =>
    `https://api.bing.com/osjson.aspx?market=${lang}-${country}&query=${encodeURIComponent(q)}`,
  duckduckgo: (q) =>
    `https://duckduckgo.com/ac/?type=list&q=${encodeURIComponent(q)}`,
};

const suggestCache = new Map(); // key -> { at, suggestions }
const CACHE_TTL_MS = 15 * 60 * 1000;

async function fetchSuggestions(source, query, lang, country) {
  const key = `${source}|${lang}|${country}|${query}`;
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.suggestions;

  const url = SOURCES[source](query, lang, country);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (search-analysis)' },
    });
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    const body = await res.json();
    const suggestions = Array.isArray(body) && Array.isArray(body[1]) ? body[1] : [];
    suggestCache.set(key, { at: Date.now(), suggestions });
    return suggestions;
  } finally {
    clearTimeout(timer);
  }
}

// Small concurrency pool so ~50 permutations don't fire at once.
async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---------------------------------------------------------------------------
// Analysis: build permutations, fetch, group, dedupe
// ---------------------------------------------------------------------------

function buildTasks(keyword) {
  const tasks = [];
  for (const m of QUESTIONS) {
    tasks.push({ group: 'questions', modifier: m, query: `${m} ${keyword}` });
    tasks.push({ group: 'questions', modifier: m, query: `${keyword} ${m}` });
  }
  for (const m of PREPOSITIONS) tasks.push({ group: 'prepositions', modifier: m, query: `${keyword} ${m}` });
  for (const m of COMPARISONS) tasks.push({ group: 'comparisons', modifier: m, query: `${keyword} ${m}` });
  for (const l of ALPHABET) tasks.push({ group: 'alphabeticals', modifier: l, query: `${keyword} ${l}` });
  tasks.push({ group: 'related', modifier: '', query: keyword });
  tasks.push({ group: 'related', modifier: '', query: `${keyword} ` });
  return tasks;
}

function groupResults(keyword, tasks, suggestionLists) {
  const kw = keyword.toLowerCase();
  const groups = {
    questions: new Map(),
    prepositions: new Map(),
    comparisons: new Map(),
    alphabeticals: new Map(),
    related: new Map(),
  };
  const seenPerGroup = { questions: new Set(), prepositions: new Set(), comparisons: new Set(), alphabeticals: new Set(), related: new Set() };

  tasks.forEach((task, i) => {
    const list = suggestionLists[i] || [];
    const bucket = groups[task.group];
    if (!bucket.has(task.modifier)) bucket.set(task.modifier, []);
    const arr = bucket.get(task.modifier);
    list.forEach((text, rank) => {
      const t = String(text).toLowerCase().trim();
      if (!t) return;
      // A suggestion must still relate to the keyword and (except for
      // related/alphabeticals) actually contain the modifier as a word.
      if (!t.includes(kw.split(' ')[0])) return;
      if (task.modifier && task.group !== 'alphabeticals') {
        const word = new RegExp(`\\b${task.modifier}\\b`, 'i');
        if (!word.test(t)) return;
      }
      if (seenPerGroup[task.group].has(t)) return;
      seenPerGroup[task.group].add(t);
      arr.push({ text: t, rank: rank + 1 });
    });
  });

  const out = {};
  for (const [name, bucket] of Object.entries(groups)) {
    out[name] = [...bucket.entries()]
      .map(([modifier, suggestions]) => ({ modifier, suggestions }))
      .filter((g) => g.suggestions.length > 0);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Demo mode — deterministic sample data so the UI runs with no network.
// ---------------------------------------------------------------------------

function seededRand(seedStr) {
  let h = 2166136261;
  for (const c of seedStr) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

const DEMO_TEMPLATES = {
  questions: {
    how: ['how to make {kw}', 'how does {kw} work', 'how much does {kw} cost', 'how to use {kw} at home', 'how long does {kw} last', 'how to choose {kw}'],
    what: ['what is {kw}', 'what is {kw} used for', 'what is the best {kw}', 'what does {kw} mean', 'what type of {kw} should i buy'],
    why: ['why is {kw} so popular', 'why is {kw} important', 'why does {kw} cost so much', 'why use {kw}'],
    when: ['when to use {kw}', 'when was {kw} invented', 'when is {kw} season', 'when to replace {kw}'],
    where: ['where to buy {kw}', 'where does {kw} come from', 'where is {kw} made', 'where to find {kw} near me'],
    which: ['which {kw} is best', 'which {kw} should i buy', 'which {kw} brand is most reliable'],
    who: ['who invented {kw}', 'who makes the best {kw}', 'who uses {kw}'],
    will: ['will {kw} work for beginners', 'will {kw} go on sale', 'will {kw} last long'],
    can: ['can {kw} be repaired', 'can you use {kw} every day', 'can {kw} go bad', 'can i make {kw} myself'],
    are: ['are {kw} worth it', 'are {kw} safe', 'are {kw} expensive to maintain'],
  },
  prepositions: {
    for: ['{kw} for beginners', '{kw} for home use', '{kw} for small budgets', '{kw} for professionals', 'best {kw} for travel'],
    with: ['{kw} with free shipping', '{kw} with the best reviews', '{kw} with warranty', '{kw} with accessories'],
    without: ['{kw} without the high price', '{kw} without subscription', '{kw} without maintenance'],
    near: ['{kw} near me', '{kw} near me open now', 'cheap {kw} near me', 'best rated {kw} near me'],
    to: ['{kw} to buy online', '{kw} to avoid', 'alternatives to {kw}', 'guide to {kw}'],
    is: ['{kw} is it worth it', '{kw} is good for what', '{kw} is trending'],
    versus: ['{kw} versus alternatives', '{kw} versus premium brands'],
  },
  comparisons: {
    vs: ['{kw} vs competitors', '{kw} vs budget options', '{kw} vs diy', '{kw} vs premium models'],
    or: ['{kw} or something cheaper', '{kw} or rent one', '{kw} or wait for sales'],
    and: ['{kw} and accessories', '{kw} and maintenance tips', '{kw} and reviews'],
    like: ['brands like {kw}', 'products like {kw} but cheaper', 'sites like {kw}'],
    versus: ['{kw} versus the leading brand'],
  },
  alphabeticals: {
    a: ['{kw} accessories', '{kw} amazon', '{kw} alternatives'],
    b: ['{kw} best brands', '{kw} buying guide', '{kw} benefits'],
    c: ['{kw} cost', '{kw} cheap', '{kw} comparison'],
    d: ['{kw} deals', '{kw} diy', '{kw} discount code'],
    e: ['{kw} ebay', '{kw} expensive vs cheap'],
    f: ['{kw} for sale', '{kw} faq'],
    g: ['{kw} guide', '{kw} good brands'],
    h: ['{kw} how to choose', '{kw} history'],
    i: ['{kw} ideas', '{kw} india price'],
    j: ['{kw} jobs', '{kw} japan'],
    k: ['{kw} kit', '{kw} kids'],
    l: ['{kw} lifespan', '{kw} luxury'],
    m: ['{kw} maintenance', '{kw} models'],
    n: ['{kw} near me', '{kw} news'],
    o: ['{kw} online', '{kw} offers'],
    p: ['{kw} price', '{kw} pros and cons'],
    q: ['{kw} quality', '{kw} questions to ask'],
    r: ['{kw} reviews', '{kw} reddit'],
    s: ['{kw} sale', '{kw} store'],
    t: ['{kw} types', '{kw} tips'],
    u: ['{kw} used', '{kw} under 100'],
    v: ['{kw} value', '{kw} videos'],
    w: ['{kw} warranty', '{kw} wholesale'],
    x: ['{kw} xl size'],
    y: ['{kw} youtube', '{kw} yearly cost'],
    z: ['{kw} zero maintenance'],
  },
};

function demoResults(keyword) {
  const rand = seededRand(keyword);
  const groups = {};
  for (const [group, mods] of Object.entries(DEMO_TEMPLATES)) {
    groups[group] = Object.entries(mods)
      .map(([modifier, templates]) => {
        const keep = Math.max(1, Math.round(templates.length * (0.5 + rand() * 0.5)));
        return {
          modifier,
          suggestions: templates.slice(0, keep).map((t, i) => ({
            text: t.replaceAll('{kw}', keyword),
            rank: i + 1,
          })),
        };
      })
      .filter((g) => g.suggestions.length > 0);
  }
  groups.related = [{
    modifier: '',
    suggestions: [
      `${keyword} reviews`, `${keyword} price`, `best ${keyword} 2026`,
      `${keyword} near me`, `${keyword} online`, `${keyword} brands`,
    ].map((text, i) => ({ text, rank: i + 1 })),
  }];
  return groups;
}

// ---------------------------------------------------------------------------
// HTTP handlers
// ---------------------------------------------------------------------------

function totals(groups) {
  const t = { all: 0 };
  for (const [name, list] of Object.entries(groups)) {
    t[name] = list.reduce((n, g) => n + g.suggestions.length, 0);
    t.all += t[name];
  }
  return t;
}

async function handleAnalyze(url, res) {
  const keyword = (url.searchParams.get('q') || '').trim().toLowerCase();
  const source = url.searchParams.get('source') || 'google';
  const lang = (url.searchParams.get('lang') || 'en').slice(0, 5);
  const country = (url.searchParams.get('country') || 'us').slice(0, 2);
  const demo = url.searchParams.get('demo') === '1' || source === 'demo';

  if (!keyword || keyword.length > 100) {
    return sendJSON(res, 400, { error: 'Provide a keyword with ?q= (max 100 chars).' });
  }
  if (!demo && !SOURCES[source]) {
    return sendJSON(res, 400, { error: `Unknown source "${source}".` });
  }

  let groups;
  let mode = 'live';
  if (demo) {
    groups = demoResults(keyword);
    mode = 'demo';
  } else {
    const tasks = buildTasks(keyword);
    let failures = 0;
    const lists = await mapPool(tasks, 8, async (task) => {
      try {
        return await fetchSuggestions(source, task.query, lang, country);
      } catch {
        failures++;
        return [];
      }
    });
    if (failures === tasks.length) {
      // Upstream unreachable (offline / blocked network) — fall back to demo
      // data and tell the UI, rather than returning an empty report.
      groups = demoResults(keyword);
      mode = 'demo-fallback';
    } else {
      groups = groupResults(keyword, tasks, lists);
    }
  }

  sendJSON(res, 200, { keyword, source, lang, country, mode, totals: totals(groups), groups });
}

function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/analyze') return await handleAnalyze(url, res);
    return serveStatic(url.pathname, res);
  } catch (err) {
    sendJSON(res, 500, { error: String(err && err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(`Search analysis running at http://localhost:${PORT}`);
});
