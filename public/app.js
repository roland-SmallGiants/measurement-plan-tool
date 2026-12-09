import { checkEventName, checkParams, resolveProfile, toSnake } from '/naming.js';
import { METHODS, DYNAMIC, defaultMethod, methodOf, attrName, attributeSnippet, dataLayerSnippet } from '/implementation.js';

// ---------- helpers ----------
const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = { to_build: 'To build', live: 'Live', validated: 'Validated', needs_approval: 'Needs approval' };
const STAGES = ['Discover', 'Consider', 'Apply', 'Convert'];
const CONV = { macro: 'Macro conversion', micro: 'Micro conversion' };
const convPill = t => t ? `<span class="pill conv-${esc(t)}">${esc(CONV[t] || t)}</span>` : '';
const CRAWL_LABEL = { queued: 'Starting the crawler…', crawling: 'Crawling the site…', analysing: 'Claude is drafting the plan…', done: 'Ready for review', failed: 'Failed' };
const ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';
const state = { me: null, tax: null, plan: null, filters: { stage: '', status: '', q: '' } };

let pending = 0;
function busy(delta) {
  pending += delta;
  let el = document.getElementById('busy');
  if (!el) {
    el = document.createElement('span');
    el.id = 'busy';
    el.className = 'busy';
    el.setAttribute('role', 'status');
    document.querySelector('.topbar').insertBefore(el, document.getElementById('user'));
  }
  el.textContent = pending > 0 ? 'Saving…' : '';
  document.body.classList.toggle('is-busy', pending > 0);
}

async function api(path, opts = {}) {
  const write = opts.method && opts.method !== 'GET';
  if (write) busy(1);
  try { return await request(path, opts); } finally { if (write) busy(-1); }
}

async function request(path, opts = {}) {
  const o = { ...opts, headers: { ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) } };
  if (o.body && !(o.body instanceof FormData)) o.body = JSON.stringify(o.body);
  const r = await fetch(path, o);
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw Object.assign(new Error(data?.error || r.statusText), { data });
  return data;
}

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 5000 : 2500);
}

const shotUrl = p => p ? '/api/screenshot?path=' + encodeURIComponent(p) : '';
const pill = s => `<span class="pill st-${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const params = e => { try { return JSON.parse(e.params_json || '[]'); } catch { return []; } };
const profileOf = id => state.tax.profiles.find(p => p.profile_id === id);
const resolvedFor = id => resolveProfile(profileOf(id), state.tax.profiles);

function setNav(name) {
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === name));
}

// ---------- router ----------
let pollTimer = null;
async function route() {
  closeDrawer();
  clearTimeout(pollTimer);
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  try {
    if (!state.me) {
      [state.me, state.tax] = await Promise.all([api('/api/me'), api('/api/taxonomy')]);
      document.getElementById('user').textContent = state.me.email;
    }
    if (parts[0] === 'taxonomy') return taxonomyView(parts[1]);
    if (parts[0] === 'new-from-url') return newFromUrlView();
    if (parts[0] === 'crawl' && parts[1]) return crawlView(parts[1]);
    if (parts[0] === 'plan' && parts[1]) {
      await loadPlan(parts[1]);
      if (parts[2] === 'page' && parts[3]) return pageView(parts[3]);
      return planView(parts[2] || 'journey');
    }
    return plansView();
  } catch (e) {
    $app.innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p></div>`;
  }
}
window.addEventListener('hashchange', route);

async function loadPlan(id, force = false) {
  if (!force && state.plan?.plan.plan_id === id) return;
  state.plan = await api('/api/plans/' + id);
}

// ---------- plans list ----------
async function plansView() {
  setNav('plans');
  const plans = await api('/api/plans');
  $app.innerHTML = `
    <div class="row"><h1>Measurement plans</h1><span class="spacer"></span>
      <button class="btn" id="new-plan">+ Empty plan</button>
      <a class="btn primary" href="#/new-from-url">+ New plan from URL</a></div>
    <p class="muted">Every plan follows the taxonomy of its market profile.</p>
    <div class="grid" style="margin-top:16px">
      ${plans.length ? plans.map(p => `
        <a class="card plan-card" href="#/plan/${esc(p.plan_id)}">
          <span class="muted">${esc(p.client)} · ${esc(profileOf(p.profile_id)?.name || p.profile_id)}</span>
          <h2>${esc(p.title)}</h2>
          <span class="muted">${esc(p.version_label || '')} · ${Number(p.event_count)} events · ${Number(p.validated_count)} validated</span>
          <span class="muted">Updated ${new Date(p.updated_at).toLocaleDateString('nl-NL')} by ${esc(p.updated_by)}</span>
        </a>`).join('') : '<div class="card">No plans yet. Start with “New plan”.</div>'}
    </div>`;
  document.getElementById('new-plan').onclick = newPlanDialog;
}

function newPlanDialog() {
  const d = document.createElement('dialog');
  d.innerHTML = `
    <form method="dialog" class="form-grid">
      <h2 class="full">New measurement plan</h2>
      <label class="f full">Title<input name="title" required placeholder="Werken-bij site"></label>
      <label class="f">Client<input name="client" required></label>
      <label class="f">Website<input name="site_url" type="url" placeholder="https://"></label>
      <label class="f full">Market profile (sets taxonomy and naming)
        <select name="profile_id">${state.tax.profiles.filter(p => p.profile_id !== 'core').map(p => `<option value="${esc(p.profile_id)}">${esc(p.name)} · v${p.version}</option>`).join('')}</select></label>
      <div class="row full"><span class="spacer"></span>
        <button class="btn" value="cancel" formnovalidate>Cancel</button>
        <button class="btn primary" value="ok">Create plan</button></div>
    </form>`;
  document.body.appendChild(d);
  d.showModal();
  d.addEventListener('close', async () => {
    const f = new FormData(d.querySelector('form'));
    d.remove();
    if (d.returnValue !== 'ok') return;
    try {
      $app.innerHTML = '<div class="card"><h2>Creating plan…</h2><p class="muted">Setting up the journey and taxonomy. This takes a few seconds.</p></div>';
      const plan = await api('/api/plans', { method: 'POST', body: Object.fromEntries(f) });
      location.hash = '#/plan/' + plan.plan_id;
    } catch (e) { toast('Could not create the plan: ' + e.message, true); plansView(); }
  });
}

