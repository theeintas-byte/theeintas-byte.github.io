// Diaries front-end — plain JS single-page app.
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const state = { status: { authed: false }, posts: [], filter: 'all', tag: null, q: '' };

// ---------- utils ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = iso => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const words = s => (s || '').trim().split(/\s+/).filter(Boolean).length;
const readMin = s => Math.max(1, Math.round(words(s) / 220));
const sign = (n, suf = '%') => n == null ? '—' : `${n > 0 ? '+' : ''}${n}${suf}`;
const cls = n => n == null ? '' : n >= 0 ? 'pos' : 'neg';
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}
// ---------- GitHub storage ----------
// Posts live in data/posts.json in the repo. Readers fetch the published file;
// the owner writes through the GitHub API with a personal access key kept in this browser only.
const GH = { owner: 'theeintas-byte', repo: 'theeintas-byte.github.io', branch: 'main', file: 'data/posts.json' };
const TOKEN_KEY = 'diaries-gh-token';
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
const setToken = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { } };
async function gh(path, opts = {}) {
  return fetch(`https://api.github.com/repos/${GH.owner}/${GH.repo}${path}`, {
    ...opts,
    headers: { Authorization: 'Bearer ' + getToken(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...opts.headers },
  });
}
const bytesToB64 = bytes => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const toB64 = s => bytesToB64(new TextEncoder().encode(s));
const fromB64 = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, '')), c => c.charCodeAt(0)));
const byNewest = list => list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const store = {
  sha: null,
  async load() {
    if (!state.status.authed) {
      const r = await fetch('data/posts.json?t=' + Date.now());
      return r.ok ? r.json() : [];
    }
    const path = `/contents/${GH.file}?ref=${GH.branch}`;
    const r = await gh(path);
    if (r.status === 404) { this.sha = null; return []; }
    if (!r.ok) throw new Error('GitHub said ' + r.status);
    const d = await r.json(); this.sha = d.sha;
    if (d.content) return JSON.parse(fromB64(d.content));
    const raw = await gh(path, { headers: { Accept: 'application/vnd.github.raw+json' } }); // files over 1 MB
    return JSON.parse(await raw.text());
  },
  // Re-reads the latest file, applies the change, writes it back; retries if it changed meanwhile.
  async save(change, message) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const next = change(await this.load());
      const r = await gh(`/contents/${GH.file}`, {
        method: 'PUT',
        body: JSON.stringify({ message, branch: GH.branch, sha: this.sha || undefined, content: toB64(JSON.stringify(next, null, 2) + '\n') }),
      });
      if (r.ok) { this.sha = (await r.json()).content.sha; state.posts = byNewest(next); return; }
      if (r.status === 409 || r.status === 422) continue;
      const e = await r.json().catch(() => ({}));
      throw new Error(r.status === 401 ? 'Your GitHub key expired or is wrong. Log in again.' : (e.message || 'GitHub said ' + r.status));
    }
    throw new Error('Could not save after 3 tries, try again');
  },
  async upload(file) {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[file.type];
    if (!ext) throw new Error('Only png, jpg, gif, webp images');
    if (file.size > 20 * 1024 * 1024) throw new Error('Image is over 20 MB');
    const name = `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const r = await gh('/contents/' + name, {
      method: 'PUT',
      body: JSON.stringify({ message: 'Add image', branch: GH.branch, content: bytesToB64(new Uint8Array(await file.arrayBuffer())) }),
    });
    if (!r.ok) throw new Error('GitHub said ' + r.status);
    return name;
  },
};

const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
const str = (v, max = 200) => (typeof v === 'string' ? v : '').slice(0, max).trim();
function cleanPost(input, existing = {}) {
  const type = ['backtest', 'optimization'].includes(input.type) ? input.type : 'diary';
  const p = {
    id: existing.id || Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join(''),
    type, title: str(input.title) || 'Untitled', body: input.body || '',
    tags: (input.tags || []).map(t => str(t, 40).toLowerCase()).filter(Boolean).slice(0, 20),
    mood: str(input.mood, 40),
    createdAt: existing.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  if (type !== 'diary') {
    const b = input.backtest || {};
    p.backtest = {
      strategy: str(b.strategy), symbol: str(b.symbol), timeframe: str(b.timeframe),
      periodStart: str(b.periodStart, 20), periodEnd: str(b.periodEnd, 20),
      trades: num(b.trades), winRate: num(b.winRate), profitFactor: num(b.profitFactor),
      netReturn: num(b.netReturn), maxDrawdown: num(b.maxDrawdown), sharpe: num(b.sharpe),
      verdict: ['promising', 'meh', 'failed'].includes(b.verdict) ? b.verdict : '',
      equity: (b.equity || []).map(Number).filter(n => isFinite(n)).slice(0, 5000),
    };
    if (type === 'optimization') Object.assign(p.backtest, {
      paramsTested: str(b.paramsTested, 500), bestParams: str(b.bestParams, 300), runs: num(b.runs),
    });
  }
  return p;
}

// ---------- markdown (small, safe) ----------
function safeUrl(u) {
  u = u.replace(/&amp;/g, '&').trim();
  if (/^(https?:|\/|#|\.\/|mailto:)/i.test(u) || !/^[a-z]+:/i.test(u)) return esc(u);
  return '#';
}
function inline(t) {
  const codes = [];
  t = esc(t).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  t = t
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => `<img alt="${a}" src="${safeUrl(u)}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) => `<a href="${safeUrl(u)}" target="_blank" rel="noopener">${a}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (_, p, u) => `${p}<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}
function md(src) {
  const L = (src || '').replace(/\r/g, '').split('\n');
  const out = []; let i = 0;
  const isBlock = l => /^(```|#{1,6}\s|>|\s*[-*+]\s|\s*\d+\.\s|(-{3,}|\*{3,})\s*$)/.test(l);
  while (i < L.length) {
    const l = L[i];
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < L.length && !/^```/.test(L[i])) buf.push(L[i++]);
      i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    let m;
    if ((m = l.match(/^(#{1,6})\s+(.*)/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^>/.test(l)) {
      const buf = []; while (i < L.length && /^>/.test(L[i])) buf.push(L[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${md(buf.join('\n'))}</blockquote>`); continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items = [];
      while (i < L.length && /^\s*([-*+]|\d+\.)\s+/.test(L[i])) items.push(L[i++].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
      const lis = items.map(it => {
        const t = it.match(/^\[( |x)\]\s+(.*)/i);
        return t ? `<li class="task"><input type="checkbox" disabled ${t[1] !== ' ' ? 'checked' : ''}>${inline(t[2])}</li>` : `<li>${inline(it)}</li>`;
      }).join('');
      out.push(ordered ? `<ol>${lis}</ol>` : `<ul>${lis}</ul>`); continue;
    }
    if (l.includes('|') && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || '')) {
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const head = cells(l); i += 2; const rows = [];
      while (i < L.length && L[i].includes('|') && L[i].trim()) rows.push(cells(L[i++]));
      out.push(`<table><thead><tr>${head.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (!l.trim()) { i++; continue; }
    const buf = [];
    while (i < L.length && L[i].trim() && !isBlock(L[i]) && !(L[i].includes('|') && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || ''))) buf.push(L[i++]);
    out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
}
const plain = s => (s || '').replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|]/g, '').replace(/\s+/g, ' ').trim();

// ---------- equity chart ----------
function equityChart(vals, { w = 600, h = 180, mini = false } = {}) {
  if (!vals || vals.length < 2) return '';
  const min = Math.min(...vals), max = Math.max(...vals), r = max - min || 1;
  const pad = mini ? 2 : 6;
  const pts = vals.map((v, i) => [pad + i / (vals.length - 1) * (w - pad * 2), pad + (1 - (v - min) / r) * (h - pad * 2)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const up = vals[vals.length - 1] >= vals[0];
  const c = up ? '#15803d' : '#b91c1c';
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${mini ? 54 : h}" preserveAspectRatio="none" role="img" aria-label="Equity curve">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line}L${pts.at(-1)[0]},${h}L${pts[0][0]},${h}Z" fill="url(#${id})"/>
    <path d="${line}" fill="none" stroke="${c}" stroke-width="${mini ? 1.6 : 2}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
  </svg>`;
}
function maxDD(vals) {
  let peak = -Infinity, dd = 0;
  for (const v of vals) { peak = Math.max(peak, v); if (peak > 0) dd = Math.min(dd, (v - peak) / peak * 100); }
  return +dd.toFixed(2);
}

// ---------- nav ----------
function renderNav() {
  const s = state.status;
  document.title = s.siteTitle || 'Diaries';
  $('#navLinks').innerHTML = s.authed
    ? `<a href="#/">Home</a><a href="#/settings">Settings</a><a href="#/new" class="btn primary sm">+ New entry</a>`
    : `<a href="#/">Home</a><a href="#/login">Log in</a>`;
}

// ---------- home ----------
function heatmap(posts) {
  const counts = {};
  posts.forEach(p => { const d = p.createdAt.slice(0, 10); counts[d] = (counts[d] || 0) + 1; });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - (7 * 26 - 1) - today.getDay());
  let cells = '';
  for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
    const key = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const n = counts[key] || 0;
    cells += `<i class="${n >= 3 ? 'l3' : n === 2 ? 'l2' : n ? 'l1' : ''}" title="${key}: ${n} entr${n === 1 ? 'y' : 'ies'}"></i>`;
  }
  return cells;
}
function streak(posts) {
  const days = new Set(posts.map(p => new Date(p.createdAt).toDateString()));
  let n = 0; const d = new Date();
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
  while (days.has(d.toDateString())) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const TYPE_NAME = { backtest: 'Backtest', optimization: 'Optimization', diary: 'Note' };
const typeBadge = p => `<span class="badge ${p.type}">${TYPE_NAME[p.type] || 'Note'}</span>`;
function btCard(p) {
  const b = p.backtest || {};
  return `<a class="card glass" href="#/post/${p.id}">
    <div class="meta">${typeBadge(p)}${b.verdict ? `<span class="badge ${b.verdict}">${b.verdict}</span>` : ''}<span>${fmtDate(p.createdAt)}</span></div>
    <h3>${esc(p.title)}</h3>
    ${[b.symbol, b.timeframe, b.strategy].some(Boolean) ? `<div class="meta">${[b.symbol, b.timeframe, b.strategy].filter(Boolean).map(esc).join(' · ')}</div>` : ''}
    ${b.bestParams ? `<div class="meta">Best settings: <b style="color:var(--text)">${esc(b.bestParams)}</b></div>` : ''}
    ${b.equity?.length > 1 ? `<div class="spark">${equityChart(b.equity, { w: 300, h: 54, mini: true })}</div>` : ''}
    <div class="mini">
      <span>Return<b class="${cls(b.netReturn)}">${sign(b.netReturn)}</b></span>
      <span>Win rate<b>${b.winRate != null ? b.winRate + '%' : '—'}</b></span>
      <span>Drawdown<b>${b.maxDrawdown != null ? '-' + Math.abs(b.maxDrawdown) + '%' : '—'}</b></span>
    </div>
    <span class="more">Read results →</span>
  </a>`;
}
function diaryRow(p) {
  return `<a class="row-item" href="#/post/${p.id}">
    <time datetime="${p.createdAt}">${fmtDate(p.createdAt)}</time>
    <div><h3>${esc(p.title)}</h3><p>${esc(plain(p.body).slice(0, 240)) || '&nbsp;'}</p></div>
  </a>`;
}
function renderHome() {
  const all = state.posts;
  const bts = all.filter(p => p.type === 'backtest');
  const wr = bts.filter(p => p.backtest.winRate != null);
  const avgWR = wr.length ? (wr.reduce((a, p) => a + p.backtest.winRate, 0) / wr.length).toFixed(1) + '%' : '—';
  const tags = [...new Set(all.flatMap(p => p.tags))].sort();

  app.innerHTML = `
  <section class="hero">
    <div>
      <span class="eyebrow">Trading journal</span>
      <h1>Backtests, results <em>&amp; notes.</em></h1>
      <p class="lede">Every strategy I test from my old laptop, and what I learned from it.</p>
      ${state.status.authed ? `<div class="hero-actions">
        <a class="btn primary" href="#/new?type=backtest">Add a backtest</a>
        <a class="btn" href="#/new?type=optimization">Add an optimization</a>
      </div>` : ''}
    </div>
  </section>
  <div class="toolbar">
    <div class="tabs" id="tabs" role="group" aria-label="Show">
      ${[['all', 'Everything'], ['backtest', 'Backtest'], ['optimization', 'Optimization']].map(([f, t]) => `<button data-f="${f}" class="${state.filter === f ? 'on' : ''}" aria-pressed="${state.filter === f}">${t}</button>`).join('')}
    </div>
    <label class="search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="q" placeholder="Search" value="${esc(state.q)}" aria-label="Search entries"></label>
  </div>
  ${tags.length ? `<div class="chips">${tags.map(t => `<button class="chip ${state.tag === t ? 'on' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  <div id="list"></div>`;

  const drawList = () => {
    const q = state.q.toLowerCase();
    const list = all.filter(p =>
      (!state.tag || p.tags.includes(state.tag)) &&
      (!q || (p.title + ' ' + p.body + ' ' + p.tags.join(' ') + ' ' + JSON.stringify(p.backtest || {})).toLowerCase().includes(q)));
    const B = list.filter(p => p.type === 'backtest'), O = list.filter(p => p.type === 'optimization'), D = list.filter(p => p.type === 'diary');
    const f = state.filter;
    let html = '';
    if ((f === 'all' || f === 'backtest') && B.length) html += `<section class="section"><div class="section-head"><h2>Backtest</h2><p>${B.length} tested</p></div><div class="grid">${B.map(btCard).join('')}</div></section>`;
    if ((f === 'all' || f === 'optimization') && O.length) html += `<section class="section"><div class="section-head"><h2>Optimization</h2><p>${O.length} optimized</p></div><div class="grid">${O.map(btCard).join('')}</div></section>`;
    if (f === 'all' && D.length) html += `<section class="section"><div class="section-head"><h2>Notes</h2><p>${D.length} entr${D.length === 1 ? 'y' : 'ies'}</p></div><div class="rows">${D.map(diaryRow).join('')}</div></section>`;
    $('#list').innerHTML = html || `<div class="section empty">
      <h3>${all.length ? 'Nothing found' : 'Nothing here yet'}</h3>
      <p>${all.length ? 'Try a different word, or tap “Everything”.' : state.status.authed ? 'Add your first backtest or optimization.' : 'Check back soon.'}</p>
      ${!all.length && state.status.authed ? '<a class="btn primary" href="#/new?type=backtest">Add a backtest</a>' : ''}</div>`;
  };
  drawList();
  $('#tabs').onclick = e => { const f = e.target.dataset.f; if (!f) return; state.filter = f; renderHome(); };
  $('#q').oninput = e => { state.q = e.target.value; drawList(); };
  app.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { state.tag = state.tag === b.dataset.tag ? null : b.dataset.tag; renderHome(); });
}

// ---------- single post ----------
async function renderPost(id) {
  const p = state.posts.find(x => x.id === id);
  if (!p) { app.innerHTML = `<div class="empty glass"><h3>Entry not found</h3><a class="btn" href="#/">Back home</a></div>`; return; }
  const b = p.backtest;
  const metric = (k, v, c = '') => `<div><div class="k">${k}</div><div class="v ${c}">${v}</div></div>`;
  app.innerHTML = `<article class="post fade-in">
    <a class="back" href="#/">← Back to all entries</a>
    <header class="post-head">
      <div class="meta">
        ${typeBadge(p)}
        ${p.draft ? '<span class="badge draft">Draft</span>' : ''}
        ${b?.verdict ? `<span class="badge ${b.verdict}">${b.verdict}</span>` : ''}
      </div>
      <h1>${esc(p.title)}</h1>
      <div class="meta">
        <span>${fmtDate(p.createdAt)}</span><span>·</span><span>${readMin(p.body)} min read</span>
        ${p.mood ? `<span>·</span><span>Mood: ${esc(p.mood)}</span>` : ''}
        ${p.tags.map(t => `<a class="chip" href="#/" data-tag="${esc(t)}">#${esc(t)}</a>`).join('')}
      </div>
      ${state.status.authed ? `<div class="post-actions"><a class="btn sm" href="#/edit/${p.id}">Edit</a><button class="btn sm danger" id="del">Delete</button></div>` : ''}
    </header>
    ${b ? `
      <div class="bt-info">
        ${b.strategy ? `<span>Strategy <b>${esc(b.strategy)}</b></span>` : ''}
        ${b.symbol ? `<span>Market <b>${esc(b.symbol)}</b></span>` : ''}
        ${b.timeframe ? `<span>Timeframe <b>${esc(b.timeframe)}</b></span>` : ''}
        ${b.periodStart || b.periodEnd ? `<span>Period <b>${esc(b.periodStart || '?')} → ${esc(b.periodEnd || '?')}</b></span>` : ''}
        ${b.runs != null ? `<span>Combinations tested <b>${b.runs.toLocaleString()}</b></span>` : ''}
        ${b.paramsTested ? `<span>Parameters tested <b>${esc(b.paramsTested)}</b></span>` : ''}
        ${b.bestParams ? `<span>Best settings <b>${esc(b.bestParams)}</b></span>` : ''}
      </div>
      <div class="bt-grid">
        ${metric('Net return', sign(b.netReturn), cls(b.netReturn))}
        ${metric('Win rate', b.winRate != null ? b.winRate + '%' : '—')}
        ${metric('Profit factor', b.profitFactor ?? '—', b.profitFactor == null ? '' : b.profitFactor >= 1 ? 'pos' : 'neg')}
        ${metric('Max drawdown', b.maxDrawdown != null ? '-' + Math.abs(b.maxDrawdown) + '%' : '—', 'neg')}
        ${metric('Trades', b.trades ?? '—')}
        ${metric('Sharpe', b.sharpe ?? '—')}
        ${metric('Start equity', b.equity?.length ? b.equity[0].toLocaleString() : '—')}
        ${metric('End equity', b.equity?.length ? b.equity.at(-1).toLocaleString() : '—', b.equity?.length ? cls(b.equity.at(-1) - b.equity[0]) : '')}
      </div>
      ${b.equity?.length > 1 ? `<div class="equity glass"><div class="k"><span>Equity curve</span><span>${b.equity.length} points · DD from curve ${maxDD(b.equity)}%</span></div>${equityChart(b.equity)}</div>` : ''}
    ` : ''}
    <div class="prose">${md(p.body)}</div>
  </article>`;
  window.scrollTo(0, 0);
  const del = $('#del');
  if (del) del.onclick = async () => {
    if (!confirm('Delete this entry? (It stays in the GitHub history.)')) return;
    try { await store.save(ps => ps.filter(x => x.id !== p.id), 'Delete: ' + p.title); }
    catch (err) { toast('Could not delete: ' + err.message); return; }
    toast('Entry deleted'); location.hash = '#/';
  };
  app.querySelectorAll('[data-tag]').forEach(a => a.onclick = () => { state.tag = a.dataset.tag; });
}

// ---------- editor ----------
async function renderEditor(id, params) {
  if (!state.status.authed) { location.hash = '#/login'; return; }
  let p = { type: params.get('type') === 'optimization' ? 'optimization' : 'backtest', title: '', body: '', tags: [], mood: '', draft: false, backtest: {} };
  const draftKey = 'diaries-draft-' + (id || 'new');
  if (id) { p = state.posts.find(x => x.id === id); if (!p) { location.hash = '#/'; return; } }
  else { try { const saved = JSON.parse(localStorage.getItem(draftKey)); if (saved && confirm('You have an unsaved draft. Restore it?')) p = saved; else localStorage.removeItem(draftKey); } catch { } }
  const b = p.backtest || {};
  const f = (name, label, val, attrs = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;

  app.innerHTML = `<div class="editor fade-in">
    <div class="editor-top">
      <h2>${id ? 'Edit entry' : 'New entry'}</h2>
      <div class="type-pick" id="typePick">
        <button type="button" data-t="backtest">Backtest</button>
        <button type="button" data-t="optimization">Optimization</button>
      </div>
    </div>
    <form id="ed">
      <input class="title-input" name="title" placeholder="Give it a title…" value="${esc(p.title)}" required>
      <div class="row c2">
        ${f('tags', 'Tags (comma separated)', p.tags.join(', '), 'placeholder="e.g. btc, mean-reversion, thoughts"')}
        ${f('mood', 'Mood / vibe', p.mood, 'placeholder="optional — focused, tired, hyped…"')}
      </div>
      <div id="btFields" class="bt-box glass">
        <h4 id="btHead">Backtest results</h4>
        <p class="hint" id="btHint">Fill in what you have — every field is optional.</p>
        <div id="optFields">
          <div class="row c2">
            ${f('paramsTested', 'Parameters tested', b.paramsTested, 'placeholder="Fast EMA 5–20, Slow EMA 20–60"')}
            ${f('bestParams', 'Best settings found', b.bestParams, 'placeholder="Fast 12 / Slow 34"')}
          </div>
          <div class="row c3">${f('runs', 'Combinations tested', b.runs, 'type="number" step="1" placeholder="480"')}</div>
        </div>
        <div class="row c3">
          ${f('strategy', 'Strategy', b.strategy, 'placeholder="EMA cross 9/21"')}
          ${f('symbol', 'Market / symbol', b.symbol, 'placeholder="BTCUSDT"')}
          ${f('timeframe', 'Timeframe', b.timeframe, 'placeholder="4H"')}
        </div>
        <div class="row c3">
          ${f('periodStart', 'Period start', b.periodStart, 'type="date"')}
          ${f('periodEnd', 'Period end', b.periodEnd, 'type="date"')}
          <label class="field"><span>Verdict</span><select name="verdict">
            ${[['', '—'], ['promising', 'Promising'], ['meh', 'Meh'], ['failed', 'Failed']].map(([v, t]) => `<option value="${v}" ${b.verdict === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select></label>
        </div>
        <div class="row c3">
          ${f('netReturn', 'Net return %', b.netReturn, 'type="number" step="any" placeholder="34.2"')}
          ${f('winRate', 'Win rate %', b.winRate, 'type="number" step="any" placeholder="56"')}
          ${f('profitFactor', 'Profit factor', b.profitFactor, 'type="number" step="any" placeholder="1.6"')}
        </div>
        <div class="row c3">
          ${f('maxDrawdown', 'Max drawdown %', b.maxDrawdown, 'type="number" step="any" placeholder="12.5"')}
          ${f('trades', 'Total trades', b.trades, 'type="number" step="1" placeholder="214"')}
          ${f('sharpe', 'Sharpe ratio', b.sharpe, 'type="number" step="any" placeholder="1.3"')}
        </div>
        <label class="field"><span>Equity curve (optional) — paste balances separated by commas, spaces or new lines</span>
          <textarea name="equity" rows="3" placeholder="10000, 10250, 10180, 10600, 11020 …" style="font-family:var(--mono);font-size:13px">${esc((b.equity || []).join(', '))}</textarea></label>
      </div>
      <div class="write-wrap glass">
        <div class="md-bar" id="mdBar">
          <button type="button" data-md="**|**" title="Ctrl+B">Bold</button>
          <button type="button" data-md="*|*" title="Ctrl+I"><i>Italic</i></button>
          <button type="button" data-md="## |">Heading</button>
          <button type="button" data-md="- |">List</button>
          <button type="button" data-md="- [ ] |">Checklist</button>
          <button type="button" data-md="> |">Quote</button>
          <button type="button" data-md="[|](https://)">Link</button>
          <button type="button" data-md="table">Table</button>
          <button type="button" id="imgBtn" title="Or paste a screenshot straight into the text">Add picture</button>
          <span class="sep"></span>
          <button type="button" id="prevBtn">Preview</button>
          <span class="count" id="count"></span>
        </div>
        <textarea name="body" id="body" placeholder="Write as much as you want. Markdown works. Paste screenshots straight in.">${esc(p.body)}</textarea>
        <div class="preview prose" id="preview" hidden></div>
      </div>
      <input type="file" id="file" accept="image/*" hidden>
      <div class="editor-bottom">
        <span class="check">Publishing makes it public. The site updates in about a minute.</span>
        <div style="display:flex;gap:8px">
          <a class="btn" href="${id ? '#/post/' + id : '#/'}">Cancel</a>
          <button class="btn primary" type="submit">${id ? 'Save changes' : 'Publish'} <span style="opacity:.6;font-weight:500">Ctrl+S</span></button>
        </div>
      </div>
    </form>
  </div>`;

  const form = $('#ed'), body = $('#body');
  let type = p.type;
  const setType = t => {
    type = t;
    $('#btFields').hidden = t === 'diary';
    $('#optFields').hidden = t !== 'optimization';
    $('#btHead').textContent = t === 'optimization' ? 'Optimization results' : 'Backtest results';
    $('#btHint').textContent = t === 'optimization' ? 'Numbers below are for the best settings. Every field is optional.' : 'Fill in what you have — every field is optional.';
    $('#typePick').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  };
  setType(type);
  $('#typePick').onclick = e => e.target.dataset.t && setType(e.target.dataset.t);

  const collect = () => {
    const d = Object.fromEntries(new FormData(form));
    return {
      type, title: d.title, body: d.body, mood: d.mood,
      tags: d.tags.split(',').map(s => s.trim()).filter(Boolean),
      backtest: type !== 'diary' ? {
        paramsTested: d.paramsTested, bestParams: d.bestParams, runs: d.runs,
        strategy: d.strategy, symbol: d.symbol, timeframe: d.timeframe, periodStart: d.periodStart, periodEnd: d.periodEnd,
        verdict: d.verdict, netReturn: d.netReturn, winRate: d.winRate, profitFactor: d.profitFactor,
        maxDrawdown: d.maxDrawdown, trades: d.trades, sharpe: d.sharpe,
        equity: d.equity.split(/[\s,;]+/).filter(Boolean).map(Number).filter(n => isFinite(n)),
      } : undefined,
    };
  };
  const updCount = () => { $('#count').textContent = `${words(body.value).toLocaleString()} words`; };
  updCount();
  let saveT;
  form.oninput = () => { updCount(); clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(draftKey, JSON.stringify(collect())); } catch { } }, 600); };

  const insert = (before, after = '') => {
    const s = body.selectionStart, e = body.selectionEnd, sel = body.value.slice(s, e);
    body.setRangeText(before + sel + after, s, e, 'end');
    if (!sel) body.selectionStart = body.selectionEnd = s + before.length;
    body.focus(); form.oninput();
  };
  $('#mdBar').onclick = e => {
    const btn = e.target.closest('[data-md]'); if (!btn) return;
    if (btn.dataset.md === 'table') return insert('\n| Metric | Value |\n|---|---|\n| ', ' |  |\n');
    const [a, z] = btn.dataset.md.split('|'); insert(a, z);
  };
  $('#prevBtn').onclick = () => {
    const pv = $('#preview'), on = pv.hidden;
    pv.hidden = !on; body.hidden = on; $('#prevBtn').classList.toggle('on', on);
    $('#prevBtn').textContent = on ? 'Write' : 'Preview';
    if (on) pv.innerHTML = md(body.value) || '<p style="color:var(--dim)">Nothing to preview yet.</p>';
  };

  const upload = async file => {
    if (!file || !file.type.startsWith('image/')) return;
    toast('Uploading image…');
    try {
      const url = await store.upload(file);
      insert(`\n![${file.name || 'screenshot'}](${url})\n`); toast('Image added (shows on the site in ~1 min)');
    } catch (err) { toast('Upload failed: ' + err.message); }
  };
  $('#imgBtn').onclick = () => $('#file').click();
  $('#file').onchange = e => upload(e.target.files[0]);
  body.addEventListener('paste', e => { const it = [...e.clipboardData.items].find(i => i.type.startsWith('image/')); if (it) { e.preventDefault(); upload(it.getAsFile()); } });
  body.addEventListener('drop', e => { const fl = e.dataTransfer.files[0]; if (fl?.type.startsWith('image/')) { e.preventDefault(); upload(fl); } });
  body.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 'b') { e.preventDefault(); insert('**', '**'); }
    if (e.ctrlKey && e.key === 'i') { e.preventDefault(); insert('*', '*'); }
    if (e.key === 'Tab') { e.preventDefault(); insert('  '); }
  });
  form.onkeydown = e => { if (e.ctrlKey && e.key === 's') { e.preventDefault(); form.requestSubmit(); } };

  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const saved = cleanPost(collect(), id ? p : {});
      await store.save(ps => id ? ps.map(x => x.id === id ? saved : x) : [...ps, saved], (id ? 'Edit: ' : 'New post: ') + saved.title);
      try { localStorage.removeItem(draftKey); } catch { }
      toast(id ? 'Saved ✓' : 'Published ✓');
      location.hash = '#/post/' + saved.id;
    } catch (err) { toast('Could not save: ' + err.message); btn.disabled = false; }
  };
  body.focus();
}

// ---------- auth & settings ----------
function renderAuth() {
  if (state.status.authed) { location.hash = '#/'; return; }
  const tokenUrl = `https://github.com/settings/personal-access-tokens/new`;
  app.innerHTML = `<div class="auth glass fade-in" style="max-width:520px">
    <div class="logo">D</div>
    <h2>Log in to write</h2>
    <p>Paste your GitHub access key. It stays in this browser only and lets this page save posts to your repo.</p>
    <form id="auth">
      <input type="password" name="token" placeholder="github_pat_…" autocomplete="off" required autofocus>
      <button class="btn primary" type="submit">Log in</button>
      <div class="err" id="err"></div>
    </form>
    <details style="text-align:left;color:var(--muted);font-size:14px;margin-top:8px">
      <summary style="cursor:pointer;color:var(--text)">How do I get a key?</summary>
      <ol style="padding-left:1.2em;line-height:1.8">
        <li>Open <a href="${tokenUrl}" target="_blank" rel="noopener">GitHub → New fine-grained token</a></li>
        <li>Name it <code>diaries</code>, pick an expiry (e.g. 1 year)</li>
        <li>Repository access → <b>Only select repositories</b> → <code>${GH.repo}</code></li>
        <li>Permissions → Repository → <b>Contents: Read and write</b></li>
        <li>Generate, copy, paste it here</li>
      </ol>
      <p style="margin:0">Use a key on your own devices only. Anyone with it can edit your site.</p>
    </details>
  </div>`;
  $('#auth').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true; $('#err').textContent = '';
    setToken(e.target.token.value.trim());
    if (await checkToken()) { await boot(); location.hash = '#/'; toast('Logged in ✦'); }
    else { setToken(null); $('#err').textContent = 'That key doesn\'t have write access to ' + GH.repo; btn.disabled = false; }
  };
}
function renderSettings() {
  if (!state.status.authed) { location.hash = '#/login'; return; }
  app.innerHTML = `<div class="auth glass fade-in" style="text-align:left;max-width:520px">
    <h2>Settings</h2>
    <p>Your posts are saved in <a href="https://github.com/${GH.owner}/${GH.repo}" target="_blank" rel="noopener">github.com/${GH.owner}/${GH.repo}</a>. Every change is kept in its history.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn" id="backup">⇩ Download backup (JSON)</button>
      <button class="btn danger" id="logout">Log out on this device</button>
    </div>
  </div>`;
  $('#backup').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state.posts, null, 2)], { type: 'application/json' }));
    a.download = 'diaries-backup.json'; a.click();
  };
  $('#logout').onclick = async () => { setToken(null); await boot(); location.hash = '#/'; toast('Logged out'); };
}

// ---------- router ----------
async function checkToken() {
  if (!getToken()) return false;
  try { const r = await gh(''); return r.ok && !!(await r.json()).permissions?.push; } catch { return false; }
}
async function loadPosts() { state.posts = byNewest(await store.load()); }
async function boot() {
  state.status = { siteTitle: 'Diaries', authed: await checkToken() };
  await loadPosts(); renderNav();
}
function route() {
  const [path, qs] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(qs || '');
  const parts = (path || '/').split('/').filter(Boolean);
  if (!parts.length) return renderHome();
  if (parts[0] === 'post') return renderPost(parts[1]);
  if (parts[0] === 'new') return renderEditor(null, params);
  if (parts[0] === 'edit') return renderEditor(parts[1], params);
  if (parts[0] === 'login') return renderAuth();
  if (parts[0] === 'settings') return renderSettings();
  renderHome();
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
boot().then(route).catch(err => { app.innerHTML = `<div class="empty glass"><h3>Can't reach the server</h3><p>${esc(err.message)}</p></div>`; });
