/* Search Listening frontend: fetches /api/analyze and renders the report —
   spoke-wheel + list views per category, AI prompt builder, CSV/SVG export. */

'use strict';

const $ = (sel) => document.querySelector(sel);

const state = {
  data: null,          // /api/analyze payload
  tab: 'questions',
  view: 'wheel',       // wheel | list  (per-tab default applied on tab switch)
  filter: '',
};

const TABS_WITH_WHEEL = new Set(['questions', 'prepositions', 'comparisons', 'alphabeticals', 'related']);
const WHEEL_LEAF_CAP = 8; // per modifier in wheel view; list always shows all

const SEARCH_URLS = {
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  youtube: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  demo: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
};

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  localStorage.setItem('sl-theme', theme || '');
  render(); // wheel colors are resolved at render time
}

$('#theme-toggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

const savedTheme = localStorage.getItem('sl-theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;

function tokens() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  return {
    surface: v('--surface'), ink: v('--ink'), ink2: v('--ink-2'),
    muted: v('--ink-muted'), hairline: v('--hairline'), accent: v('--accent'),
    ramp: [v('--rank-1'), v('--rank-2'), v('--rank-3'), v('--rank-4'), v('--rank-5')],
  };
}

function rankColor(rank, ramp) {
  return ramp[Math.min(4, Math.floor((rank - 1) / 2))]; // 1-2,3-4,5-6,7-8,9+
}

// ---------------------------------------------------------------------------
// Fetch + status
// ---------------------------------------------------------------------------

async function analyze(keyword, source, lang, country) {
  const btn = $('#analyze-btn');
  const status = $('#status');
  btn.disabled = true;
  status.className = 'status';
  status.textContent = `Fetching autocomplete permutations for “${keyword}”…`;
  try {
    const params = new URLSearchParams({ q: keyword, source, lang, country });
    const res = await fetch(`/api/analyze?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.data = data;
    state.filter = '';
    $('#filter').value = '';
    location.hash = new URLSearchParams({ q: keyword, source, lang, country }).toString();
    if (data.mode === 'demo-fallback') {
      status.innerHTML = '<span class="demo-note">⚠ Autocomplete APIs were unreachable from this machine — showing generated demo data instead.</span>';
    } else if (data.mode === 'demo') {
      status.innerHTML = '<span class="demo-note">Demo mode — illustrative generated data, not live searches.</span>';
    } else {
      status.textContent = `${data.totals.all} suggestions found for “${data.keyword}” (${source}, ${lang}-${country}).`;
    }
    $('#report').hidden = false;
    setTab(state.tab);
  } catch (err) {
    status.className = 'status error';
    status.textContent = `Analysis failed: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
}

$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  analyze($('#keyword').value.trim(), $('#source').value, $('#lang').value, $('#country').value);
});

// Restore a shared report from the URL hash (q=…&source=…)
(function restoreFromHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const q = h.get('q');
  if (!q) return;
  $('#keyword').value = q;
  for (const id of ['source', 'lang', 'country']) {
    const val = h.get(id);
    if (val && [...$(`#${id}`).options].some((o) => o.value === val)) $(`#${id}`).value = val;
  }
  analyze(q, $('#source').value, $('#lang').value, $('#country').value);
})();

// ---------------------------------------------------------------------------
// Tabs / toolbar
// ---------------------------------------------------------------------------

function setTab(tab) {
  state.tab = tab;
  for (const b of $('#tabs').querySelectorAll('button')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  }
  // per-tab default view: alphabeticals reads better as a list first
  state.view = tab === 'alphabeticals' ? 'list' : 'wheel';
  render();
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) setTab(b.dataset.tab);
});

$('#view-toggle').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (!b) return;
  state.view = b.dataset.view;
  render();
});