// ---------- plan ----------
function planHeader(tab) {
  const { plan, events } = state.plan;
  const c = s => events.filter(e => e.status === s).length;
  const id = esc(plan.plan_id);
  return `
    <div class="row">
      <div>
        <span class="muted">${esc(plan.client)} · ${esc(profileOf(plan.profile_id)?.name || plan.profile_id)} taxonomy v${esc(plan.taxonomy_version)}</span>
        <h1>${esc(plan.title)} <span class="muted" style="font-size:16px;font-weight:600">${esc(plan.version_label)}</span></h1>
      </div>
      <span class="spacer"></span>
      <div class="row no-print">
        <a class="btn" href="/api/plans/${id}/export.csv">Export CSV / Sheet</a>
        <a class="btn" href="/api/plans/${id}/export.gtm.json">GTM spec (JSON)</a>
        <button class="btn" id="gtm-import">GTM container (import)</button>
        <button class="btn" onclick="window.print()">PDF</button>
        <button class="btn primary" id="add-event">+ New event</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><span class="muted">Events in plan</span><b>${events.length}</b></div>
      <div class="stat"><span class="muted">To build</span><b>${c('to_build')}</b></div>
      <div class="stat"><span class="muted">Live, not validated</span><b>${c('live')}</b></div>
      <div class="stat"><span class="muted">Needs approval</span><b>${c('needs_approval')}</b></div>
      <div class="stat bridge"><span class="muted">Validated</span><b>${c('validated')}</b></div>
    </div>
    ${state.plan.crawl ? `<div class="card row no-print" style="margin-bottom:8px;padding:12px 16px">
      <span><b>AI draft</b> · ${state.plan.crawl.status === 'done' ? `${Number(state.plan.crawl.pending)} suggestions to review` : esc(CRAWL_LABEL[state.plan.crawl.status] || state.plan.crawl.status)}</span>
      <span class="spacer"></span><a class="btn" href="#/crawl/${esc(state.plan.crawl.crawl_id)}">Open review</a></div>` : ''}
    <nav class="tabs" aria-label="Plan views">
      <a href="#/plan/${id}/journey" class="${tab === 'journey' ? 'active' : ''}">Journey</a>
      <a href="#/plan/${id}/spec" class="${tab === 'spec' ? 'active' : ''}">Spec sheet</a>
      <a href="#/plan/${id}/kpis" class="${tab === 'kpis' ? 'active' : ''}">KPIs</a>
      <a href="#/plan/${id}/log" class="${tab === 'log' ? 'active' : ''}">Changelog</a>
      <a href="#/plan/${id}/settings" class="${tab === 'settings' ? 'active' : ''}">Settings</a>
    </nav>`;
}

async function planView(tab) {
  setNav('plans');
  let body = '';
  if (tab === 'spec') body = specHtml();
  else if (tab === 'kpis') body = kpiHtml();
  else if (tab === 'log') body = await logHtml();
  else if (tab === 'settings') body = settingsHtml();
  else body = journeyHtml();
  $app.innerHTML = planHeader(tab) + body;
  document.getElementById('add-event').onclick = () => openEventEditor(null, {});
  document.getElementById('gtm-import').onclick = () => {
    const mid = prompt('GA4 measurement ID for this site (leave empty to fill in later in GTM)', 'G-');
    if (mid === null) return;
    const q = /^G-[A-Z0-9]+$/i.test(mid.trim()) ? '?measurement_id=' + encodeURIComponent(mid.trim()) : '';
    location.href = `/api/plans/${state.plan.plan.plan_id}/export.gtm-container.json${q}`;
  };
  bindPlanView(tab);
}

function journeyHtml() {
  const { plan, pages, events } = state.plan;
  const id = esc(plan.plan_id);
  return `<div class="journey">
    ${pages.map((pg, i) => {
      const evs = events.filter(e => e.page_id === pg.page_id);
      return `${i ? `<div class="arrow">${ARROW}</div>` : ''}
      <article class="step">
        <span class="muted">${esc(pg.stage || 'No stage')}</span>
        <a class="thumb" href="#/plan/${id}/page/${esc(pg.page_id)}" aria-label="Open ${esc(pg.name)}">
          ${pg.screenshot_path ? `<img src="${shotUrl(pg.screenshot_path)}" alt="">` : 'Add screenshot'}
          <span class="count">${evs.length} events</span>
        </a>
        <h3>${esc(pg.name)}</h3>
        <span class="muted">${esc(pg.url_pattern)}</span>
        <div>${evs.map(e => `<button class="ev-line" data-ev="${esc(e.event_id)}"><span class="dot ${esc(e.status)}"></span><code>${esc(e.name)}</code></button>`).join('')}</div>
      </article>`;
    }).join('')}
    <button class="add-step no-print" id="add-page">+ Add page</button>
  </div>
  <p class="muted"><span class="dot to_build"></span> To build &nbsp; <span class="dot live"></span> Live &nbsp; <span class="dot validated"></span> Validated &nbsp; <span class="dot needs_approval"></span> Needs approval</p>`;
}

function specHtml() {
  const { pages, events } = state.plan;
  const f = state.filters;
  const pageById = new Map(pages.map(p => [p.page_id, p]));
  const stages = [...new Set(pages.map(p => p.stage).filter(Boolean))];
  const q = f.q.toLowerCase();
  const rows = events
    .filter(e => !f.stage || pageById.get(e.page_id)?.stage === f.stage)
    .filter(e => !f.status || e.status === f.status)
    .filter(e => !q || (e.name + ' ' + e.params_json + ' ' + e.trigger_desc).toLowerCase().includes(q))
    .sort((a, b) => (pageById.get(a.page_id)?.position ?? 99) - (pageById.get(b.page_id)?.position ?? 99));
  return `
    <div class="filters no-print">
      <input class="search" id="q" type="search" placeholder="Search event or parameter" value="${esc(f.q)}" aria-label="Search">
      <button class="chip ${!f.stage ? 'on' : ''}" data-stage="">All steps</button>
      ${stages.map(s => `<button class="chip ${f.stage === s ? 'on' : ''}" data-stage="${esc(s)}">${esc(s)}</button>`).join('')}
      <select id="status-filter" class="chip" aria-label="Status filter">
        <option value="">Status: any</option>
        ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Screenshot</th><th>Event</th><th>Trigger</th><th>Parameters</th><th>KPI</th><th>Conversion</th><th>Implementation</th><th>Owner</th><th>Status</th></tr></thead>
      <tbody>${rows.map(e => {
        const pg = pageById.get(e.page_id);
        return `<tr class="clickable" data-ev="${esc(e.event_id)}" tabindex="0">
          <td>${pg?.screenshot_path ? `<img class="mini-thumb" src="${shotUrl(pg.screenshot_path)}" alt="">` : '<span class="mini-thumb"></span>'}</td>
          <td><code><b>${esc(e.name)}</b></code><div class="muted">${esc(pg?.name || '')}</div></td>
          <td style="max-width:260px">${esc(e.trigger_desc)}</td>
          <td><code class="muted">${esc(params(e).map(p => p.name).join(', '))}</code></td>
          <td>${esc(e.kpi)}</td>
          <td>${convPill(e.conversion_type)}</td>
          <td class="muted">${esc(METHODS[methodOf(e)])}</td>
          <td class="muted">${esc(e.owner)}</td>
          <td>${pill(e.status)}</td></tr>`;
      }).join('') || '<tr><td colspan="9" class="muted">No events match.</td></tr>'}</tbody>
    </table></div>`;
}

