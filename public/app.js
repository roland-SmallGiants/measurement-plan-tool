import { checkEventName, checkParams, resolveProfile, toSnake } from '/naming.js';

// ---------- helpers ----------
const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = { to_build: 'To build', live: 'Live', validated: 'Validated', needs_approval: 'Needs approval' };
const STAGES = ['Discover', 'Consider', 'Apply', 'Convert'];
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
async function route() {
  closeDrawer();
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  try {
    if (!state.me) {
      [state.me, state.tax] = await Promise.all([api('/api/me'), api('/api/taxonomy')]);
      document.getElementById('user').textContent = state.me.email;
    }
    if (parts[0] === 'taxonomy') return taxonomyView(parts[1]);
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
      <button class="btn primary" id="new-plan">+ New plan</button></div>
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
    <nav class="tabs" aria-label="Plan views">
      <a href="#/plan/${id}/journey" class="${tab === 'journey' ? 'active' : ''}">Journey</a>
      <a href="#/plan/${id}/spec" class="${tab === 'spec' ? 'active' : ''}">Spec sheet</a>
      <a href="#/plan/${id}/log" class="${tab === 'log' ? 'active' : ''}">Changelog</a>
      <a href="#/plan/${id}/settings" class="${tab === 'settings' ? 'active' : ''}">Settings</a>
    </nav>`;
}

async function planView(tab) {
  setNav('plans');
  let body = '';
  if (tab === 'spec') body = specHtml();
  else if (tab === 'log') body = await logHtml();
  else if (tab === 'settings') body = settingsHtml();
  else body = journeyHtml();
  $app.innerHTML = planHeader(tab) + body;
  document.getElementById('add-event').onclick = () => openEventEditor(null, {});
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
      <thead><tr><th>Screenshot</th><th>Event</th><th>Trigger</th><th>Parameters</th><th>KPI</th><th>Owner</th><th>Status</th></tr></thead>
      <tbody>${rows.map(e => {
        const pg = pageById.get(e.page_id);
        return `<tr class="clickable" data-ev="${esc(e.event_id)}" tabindex="0">
          <td>${pg?.screenshot_path ? `<img class="mini-thumb" src="${shotUrl(pg.screenshot_path)}" alt="">` : '<span class="mini-thumb"></span>'}</td>
          <td><code><b>${esc(e.name)}</b></code><div class="muted">${esc(pg?.name || '')}</div></td>
          <td style="max-width:260px">${esc(e.trigger_desc)}</td>
          <td><code class="muted">${esc(params(e).map(p => p.name).join(', '))}</code></td>
          <td>${esc(e.kpi)}</td>
          <td class="muted">${esc(e.owner)}</td>
          <td>${pill(e.status)}</td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">No events match.</td></tr>'}</tbody>
    </table></div>`;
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
        <label class="f">Owner<input name="owner" value="${esc(e.owner)}"></label>
        <label class="f full">Destinations<input name="destinations" value="${esc(e.destinations)}"></label>
        <div class="full">
          <div class="row"><h3>Parameters</h3><span class="spacer"></span><button type="button" class="btn" id="req-params">Add required</button><button type="button" class="btn" id="add-param">+ Parameter</button></div>
          <table class="params-table"><tbody id="params"></tbody></table>
          <datalist id="param-sugg">${[...r.params.values()].map(p => `<option value="${esc(p.name)}">${esc(p.type)}${p.values ? ': ' + esc(p.values.join(' | ')) : ''}</option>`).join('')}</datalist>
          <div id="param-issues"></div>
        </div>
        <div class="full"><h3>dataLayer push</h3><pre class="code" id="dl"></pre></div>
        <label class="f full">Notes<textarea name="notes">${esc(e.notes)}</textarea></label>
        <div class="row full">${ev ? '<button type="button" class="btn danger" id="del-ev">Delete</button>' : ''}<span class="spacer"></span><button class="btn primary">Save event</button></div>
      </form>
    </aside>`;

  const form = document.getElementById('ev-form');
  const nameIn = form.elements.name;

  function renderParams() {
    document.getElementById('params').innerHTML = plist.map((p, i) => `
      <tr><td><input list="param-sugg" data-i="${i}" data-k="name" value="${esc(p.name)}" placeholder="name" aria-label="Parameter name"></td>
      <td><input data-i="${i}" data-k="value_example" value="${esc(p.value_example)}" placeholder="example value" aria-label="Example value"></td>
      <td><button type="button" class="btn ghost" data-del="${i}" aria-label="Remove parameter">×</button></td></tr>`).join('');
    document.querySelectorAll('#params input').forEach(inp => inp.oninput = () => { plist[inp.dataset.i][inp.dataset.k] = inp.value; refresh(); });
    document.querySelectorAll('#params [data-del]').forEach(b => b.onclick = () => { plist.splice(Number(b.dataset.del), 1); renderParams(); refresh(); });
  }

  function refresh() {
    const c = checkEventName(nameIn.value, r, verbs);
    const label = { valid: 'Valid', fixed: 'Will be saved as ' + c.name, new_term: 'New term · needs approval', invalid: 'Invalid' }[c.verdict];
    const box = document.getElementById('name-check');
    box.className = 'full check-box v-' + c.verdict;
    box.innerHTML = nameIn.value ? `<b>${esc(label)}</b>${c.messages.map(m => `<span>${esc(m)}</span>`).join('')}` : '<span>Pick a suggestion or type object_action.</span>';
    const issues = checkParams(plist.filter(p => p.name), c, r);
    document.getElementById('param-issues').innerHTML = issues.map(i => `<div class="issue ${esc(i.level)}">${esc(i.param ? i.param + ': ' : '')}${esc(i.msg)}</div>`).join('');
    const obj = { event: c.name || '…', ...Object.fromEntries(plist.filter(p => p.name).map(p => [toSnake(p.name), p.value_example || '…'])) };
    document.getElementById('dl').textContent = 'dataLayer.push(' + JSON.stringify(obj, null, 2) + ');';
  }

  nameIn.oninput = refresh;
  document.getElementById('add-param').onclick = () => { plist.push({ name: '', value_example: '' }); renderParams(); refresh(); };
  document.getElementById('req-params').onclick = () => {
    const c = checkEventName(nameIn.value, r, verbs);
    const o = c.object && r.objects.get(c.object);
    if (!o) return toast('Choose a valid event name first', true);
    for (const n of o.required_params || []) if (!plist.some(p => p.name === n)) plist.push({ name: n, value_example: '' });
    renderParams(); refresh();
  };
  document.getElementById('close').onclick = closeDrawer;
  document.getElementById('back').onclick = closeDrawer;
  form.onkeydown = k => { if (k.key === 'Escape') closeDrawer(); };
  renderParams(); refresh(); nameIn.focus();

  if (ev) document.getElementById('del-ev').onclick = async () => {
    if (!confirm(`Delete ${ev.name}?`)) return;
    await api('/api/events/' + ev.event_id, { method: 'DELETE' });
    await afterSave();
  };

  form.onsubmit = async s => {
    s.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.page_id = body.page_id || null;
    body.params = plist.filter(p => p.name);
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