$('#filter').addEventListener('input', (e) => {
  state.filter = e.target.value.trim().toLowerCase();
  render();
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function currentGroups() {
  if (!state.data) return [];
  const groups = state.data.groups[state.tab] || [];
  if (!state.filter) return groups;
  return groups
    .map((g) => ({ ...g, suggestions: g.suggestions.filter((s) => s.text.includes(state.filter)) }))
    .filter((g) => g.suggestions.length > 0);
}

function render() {
  if (!state.data) return;
  renderStats();
  const isPrompts = state.tab === 'prompts';
  $('#view-toggle').style.display = isPrompts ? 'none' : '';
  $('#legend').style.display = isPrompts ? 'none' : '';
  $('#save-svg').style.display = (!isPrompts && state.view === 'wheel') ? '' : 'none';
  $('#copy-tab').style.display = isPrompts ? 'none' : '';
  $('#filter').style.display = isPrompts ? 'none' : '';
  for (const b of $('#view-toggle').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
  }
  renderLegendRamp();

  const viz = $('#viz');
  viz.innerHTML = '';
  if (isPrompts) return renderPrompts(viz);

  const groups = currentGroups();
  if (!groups.length) {
    viz.innerHTML = '<p class="viz-empty">No suggestions in this category' +
      (state.filter ? ' matching your filter.' : '.') + '</p>';
    return;
  }
  if (state.view === 'wheel' && TABS_WITH_WHEEL.has(state.tab)) renderWheel(viz, groups);
  else renderList(viz, groups);
}

function renderStats() {
  const t = state.data.totals;
  const tiles = [
    ['Total suggestions', t.all],
    ['Questions', t.questions || 0],
    ['Prepositions', t.prepositions || 0],
    ['Comparisons', t.comparisons || 0],
    ['Alphabeticals', t.alphabeticals || 0],
    ['Related', t.related || 0],
  ];
  $('#stat-row').innerHTML = tiles
    .map(([lbl, num]) => `<div class="stat-tile"><div class="num">${num}</div><div class="lbl">${lbl}</div></div>`)
    .join('');
}

function renderLegendRamp() {
  const { ramp } = tokens();
  $('#legend-ramp').innerHTML = ramp.map((c) => `<i style="background:${c}"></i>`).join('');
}

// ----- wheel (SVG, colors resolved from tokens so the file exports cleanly) -----

function renderWheel(viz, groups) {
  const tk = tokens();
  const capped = groups.map((g) => ({ ...g, suggestions: g.suggestions.slice(0, WHEEL_LEAF_CAP) }));
  const leaves = [];
  capped.forEach((g, gi) => g.suggestions.forEach((s) => leaves.push({ ...s, modifier: g.modifier, gi })));
  const n = leaves.length;
  if (!n) return renderList(viz, groups);

  const rLeaf = Math.max(230, (n * 26) / (2 * Math.PI));
  const labelSpace = 235;
  const size = 2 * (rLeaf + labelSpace);
  const cx = size / 2;
  const cy = size / 2;

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', size);
  svg.setAttribute('font-family', 'system-ui, sans-serif');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label',
    `${state.tab} wheel for ${state.data.keyword}: ${n} suggestions across ${capped.length} branches`);
  const el = (name, attrs, textContent) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (textContent != null) node.textContent = textContent;
    return node;
  };

  const step = (2 * Math.PI) / n;
  const pt = (angle, r) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];

  let i = 0;
  capped.forEach((g) => {
    const a0 = -Math.PI / 2 + i * step;
    const a1 = a0 + (g.suggestions.length - 1) * step;
    const mid = (a0 + a1) / 2;
    const hasBranch = g.modifier !== '';
    const rMod = rLeaf * 0.44;
    const [mx, my] = pt(mid, rMod);

    if (hasBranch) {
      const [hx, hy] = pt(mid, 64);
      svg.append(el('line', { x1: hx, y1: hy, x2: mx, y2: my, stroke: tk.muted, 'stroke-width': 2 }));
    }

    g.suggestions.forEach((s, si) => {
      const a = a0 + si * step;
      const [lx, ly] = pt(a, rLeaf);
      const [sx, sy] = hasBranch ? [mx, my] : pt(a, 64);
      svg.append(el('line', { x1: sx, y1: sy, x2: lx, y2: ly, stroke: tk.hairline, 'stroke-width': 1.5 }));

      const dot = el('circle', {
        cx: lx, cy: ly, r: 5.5,
        fill: rankColor(s.rank, tk.ramp), stroke: tk.surface, 'stroke-width': 2,
        class: 'leaf-dot', tabindex: 0,
      });
      const full = s.text;
      const short = full.length > 34 ? full.slice(0, 33) + '…' : full;
      const onLeft = Math.cos(a) < -0.001;
      const deg = (a * 180) / Math.PI + (onLeft ? 180 : 0);
      const [tx, ty] = pt(a, rLeaf + 12);
      const label = el('text', {
        x: tx, y: ty, class: 'leaf-label', fill: tk.ink2, 'font-size': 11,
        'text-anchor': onLeft ? 'end' : 'start', 'dominant-baseline': 'middle',
        transform: `rotate(${deg} ${tx} ${ty})`,
      }, short);

      for (const node of [dot, label]) {
        node.addEventListener('mousemove', (e) =>
          showTooltip(e, `${full}\nrank ${s.rank}${g.modifier ? ` · “${g.modifier}” branch` : ''} — click to search`));
        node.addEventListener('mouseleave', hideTooltip);
        node.addEventListener('click', () => window.open(searchUrl(full), '_blank', 'noopener'));
      }
      svg.append(dot, label);
    });

    if (hasBranch) {
      svg.append(el('circle', { cx: mx, cy: my, r: 17, fill: tk.surface, stroke: tk.muted, 'stroke-width': 1.5 }));
      svg.append(el('text', {
        x: mx, y: my - 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
        fill: tk.ink, 'font-size': 12, 'font-weight': 700,
      }, g.modifier));
      svg.append(el('text', {
        x: mx, y: my + 11, 'text-anchor': 'middle', fill: tk.muted, 'font-size': 9,
      }, String(g.suggestions.length)));
    }
    i += g.suggestions.length;
  });

  // hub
  svg.append(el('circle', { cx, cy, r: 58, fill: tk.accent }));
  const kw = state.data.keyword;
  const hubText = el('text', {
    x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
    fill: '#ffffff', 'font-size': kw.length > 12 ? 12 : 15, 'font-weight': 700,
  }, kw.length > 18 ? kw.slice(0, 17) + '…' : kw);
  svg.append(hubText);

  const wrap = document.createElement('div');
  wrap.className = 'wheel-wrap';
  wrap.append(svg);
  viz.append(wrap);

  const note = document.createElement('p');
  note.style.cssText = 'text-align:center;font-size:12px;margin:10px 0 0;';
  note.style.color = tk.muted;
  const hidden = groups.reduce((k, g) => k + Math.max(0, g.suggestions.length - WHEEL_LEAF_CAP), 0);
  note.textContent = hidden > 0
    ? `Wheel shows the top ${WHEEL_LEAF_CAP} per branch — ${hidden} more in List view.`
    : 'Click any suggestion to open it as a live search.';
  viz.append(note);
}