function kpiHtml() {
  const { pages, events } = state.plan;
  const pageById = new Map(pages.map(p => [p.page_id, p]));
  const section = (type, title, intro) => {
    const list = events.filter(e => e.conversion_type === type);
    return `<section class="card" style="margin-bottom:16px">
      <div class="row"><h2>${title}</h2><span class="pill conv-${type}">${list.length}</span></div>
      <p class="muted" style="margin:4px 0 12px">${intro}</p>
      ${list.length ? `<div class="table-wrap" style="border:1px solid var(--hairline)"><table style="min-width:700px">
        <thead><tr><th>Event</th><th>KPI</th><th>Page</th><th>Business question</th><th>Status</th></tr></thead>
        <tbody>${list.map(e => `<tr class="clickable" data-ev="${esc(e.event_id)}" tabindex="0">
          <td><code><b>${esc(e.name)}</b></code></td><td>${esc(e.kpi) || '<span class="muted">No KPI yet</span>'}</td>
          <td class="muted">${esc(pageById.get(e.page_id)?.name || '')}</td><td>${esc(e.business_question)}</td><td>${pill(e.status)}</td></tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted">None yet. Open an event and set Conversion.</p>'}
    </section>`;
  };
  const other = events.filter(e => !e.conversion_type && e.kpi);
  return section('macro', 'Macro conversions', 'The business goals themselves, e.g. a submitted application or lead. Marked as key events in GA4.')
    + section('micro', 'Micro conversions', 'Meaningful steps towards a macro conversion, e.g. starting an application, using filters, a download or click to call.')
    + (other.length ? `<section class="card"><h2>Other KPIs</h2><p class="muted" style="margin:4px 0 12px">Events with a KPI that are not a conversion.</p>
      ${other.map(e => `<button class="ev-line" data-ev="${esc(e.event_id)}"><code>${esc(e.name)}</code> <span class="muted">· ${esc(e.kpi)}</span></button>`).join('')}</section>` : '');
}

async function logHtml() {
  const rows = await api(`/api/plans/${state.plan.plan.plan_id}/changelog`);
  return `<div class="table-wrap"><table>
    <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${new Date(r.ts).toLocaleString('nl-NL')}</td><td>${esc(r.user_email)}</td>
      <td>${esc(r.entity)} ${esc(r.action)}</td><td><code class="muted">${esc((r.payload_json || '').slice(0, 160))}</code></td></tr>`).join('')}</tbody>
  </table></div>`;
}

function settingsHtml() {
  const p = state.plan.plan;
  return `<form class="card form-grid" id="plan-settings" style="max-width:760px">
    <label class="f full">Title<input name="title" value="${esc(p.title)}"></label>
    <label class="f">Client<input name="client" value="${esc(p.client)}"></label>
    <label class="f">Website<input name="site_url" value="${esc(p.site_url)}"></label>
    <label class="f">Version label<input name="version_label" value="${esc(p.version_label)}"></label>
    <label class="f">Status<select name="status">${['draft', 'in_review', 'approved'].map(s => `<option ${p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <div class="row full"><button class="btn danger" type="button" id="del-plan">Delete plan</button><span class="spacer"></span><button class="btn primary">Save</button></div>
  </form>`;
}

function bindPlanView(tab) {
  const id = state.plan.plan.plan_id;
  $app.querySelectorAll('[data-ev]').forEach(el => {
    const open = () => openEventEditor(state.plan.events.find(e => e.event_id === el.dataset.ev));
    el.addEventListener('click', open);
    el.addEventListener('keydown', k => { if (k.key === 'Enter') open(); });
  });
  if (tab === 'journey') {
    document.getElementById('add-page').onclick = async () => {
      const name = prompt('Page name (e.g. Vacancy detail)');
      if (!name) return;
      const stage = prompt('Journey stage', STAGES[1]) || '';
      await api(`/api/plans/${id}/pages`, { method: 'POST', body: { name, stage, position: state.plan.pages.length } });
      await loadPlan(id, true); planView('journey');
    };
  }
  if (tab === 'spec') {
    const q = document.getElementById('q');
    q.oninput = () => { state.filters.q = q.value; const pos = q.selectionStart; planView('spec').then(() => { const n = document.getElementById('q'); n.focus(); n.setSelectionRange(pos, pos); }); };
    $app.querySelectorAll('[data-stage]').forEach(b => b.onclick = () => { state.filters.stage = b.dataset.stage; planView('spec'); });
    document.getElementById('status-filter').onchange = e => { state.filters.status = e.target.value; planView('spec'); };
  }
  if (tab === 'settings') {
    const form = document.getElementById('plan-settings');
    form.onsubmit = async e => {
      e.preventDefault();
      await api('/api/plans/' + id, { method: 'PATCH', body: Object.fromEntries(new FormData(form)) });
      await loadPlan(id, true); toast('Saved'); planView('settings');
    };
    document.getElementById('del-plan').onclick = async () => {
      if (!confirm('Delete this plan? It stays in BigQuery as deleted.')) return;
      await api('/api/plans/' + id, { method: 'DELETE' });
      state.plan = null; location.hash = '#/';
    };
  }
}

// ---------- page with screenshot + pins ----------
function pageView(pageId) {
  setNav('plans');
  const { plan, pages, events } = state.plan;
  const pg = pages.find(p => p.page_id === pageId);
  if (!pg) { $app.innerHTML = '<div class="card">Page not found.</div>'; return; }
  const evs = events.filter(e => e.page_id === pageId);
  $app.innerHTML = `
    <a class="muted" href="#/plan/${esc(plan.plan_id)}">← ${esc(plan.title)}</a>
    <div class="row" style="margin:8px 0 16px"><h1>${esc(pg.name)}</h1><span class="muted">${esc(pg.url_pattern)} · ${esc(pg.stage)}</span>
      <span class="spacer"></span><span class="muted">Click on the screenshot to add an event at that spot.</span></div>
    <div class="page-layout">
      <div class="shot" id="shot">
        ${pg.screenshot_path ? `<img id="shot-img" src="${shotUrl(pg.screenshot_path)}" alt="Screenshot of ${esc(pg.name)}">` : '<div class="empty">No screenshot yet. Upload one on the right.</div>'}
        ${evs.filter(e => e.pin_x !== null && e.pin_x !== undefined).map((e, i) => `<button class="pin" style="left:${Number(e.pin_x) * 100}%;top:${Number(e.pin_y) * 100}%" data-ev="${esc(e.event_id)}" aria-label="${esc(e.name)}">${i + 1}</button>`).join('')}
      </div>
      <aside class="side">
        <form class="card form-grid" id="page-form">
          <label class="f full">Page name<input name="name" value="${esc(pg.name)}"></label>
          <label class="f">URL pattern<input name="url_pattern" value="${esc(pg.url_pattern)}"></label>
          <label class="f">Journey stage<input name="stage" list="stages" value="${esc(pg.stage)}"></label>
          <datalist id="stages">${STAGES.map(s => `<option value="${s}">`).join('')}</datalist>
          <label class="f">Order<input name="position" type="number" value="${esc(pg.position)}"></label>
          <label class="f">Screenshot<input type="file" id="shot-file" accept="image/png,image/jpeg,image/webp"></label>
          <div class="row full"><button type="button" class="btn danger" id="del-page">Delete page</button><span class="spacer"></span><button class="btn primary">Save page</button></div>
        </form>
        <div class="card"><h3>Events on this page</h3>
          ${evs.map(e => `<button class="ev-line" data-ev="${esc(e.event_id)}"><span class="dot ${esc(e.status)}"></span><code>${esc(e.name)}</code></button>`).join('') || '<p class="muted">None yet.</p>'}
          <button class="btn" id="add-ev-page" style="margin-top:10px">+ Event without pin</button>
        </div>
      </aside>
    </div>`;

  $app.querySelectorAll('[data-ev]').forEach(el => el.onclick = ev => { ev.stopPropagation(); openEventEditor(events.find(e => e.event_id === el.dataset.ev)); });
  const img = document.getElementById('shot-img');
  if (img) img.onclick = ev => {
    const r = img.getBoundingClientRect();
    openEventEditor(null, { page_id: pageId, pin_x: +((ev.clientX - r.left) / r.width).toFixed(4), pin_y: +((ev.clientY - r.top) / r.height).toFixed(4) });
  };
  document.getElementById('add-ev-page').onclick = () => openEventEditor(null, { page_id: pageId });
  const form = document.getElementById('page-form');
  form.onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.position = Number(body.position);
    body.plan_id = plan.plan_id;
    await api('/api/pages/' + pageId, { method: 'PATCH', body });
    await loadPlan(plan.plan_id, true); toast('Page saved'); pageView(pageId);
  };
  document.getElementById('shot-file').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    toast('Uploading…');
    try {
      await api(`/api/pages/${pageId}/screenshot`, { method: 'POST', body: fd });
      await loadPlan(plan.plan_id, true); pageView(pageId);
    } catch (err) { toast(err.message, true); }
  };
  document.getElementById('del-page').onclick = async () => {
    if (evs.length && !confirm(`This page has ${evs.length} events. They keep existing without a page. Delete the page?`)) return;
    await api('/api/pages/' + pageId, { method: 'DELETE' });
    await loadPlan(plan.plan_id, true); location.hash = '#/plan/' + plan.plan_id;
  };
}

// ---------- event editor ----------
function closeDrawer() { $overlay.innerHTML = ''; }

function openEventEditor(ev, defaults = {}) {
  const { plan, pages } = state.plan;
  const r = resolvedFor(plan.profile_id);
  const verbs = state.tax.verbs;
  const e = ev || { name: '', status: 'to_build', trigger_desc: '', business_question: '', kpi: '', owner: '', destinations: 'GA4, BigQuery', notes: '', ...defaults };
  let plist = ev ? params(ev) : [];
  const suggestions = [...r.objects.values()].flatMap(o => o.actions.map(a => `${o.name}_${a}`));

  $overlay.innerHTML = `
    <div class="drawer-back" id="back"></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Event">
      <div class="row"><h2>${ev ? 'Edit event' : 'New event'}</h2><span class="spacer"></span><button class="btn ghost" id="close">Close</button></div>
      <form id="ev-form" class="form-grid">
        <label class="f full">Event name (object_action)
          <input name="name" list="ev-sugg" value="${esc(e.name)}" autocomplete="off" required></label>
        <datalist id="ev-sugg">${suggestions.map(s => `<option value="${s}">`).join('')}</datalist>
        <div class="full check-box" id="name-check"></div>
        <label class="f">Page<select name="page_id"><option value="">—</option>${pages.map(p => `<option value="${esc(p.page_id)}" ${p.page_id === e.page_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label class="f">Status<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${e.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="f full">Trigger<textarea name="trigger_desc">${esc(e.trigger_desc)}</textarea></label>
        <label class="f full">Business question<input name="business_question" value="${esc(e.business_question)}"></label>
        <label class="f">KPI<input name="kpi" value="${esc(e.kpi)}"></label>
        <label class="f">Conversion<select name="conversion_type">
          <option value="" ${!e.conversion_type ? 'selected' : ''}>Not a conversion</option>
          <option value="micro" ${e.conversion_type === 'micro' ? 'selected' : ''}>Micro conversion</option>
          <option value="macro" ${e.conversion_type === 'macro' ? 'selected' : ''}>Macro conversion (key event)</option></select></label>
        <label class="f">Owner<input name="owner" value="${esc(e.owner)}"></label>
        <label class="f">Destinations<input name="destinations" value="${esc(e.destinations)}"></label>
        <section class="full dev-block">
          <label class="f">1. Implementation for developers<select name="implementation" id="impl">
            ${Object.entries(METHODS).map(([k, v]) => `<option value="${k}" ${methodOf(e) === k ? 'selected' : ''}>${v}${k === 'data_attribute' ? ' (preferred for clicks)' : ''}</option>`).join('')}</select></label>
          <div class="row"><h3>2. Fields</h3><span class="spacer"></span><button type="button" class="btn" id="add-param">+ Field</button></div>
          <p class="muted" id="fields-hint" style="margin:0"></p>
          <table class="params-table"><thead><tr><th>Parameter</th><th id="key-col">Attribute</th><th>Value</th><th></th></tr></thead><tbody id="params"></tbody></table>
          <datalist id="param-sugg">${[...r.params.values()].map(p => `<option value="${esc(p.name)}">${esc(p.type)}${p.values ? ': ' + esc(p.values.join(' | ')) : ''}</option>`).join('')}</datalist>
          <div id="param-issues"></div>
          <h3>3. Code for developers</h3>
          <div class="impl-box" id="impl-box"></div>
        </section>
        <label class="f full">Notes<textarea name="notes">${esc(e.notes)}</textarea></label>
        <div class="row full">${ev ? '<button type="button" class="btn danger" id="del-ev">Delete</button>' : ''}<span class="spacer"></span><button class="btn primary">Save event</button></div>
      </form>
    </aside>`;

  const form = document.getElementById('ev-form');
  const nameIn = form.elements.name;

  const valueOptions = name => {
    const def = r.params.get(toSnake(name));
    return [...(def?.values || []), ...Object.keys(DYNAMIC)];
  };

  function renderParams() {
    const m = document.getElementById('impl').value;
    document.getElementById('key-col').textContent = m === 'datalayer' ? 'dataLayer key' : 'Attribute';
    document.getElementById('params').innerHTML = plist.map((p, i) => `
      <tr><td><input list="param-sugg" data-i="${i}" data-k="name" value="${esc(p.name)}" placeholder="parameter" aria-label="Parameter name" ${p.required ? 'readonly' : ''}>
        ${p.required ? '<span class="req">required</span>' : ''}</td>
      <td><code class="muted key">${esc(p.name ? (m === 'datalayer' ? toSnake(p.name) : attrName(toSnake(p.name))) : '')}</code></td>
      <td><input list="vals-${i}" data-i="${i}" data-k="value_example" value="${esc(p.value_example)}" placeholder="fixed value or {{click_text}}" aria-label="Value for ${esc(p.name)}">
        <datalist id="vals-${i}">${valueOptions(p.name).map(v => `<option value="${esc(v)}">${esc(DYNAMIC[v] || '')}</option>`).join('')}</datalist></td>
      <td>${p.required ? '' : `<button type="button" class="btn ghost" data-del="${i}" aria-label="Remove parameter">×</button>`}</td></tr>`).join('');
    document.querySelectorAll('#params input').forEach(inp => inp.oninput = () => {
      plist[inp.dataset.i][inp.dataset.k] = inp.value;
      if (inp.dataset.k === 'name') { renderParams(); const n = document.querySelector(`#params input[data-i="${inp.dataset.i}"][data-k="name"]`); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
      refresh(false);
    });
    document.querySelectorAll('#params [data-del]').forEach(b => b.onclick = () => { plist.splice(Number(b.dataset.del), 1); renderParams(); refresh(false); });
  }

  // Required fields follow the event's object: added automatically, marked, and not removable.
  let lastObject = null;
  function syncRequired(c) {
    const obj = c.object && r.objects.get(c.object);
    const req = obj ? (obj.required_params || []) : [];
    if ((c.object || null) === lastObject) return false;
    lastObject = c.object || null;
    plist = plist.filter(p => !(p.required && !req.includes(p.name) && !p.value_example));
    plist.forEach(p => { p.required = req.includes(p.name); });
    for (const n of req) if (!plist.some(p => p.name === n)) plist.push({ name: n, value_example: '', required: true });
    plist.sort((x, y) => (y.required ? 1 : 0) - (x.required ? 1 : 0));
    return true;
  }

  function refresh(rerenderParams = true) {
    const c = checkEventName(nameIn.value, r, verbs);
    const label = { valid: 'Valid', fixed: 'Will be saved as ' + c.name, new_term: 'New term · needs approval', invalid: 'Invalid' }[c.verdict];
    const box = document.getElementById('name-check');
    box.className = 'full check-box v-' + c.verdict;
    box.innerHTML = nameIn.value ? `<b>${esc(label)}</b>${c.messages.map(m => `<span>${esc(m)}</span>`).join('')}` : '<span>Pick a suggestion or type object_action.</span>';
    // New events: follow the default for the action until someone picks a method by hand.
    const sel = document.getElementById('impl');
    if (!ev && !implTouched && c.action) sel.value = defaultMethod(c.action);
    const m = sel.value;
    if (syncRequired(c) || rerenderParams) renderParams();
    // Keep the key column in step with the chosen method.
    document.getElementById('key-col').textContent = m === 'datalayer' ? 'dataLayer key' : 'Attribute';
    document.querySelectorAll('#params tr').forEach((tr, i) => {
      const k = tr.querySelector('code.key');
      const n = plist[i] && plist[i].name ? toSnake(plist[i].name) : '';
      if (k) k.textContent = n ? (m === 'datalayer' ? n : attrName(n)) : '';
    });
    const issues = checkParams(plist.filter(p => p.name), c, r).filter(i => !(i.msg.startsWith('Required') && plist.some(p => p.name === i.param)));
    const empty = plist.filter(p => p.required && !p.value_example).map(p => p.name);
    document.getElementById('param-issues').innerHTML = issues.map(i => `<div class="issue ${esc(i.level)}">${esc(i.param ? i.param + ': ' : '')}${esc(i.msg)}</div>`).join('')
      + (empty.length ? `<div class="issue fix">Fill in a value for: ${esc(empty.join(', '))}</div>` : '');
    document.getElementById('fields-hint').textContent = c.object && r.objects.get(c.object)
      ? `Required by the taxonomy for ${c.object}. Use a fixed value, or ${Object.keys(DYNAMIC).join(', ')} for values taken from the page.`
      : 'Choose a valid event name to see the required fields.';
    const ps = plist.filter(p => p.name).map(p => ({ ...p, name: toSnake(p.name) }));
    const attr = `<div><b>Data attributes</b><span class="muted"> · on the clicked element; GTM reads them with variables</span><pre class="code"></pre></div>`;
    const dl = `<div><b>dataLayer push</b><span class="muted"> · the site pushes the event itself</span><pre class="code"></pre></div>`;
    const ibox = document.getElementById('impl-box');
    ibox.innerHTML = m === 'datalayer' ? dl
      : m === 'data_attribute' ? attr + `<details><summary class="muted">Alternative for developers: dataLayer push</summary>${dl}</details>`
      : `<p class="muted" style="margin:0">Developers pick one; both reach GTM as the same event.</p>${attr}${dl}`;
    const texts = m === 'datalayer' ? [dataLayerSnippet(c.name, ps)] : [attributeSnippet(c.name, ps), dataLayerSnippet(c.name, ps)];
    ibox.querySelectorAll('pre').forEach((p, i) => { p.textContent = texts[i]; });
  }

  nameIn.oninput = () => refresh(false);
  let implTouched = false;
  document.getElementById('impl').onchange = () => { implTouched = true; refresh(); };
  document.getElementById('add-param').onclick = () => { plist.push({ name: '', value_example: '' }); renderParams(); refresh(false); };
  document.getElementById('close').onclick = closeDrawer;
  document.getElementById('back').onclick = closeDrawer;
  form.onkeydown = k => { if (k.key === 'Escape') closeDrawer(); };
  lastObject = checkEventName(nameIn.value, r, verbs).object || null;
  { const o = lastObject && r.objects.get(lastObject); const req = o ? o.required_params || [] : []; plist.forEach(p => { p.required = req.includes(p.name); }); for (const n of req) if (!plist.some(p => p.name === n)) plist.push({ name: n, value_example: '', required: true }); }
  refresh(); nameIn.focus();

  if (ev) document.getElementById('del-ev').onclick = async () => {
    if (!confirm(`Delete ${ev.name}?`)) return;
    await api('/api/events/' + ev.event_id, { method: 'DELETE' });
    await afterSave();
  };

  form.onsubmit = async s => {
    s.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.page_id = body.page_id || null;
    body.params = plist.filter(p => p.name).map(({ name, value_example, description }) => ({ name, value_example, ...(description ? { description } : {}) }));
    if (!ev) { body.pin_x = e.pin_x ?? null; body.pin_y = e.pin_y ?? null; }
    try {
      const res = ev
        ? await api('/api/events/' + ev.event_id, { method: 'PATCH', body })
        : await api(`/api/plans/${plan.plan_id}/events`, { method: 'POST', body });
      const v = res.check?.verdict;
      toast(v === 'new_term' ? 'Saved · marked as needs approval' : 'Saved');
      await afterSave();
    } catch (err) { toast(err.message, true); }
  };

  async function afterSave() {
    closeDrawer();
    await loadPlan(plan.plan_id, true);
    route();
  }
}