// ----- list -----

function renderList(viz, groups) {
  const tk = tokens();
  const grid = document.createElement('div');
  grid.className = 'list-grid';
  for (const g of groups) {
    const card = document.createElement('div');
    card.className = 'mod-card';
    const title = g.modifier === '' ? 'related searches' : g.modifier;
    card.innerHTML = `<h3>${escapeHtml(title)} <span class="count">${g.suggestions.length}</span></h3>`;
    const ul = document.createElement('ul');
    for (const s of g.suggestions) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'rank-dot';
      dot.style.background = rankColor(s.rank, tk.ramp);
      dot.title = `autocomplete rank ${s.rank}`;
      const a = document.createElement('a');
      a.href = searchUrl(s.text);
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = s.text;
      const copy = document.createElement('button');
      copy.className = 'copy-one';
      copy.textContent = '⧉';
      copy.title = 'Copy suggestion';
      copy.addEventListener('click', () => copyText(s.text));
      li.append(dot, a, copy);
      ul.append(li);
    }
    card.append(ul);
    grid.append(card);
  }
  viz.append(grid);
}

// ----- AI prompts -----

function topSuggestions(group, k) {
  const groups = state.data.groups[group] || [];
  return groups
    .flatMap((g) => g.suggestions)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, k)
    .map((s) => s.text);
}