// ---------- new plan from URL ----------
const pretty = s => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

function newFromUrlView() {
  setNav('plans');
  const profiles = state.tax.profiles.filter(p => p.profile_id !== 'core');
  let profile = profiles[0];
  const focus = new Set();

  function render() {
    $app.innerHTML = `
      <a class="muted" href="#/">← Plans</a>
      <h1 style="margin:8px 0 4px">Start a plan from a website</h1>
      <p class="muted" style="max-width:680px">We crawl the site, group pages into templates, take screenshots, check the tracking that is already live and let Claude draft events in your taxonomy. You review every suggestion before it goes into the plan.</p>
      <form class="card form-grid" id="url-form" style="max-width:880px;margin-top:16px">
        <label class="f">Website URL<input name="site_url" type="url" required placeholder="https://werkenbij.client.nl"></label>
        <label class="f">Client<input name="client" required></label>
        <label class="f">Plan title<input name="title" placeholder="Werken-bij site"></label>
        <label class="f">Market profile (taxonomy)
          <select name="profile_id" id="profile">${profiles.map(p => `<option value="${esc(p.profile_id)}" ${p.profile_id === profile.profile_id ? 'selected' : ''}>${esc(p.name)} · v${p.version}</option>`).join('')}</select></label>
        <fieldset class="full" style="border:none;padding:0;margin:0">
          <legend class="muted" style="font-weight:600;margin-bottom:8px">What should the plan focus on?</legend>
          <div class="row">${profile.objects.map(o => `<button type="button" class="chip ${focus.has(o.name) ? 'on' : ''}" data-focus="${esc(o.name)}" aria-pressed="${focus.has(o.name)}">${esc(pretty(o.name))}</button>`).join('')}</div>
        </fieldset>
        <label class="f full">Hints for Claude
          <textarea name="hints" rows="4" placeholder="Main goal is more applications for technical roles. The ATS is Recruitee; applying redirects there. They want to know which vacancy filters candidates use. Ignore the blog."></textarea>
          <span class="muted" style="font-weight:500">Brief it like a colleague: goals, KPIs, tools, what to skip.</span></label>
        <label class="f">GTM container (optional)<input name="gtm_id" placeholder="GTM-XXXXXXX"></label>
        <label class="f">Max pages to crawl<input name="max_pages" type="number" min="1" max="200" value="60"></label>
        <label class="f full">Skip paths<input name="skip_paths" placeholder="/blog/*, /en/*"></label>
        <label class="full row" style="background:var(--surface);border-radius:8px;padding:12px 14px;font-size:14px">
          <input type="checkbox" name="permission" required style="width:20px;height:20px">
          <span>The client has given permission to crawl this site. We crawl slowly, follow robots.txt and stay within the limits above.</span></label>
        <div class="row full"><span class="muted">Takes a few minutes. You can leave this page; the plan shows when the draft is ready.</span><span class="spacer"></span>
          <button class="btn primary">Start crawl</button></div>
      </form>`;
    document.getElementById('profile').onchange = e => { profile = profiles.find(p => p.profile_id === e.target.value); focus.clear(); keep(); render(); restore(); };
    $app.querySelectorAll('[data-focus]').forEach(b => b.onclick = () => { focus.has(b.dataset.focus) ? focus.delete(b.dataset.focus) : focus.add(b.dataset.focus); keep(); render(); restore(); });
    const form = document.getElementById('url-form');
    form.onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(form));
      body.permission = !!form.elements.permission.checked;
      body.focus = [...focus].map(pretty);
      body.max_pages = Number(body.max_pages);
      try {
        const r = await api('/api/crawls', { method: 'POST', body });
        location.hash = '#/crawl/' + r.crawl_id;
      } catch (err) { toast(err.message, true); }
    };
  }
  // Keep typed values when the form re-renders after a chip click.
  let saved = {};
  const keep = () => { const f = document.getElementById('url-form'); if (f) saved = Object.fromEntries(new FormData(f)); };
  const restore = () => { const f = document.getElementById('url-form'); for (const [k, v] of Object.entries(saved)) if (f.elements[k] && k !== 'profile_id' && f.elements[k].type !== 'checkbox') f.elements[k].value = v; if (saved.permission) f.elements.permission.checked = true; };
  render();
}

// ---------- crawl progress & review ----------
async function crawlView(crawlId, pageFilter = '') {
  setNav('plans');
  const data = await api('/api/crawls/' + crawlId);
  const { crawl, suggestions, pages } = data;
  const running = !['done', 'failed'].includes(crawl.status);
  const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
  const existing = (() => { try { return JSON.parse(crawl.existing_json || '{}'); } catch { return {}; } })();
  const decided = suggestions.filter(s => s.status !== 'pending').length;
  const validPending = suggestions.filter(s => s.status === 'pending' && s.naming_verdict === 'valid').length;
  const stages = [
    ['Crawl', `${Number(crawl.pages_found) || 0} pages`, crawl.status === 'queued' ? 5 : ['crawling'].includes(crawl.status) ? Math.min(95, pct(crawl.pages_found, crawl.max_pages)) : 100],
    ['Templates', crawl.templates_found ? `${crawl.templates_found} found` : '—', ['analysing', 'done'].includes(crawl.status) ? 100 : 0],
    ['Existing tracking', (existing.tag_ids || []).length ? existing.tag_ids.join(', ') : (crawl.existing_json ? 'none found' : '—'), crawl.existing_json ? 100 : 0],
    ['AI draft', `${Number(crawl.templates_analysed) || 0} of ${Number(crawl.templates_total) || 0} pages`, crawl.status === 'done' ? 100 : pct(crawl.templates_analysed, crawl.templates_total)],
    ['Your review', `${decided} of ${suggestions.length} done`, pct(decided, suggestions.length)]
  ];
  const pageById = new Map(pages.map(p => [p.page_id, p]));
  const shown = suggestions.filter(s => !pageFilter || s.page_id === pageFilter);
  const card = s => {
    const prm = (() => { try { return JSON.parse(s.params_json || '[]'); } catch { return []; } })();
    const issues = (() => { try { return JSON.parse(s.param_issues_json || '[]'); } catch { return []; } })();
    const tag = s.already_live ? '<span class="pill st-live">Already live</span>' : s.naming_verdict === 'new_term' ? '<span class="pill st-needs_approval">New term</span>' : '<span class="pill v-valid">Fits taxonomy</span>';
    return `<article class="card sugg ${esc(s.status)}">
      <div class="row"><code style="font-size:16px;font-weight:700">${esc(s.name)}</code>${tag}${convPill(s.conversion_type)}<span class="muted">${esc(pageById.get(s.page_id)?.name || '')}</span></div>
      <div>${esc(s.trigger_desc)}</div>
      <div class="muted"><b>Why:</b> ${esc(s.reason)}</div>
      ${s.kpi ? `<div class="muted"><b>KPI:</b> ${esc(s.kpi)}</div>` : ''}
      <code class="muted">${esc(prm.map(p => p.name + (p.value_example ? ' = ' + p.value_example : '')).join(', '))}</code>
      ${issues.length ? `<div>${issues.map(i => `<div class="issue ${esc(i.level)}">${esc(i.param ? i.param + ': ' : '')}${esc(i.msg)}</div>`).join('')}</div>` : ''}
      <div class="row">${s.status === 'pending' ? `
        <button class="btn dark" data-acc="${esc(s.suggestion_id)}">Accept</button>
        <button class="btn" data-edit="${esc(s.suggestion_id)}">Accept &amp; edit</button>
        <button class="btn ghost" data-rej="${esc(s.suggestion_id)}">Reject</button>`
      : s.status === 'accepted' ? '<span class="pill v-valid">Accepted</span>'
      : `<span class="pill v-invalid">Rejected</span><button class="btn ghost" data-reopen="${esc(s.suggestion_id)}">Undo</button>`}</div>
    </article>`;
  };

  $app.innerHTML = `
    <a class="muted" href="#/plan/${esc(crawl.plan_id)}">← Plan</a>
    <div class="row" style="margin:8px 0 16px">
      <div><span class="muted">${esc(crawl.site_url)}</span><h1>${running ? esc(CRAWL_LABEL[crawl.status]) : crawl.status === 'failed' ? 'The crawl failed' : 'Review the draft plan'}</h1></div>
      <span class="spacer"></span>
      ${crawl.status === 'done' ? `<button class="btn" id="accept-valid" ${validPending ? '' : 'disabled'}>Accept all that fit the taxonomy (${validPending})</button>
      <a class="btn primary" href="#/plan/${esc(crawl.plan_id)}">Open plan</a>` : ''}
    </div>
    ${crawl.message ? `<div class="card" style="background:var(--err-bg);color:var(--err-ink);margin-bottom:16px">${esc(crawl.message)}</div>` : ''}
    <ol class="progress">${stages.map(([t, d, p]) => `<li><div class="bar"><i style="width:${p}%"></i></div><b>${esc(t)}</b><span class="muted">${esc(d)}</span></li>`).join('')}</ol>
    ${(existing.datalayer_events || []).length ? `<div class="card" style="margin:16px 0"><h3>Already in the dataLayer</h3><code class="muted">${existing.datalayer_events.map(e => esc(e.event) + (e.keys.length ? ' (' + esc(e.keys.join(', ')) + ')' : '')).join(' · ')}</code></div>` : ''}
    ${crawl.status === 'done' || pages.length ? `
    <div class="page-layout" style="margin-top:16px">
      <nav class="tax-profiles" aria-label="Pages">
        <button class="${!pageFilter ? 'on' : ''}" data-pf=""><b>All pages</b><span class="muted">${suggestions.length} suggestions</span></button>
        ${pages.map(p => `<button class="${pageFilter === p.page_id ? 'on' : ''}" data-pf="${esc(p.page_id)}">
          ${p.screenshot_path ? `<img class="mini-thumb" src="${shotUrl(p.screenshot_path)}" alt="" style="margin-bottom:6px">` : ''}
          <b>${esc(p.name)}</b><span class="muted">${esc(p.url_pattern)} · ${suggestions.filter(s => s.page_id === p.page_id).length} suggestions</span></button>`).join('')}
      </nav>
      <section style="flex:999 1 600px;min-width:0;display:flex;flex-direction:column;gap:12px">${shown.map(card).join('') || '<p class="muted">No suggestions yet.</p>'}</section>
    </div>` : ''}`;

  if (running) pollTimer = setTimeout(() => { if (location.hash === '#/crawl/' + crawlId) crawlView(crawlId, pageFilter); }, 4000);
  const reload = () => crawlView(crawlId, pageFilter);
  $app.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => crawlView(crawlId, b.dataset.pf));
  $app.querySelectorAll('[data-acc]').forEach(b => b.onclick = async () => { try { await api(`/api/suggestions/${b.dataset.acc}/accept`, { method: 'POST' }); reload(); } catch (e) { toast(e.message, true); } });
  $app.querySelectorAll('[data-rej]').forEach(b => b.onclick = async () => { await api(`/api/suggestions/${b.dataset.rej}/reject`, { method: 'POST' }); reload(); });
  $app.querySelectorAll('[data-reopen]').forEach(b => b.onclick = async () => { await api(`/api/suggestions/${b.dataset.reopen}/reopen`, { method: 'POST' }); reload(); });
  $app.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => {
    try {
      const r = await api(`/api/suggestions/${b.dataset.edit}/accept`, { method: 'POST' });
      await loadPlan(crawl.plan_id, true);
      openEventEditor(state.plan.events.find(e => e.event_id === r.event_id));
    } catch (e) { toast(e.message, true); }
  });
  const av = document.getElementById('accept-valid');
  if (av) av.onclick = async () => {
    const r = await api(`/api/crawls/${crawlId}/accept-valid`, { method: 'POST' });
    toast(`${r.accepted} suggestions added to the plan`);
    reload();
  };
}