function renderPrompts(viz) {
  const kw = state.data.keyword;
  const qs = topSuggestions('questions', 10);
  const preps = topSuggestions('prepositions', 8);
  const comps = topSuggestions('comparisons', 6);
  const bullet = (arr) => arr.map((s) => `- ${s}`).join('\n');

  const cards = [
    {
      title: 'Content brief',
      hint: 'Paste into your LLM to get a data-driven article brief.',
      body: `You are a content strategist. Real people are searching for these queries about "${kw}":\n\n${bullet(qs)}\n\nWrite a content brief for one article that answers the highest-intent cluster of these searches: working title, target reader, search intent, H2/H3 outline, and 5 FAQs pulled directly from the queries above.`,
    },
    {
      title: 'FAQ page + schema',
      hint: 'Generates an FAQ section with FAQPage JSON-LD.',
      body: `These are real questions people type into search engines about "${kw}":\n\n${bullet(qs)}\n\nWrite a concise FAQ page: pick the 6 most distinct questions, answer each in 2–3 sentences for a general audience, then output the matching FAQPage JSON-LD schema.`,
    },
    {
      title: 'Comparison article',
      hint: 'Built from the "vs / or / like" searches.',
      body: `Searchers compare "${kw}" like this:\n\n${bullet(comps.length ? comps : [`${kw} vs alternatives`])}\n\nDraft an honest comparison article outline: comparison criteria that matter to a buyer, a verdict framework (who should pick which), and a comparison-table structure.`,
    },
    {
      title: 'Long-tail keyword expansion',
      hint: 'Turns the preposition searches into a keyword map.',
      body: `Seed keyword: "${kw}". Observed long-tail searches:\n\n${bullet(preps.length ? preps : qs.slice(0, 5))}\n\nCluster these into 4–6 topical groups, name each cluster by intent (informational / commercial / transactional / navigational), and propose 3 additional long-tail keywords per cluster.`,
    },
    {
      title: 'Social hooks & video ideas',
      hint: 'Short-form angles from the top questions.',
      body: `People keep asking search engines about "${kw}":\n\n${bullet(qs.slice(0, 6))}\n\nFor each question, write one scroll-stopping short-video hook (max 12 words) and a 3-beat script outline (hook → payoff → CTA).`,
    },
    {
      title: 'Customer-language mining',
      hint: 'Extract vocabulary and objections for copywriting.',
      body: `Below is raw search-engine language real users typed about "${kw}":\n\n${bullet([...qs, ...preps].slice(0, 14))}\n\nExtract: (1) recurring words/phrases customers actually use, (2) implied objections or anxieties, (3) desired outcomes. Then rewrite my landing-page headline and subheadline using that exact vocabulary.`,
    },
  ];

  const grid = document.createElement('div');
  grid.className = 'prompt-grid';
  for (const c of cards) {
    const card = document.createElement('div');
    card.className = 'prompt-card';
    const h = document.createElement('h3');
    h.textContent = c.title;
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = c.hint;
    const pre = document.createElement('pre');
    pre.textContent = c.body;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const btn = document.createElement('button');
    btn.className = 'ghost-btn';
    btn.textContent = 'Copy prompt';
    btn.addEventListener('click', () => copyText(c.body));
    actions.append(btn);
    card.append(h, hint, pre, actions);
    grid.append(card);
  }
  viz.append(grid);
}

// ---------------------------------------------------------------------------
// Export / copy
// ---------------------------------------------------------------------------

function searchUrl(q) {
  return (SEARCH_URLS[state.data?.source] || SEARCH_URLS.google)(q);
}

$('#export-csv').addEventListener('click', () => {
  if (!state.data) return;
  const rows = [['category', 'modifier', 'rank', 'suggestion']];
  for (const [cat, groups] of Object.entries(state.data.groups)) {
    for (const g of groups) {
      for (const s of g.suggestions) rows.push([cat, g.modifier, s.rank, s.text]);
    }
  }
  const csv = rows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(',')).join('\n');
  download(`${state.data.keyword}-search-listening.csv`, csv, 'text/csv');
});

$('#copy-tab').addEventListener('click', () => {
  const lines = currentGroups().flatMap((g) => g.suggestions.map((s) => s.text));
  copyText(lines.join('\n'), `Copied ${lines.length} suggestions`);
});

$('#save-svg').addEventListener('click', () => {
  const svg = $('#viz svg');
  if (!svg) return;
  const clone = svg.cloneNode(true);
  const tk = tokens();
  clone.insertBefore(
    new DOMParser().parseFromString(`<rect xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" fill="${tk.surface}"/>`, 'image/svg+xml').documentElement,
    clone.firstChild,
  );
  const xml = new XMLSerializer().serializeToString(clone);
  download(`${state.data.keyword}-${state.tab}-wheel.svg`, xml, 'image/svg+xml');
});

function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg || 'Copied to clipboard');
  } catch {
    toast('Copy failed — clipboard unavailable');
  }
}

// ---------------------------------------------------------------------------
// Tooltip + toast + misc
// ---------------------------------------------------------------------------

const tooltipEl = $('#tooltip');
function showTooltip(e, text) {
  tooltipEl.textContent = text;
  tooltipEl.hidden = false;
  const pad = 14;
  const x = Math.min(e.clientX + pad, innerWidth - tooltipEl.offsetWidth - pad);
  const y = Math.min(e.clientY + pad, innerHeight - tooltipEl.offsetHeight - pad);
  tooltipEl.style.left = `${x}px`;
  tooltipEl.style.top = `${y}px`;
}
function hideTooltip() { tooltipEl.hidden = true; }

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