// ---------- taxonomy ----------
function taxonomyView(selected) {
  setNav('taxonomy');
  const profiles = state.tax.profiles;
  const sel = profiles.find(p => p.profile_id === selected) || profiles.find(p => p.profile_id !== 'core') || profiles[0];
  const draft = { objects: structuredClone(sel.objects), params: structuredClone(sel.params) };
  const admin = state.me.taxonomyAdmin;

  function render() {
    $app.innerHTML = `
      <div class="row"><div><span class="muted">Shared across all plans</span><h1>Taxonomy &amp; naming convention</h1></div></div>
      <div class="tax-layout" style="margin-top:20px">
        <nav class="tax-profiles" aria-label="Market profiles">
          ${profiles.map(p => `<button class="${p.profile_id === sel.profile_id ? 'on' : ''}" data-p="${esc(p.profile_id)}">
            <b>${esc(p.name)}</b><span class="muted">v${p.version}${p.extends ? ' · extends ' + esc(p.extends) : ' · used by all'}</span></button>`).join('')}
          <button data-new="1"><b>+ New market profile</b><span class="muted">starts from Core</span></button>
        </nav>
        <section class="tax-main">
          <div class="rule">
            <div style="flex:1 1 260px"><span class="muted">Event name pattern</span><div class="mono" style="font-size:26px;font-weight:700">object_action</div>
              <span class="muted">snake_case · English · max 40 characters</span></div>
            <div style="flex:1 1 260px"><span class="muted">Fixed verbs</span><div class="mono">${state.tax.verbs.map(esc).join(' · ')}</div></div>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>Object</th><th>Allowed actions (comma separated)</th><th>Required parameters</th><th></th></tr></thead>
            <tbody>${draft.objects.map((o, i) => `<tr>
              <td><input data-t="objects" data-i="${i}" data-k="name" value="${esc(o.name)}" ${admin ? '' : 'readonly'} aria-label="Object"></td>
              <td><input data-t="objects" data-i="${i}" data-k="actions" value="${esc(o.actions.join(', '))}" ${admin ? '' : 'readonly'} aria-label="Actions"></td>
              <td><input data-t="objects" data-i="${i}" data-k="required_params" value="${esc((o.required_params || []).join(', '))}" ${admin ? '' : 'readonly'} aria-label="Required parameters"></td>
              <td>${admin ? `<button class="btn ghost" data-rm="objects" data-i="${i}" aria-label="Remove">×</button>` : ''}</td></tr>`).join('')}</tbody>
          </table></div>
          ${admin ? '<button class="btn" id="add-obj" style="align-self:flex-start">+ Object</button>' : ''}
          <div class="table-wrap"><table>
            <thead><tr><th>Parameter</th><th>Type</th><th>Allowed values (| separated, enum only)</th><th>Format</th><th></th></tr></thead>
            <tbody>${draft.params.map((p, i) => `<tr>
              <td><input data-t="params" data-i="${i}" data-k="name" value="${esc(p.name)}" ${admin ? '' : 'readonly'} aria-label="Parameter"></td>
              <td><input data-t="params" data-i="${i}" data-k="type" value="${esc(p.type)}" ${admin ? '' : 'readonly'} aria-label="Type"></td>
              <td><input data-t="params" data-i="${i}" data-k="values" value="${esc((p.values || []).join(' | '))}" ${admin ? '' : 'readonly'} aria-label="Values"></td>
              <td><input data-t="params" data-i="${i}" data-k="format" value="${esc(p.format || '')}" ${admin ? '' : 'readonly'} aria-label="Format"></td>
              <td>${admin ? `<button class="btn ghost" data-rm="params" data-i="${i}" aria-label="Remove">×</button>` : ''}</td></tr>`).join('')}</tbody>
          </table></div>
          ${admin ? `<button class="btn" id="add-param" style="align-self:flex-start">+ Parameter</button>
          <div class="card row"><label class="f" style="flex:1">What changed (shown in the history)<input id="notes" placeholder="Added demo_complete for Calendly bookings"></label>
            <button class="btn primary" id="publish">Publish v${sel.version + 1}</button></div>` : '<p class="muted">Only taxonomy admins can change the taxonomy.</p>'}
          <div class="card" id="history"><h3>History</h3><p class="muted">Loading…</p></div>
        </section>
      </div>`;
    bind();
    api(`/api/taxonomy/${sel.profile_id}/history`).then(h => {
      document.getElementById('history').innerHTML = '<h3>History</h3>' + h.map(x => `<div class="muted">v${x.version} · ${new Date(x.created_at).toLocaleDateString('nl-NL')} · ${esc(x.created_by)} — ${esc(x.notes)}</div>`).join('');
    }).catch(() => {});
  }

  function bind() {
    $app.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { location.hash = '#/taxonomy/' + b.dataset.p; });
    const nb = $app.querySelector('[data-new]');
    nb.onclick = async () => {
      if (!admin) return toast('Only taxonomy admins can add profiles', true);
      const name = prompt('Name of the market profile (e.g. Education)');
      if (!name) return;
      try {
        await api('/api/taxonomy/' + toSnake(name), { method: 'POST', body: { name, objects: [], params: [], verbs: state.tax.verbs, notes: 'New profile' } });
        state.tax = await api('/api/taxonomy');
        location.hash = '#/taxonomy/' + toSnake(name);
      } catch (e) { toast(e.message, true); }
    };
    $app.querySelectorAll('.tax-main input[data-t]').forEach(inp => inp.onchange = () => {
      const row = draft[inp.dataset.t][inp.dataset.i];
      const k = inp.dataset.k;
      if (k === 'actions' || k === 'required_params') row[k] = inp.value.split(',').map(s => toSnake(s)).filter(Boolean);
      else if (k === 'values') row[k] = inp.value.trim() ? inp.value.split('|').map(s => s.trim()).filter(Boolean) : null;
      else if (k === 'name') row[k] = toSnake(inp.value);
      else row[k] = inp.value.trim();
    });
    $app.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { draft[b.dataset.rm].splice(Number(b.dataset.i), 1); render(); });
    if (!admin) return;
    document.getElementById('add-obj').onclick = () => { draft.objects.push({ name: '', actions: [], required_params: [] }); render(); };
    document.getElementById('add-param').onclick = () => { draft.params.push({ name: '', type: 'string', values: null }); render(); };
    document.getElementById('publish').onclick = async () => {
      const notes = document.getElementById('notes').value.trim();
      if (!notes) return toast('Describe what changed', true);
      try {
        const res = await api('/api/taxonomy/' + sel.profile_id, { method: 'POST', body: {
          name: sel.name, verbs: state.tax.verbs, notes,
          objects: draft.objects.filter(o => o.name), params: draft.params.filter(p => p.name)
        } });
        state.tax = await api('/api/taxonomy');
        toast(`Published v${res.version}`);
        taxonomyView(sel.profile_id);
      } catch (e) { toast(e.message, true); }
    };
  }
  render();
}

route();
