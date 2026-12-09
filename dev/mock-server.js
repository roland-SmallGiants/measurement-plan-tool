// Offline mock of the API with in-memory data, no Google Cloud and no npm packages needed.
// Useful to try the UI or work on the frontend:  node dev/mock-server.js  → http://localhost:8080
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PROFILES, VERBS } from '../src/taxonomy-seed.js';
import { checkEventName, checkParams, resolveProfile, toSnake } from '../src/naming.js';
import { toCsv, toGtmSpec } from '../src/export.js';
import { toSuggestions } from '../src/crawler/analyse.js';
import { defaultMethod } from '../src/implementation.js';
import { toGtmContainer } from '../src/gtm.js';

const root = new URL('..', import.meta.url);
const db = {
  taxonomy: PROFILES.map(p => ({ ...p, version: 1, verbs: VERBS, notes: 'Initial version', created_by: 'setup', created_at: new Date().toISOString() })),
  plans: [], pages: [], events: [], changelog: [], shots: new Map(), crawls: [], suggestions: []
};
const user = 'dev@smallgiants.nl';
const now = () => new Date().toISOString();
const log = (plan_id, entity, entity_id, action, payload) => db.changelog.unshift({ ts: now(), user_email: user, plan_id, entity, entity_id, action, payload_json: JSON.stringify(payload ?? null) });
const current = () => {
  const m = new Map();
  for (const t of db.taxonomy) if (!m.has(t.profile_id) || m.get(t.profile_id).version < t.version) m.set(t.profile_id, t);
  return [...m.values()];
};
const tax = () => ({ profiles: current(), verbs: VERBS });

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  if ((req.headers['content-type'] || '').includes('json')) return JSON.parse(buf.toString() || '{}');
  return buf;
}
const live = arr => arr.filter(x => !x.deleted);

function prepareEvent(plan, b) {
  const profiles = current();
  const r = resolveProfile(profiles.find(p => p.profile_id === plan.profile_id), profiles);
  const f = { ...b };
  let check = null;
  if (f.name !== undefined) {
    check = checkEventName(f.name, r, VERBS);
    if (check.verdict === 'invalid') throw Object.assign(new Error(check.messages.join(' ')), { status: 400 });
    Object.assign(f, { name: check.name, object: check.object, action: check.action, naming_verdict: check.verdict === 'fixed' ? 'valid' : check.verdict });
    if (check.verdict === 'new_term') f.status = 'needs_approval';
    if (f.params) check.paramIssues = checkParams(f.params, check, r);
  }
  if (f.params) { f.params_json = JSON.stringify(f.params.map(p => ({ ...p, name: toSnake(p.name) }))); delete f.params; }
  return { f, check };
}

function acceptMock(id) {
  const s = db.suggestions.find(q => q.suggestion_id === id);
  if (!s || s.status !== 'pending') return;
  const plan = db.plans.find(pl => pl.plan_id === s.plan_id);
  const { f } = prepareEvent(plan, { name: s.name, page_id: s.page_id, conversion_type: s.conversion_type, trigger_desc: s.trigger_desc, business_question: s.business_question, kpi: s.kpi, params: JSON.parse(s.params_json), pin_x: s.pin_x, pin_y: s.pin_y, status: s.already_live ? 'live' : 'to_build', notes: 'AI suggestion: ' + s.reason });
  if (!f.implementation) f.implementation = defaultMethod(f.action);
  db.events.push({ destinations: 'GA4, BigQuery', position: 99, ...f, event_id: id, plan_id: s.plan_id });
  s.status = 'accepted';
}

// Pretends to crawl: moves through the statuses and fills in example suggestions.
function simulateCrawl(crawl) {
  const step = (ms, fn) => new Promise(r => setTimeout(() => { fn(); r(); }, ms));
  (async () => {
    await step(800, () => { crawl.status = 'crawling'; crawl.pages_found = 12; });
    await step(800, () => { crawl.pages_found = 38; });
    await step(800, () => { crawl.status = 'analysing'; crawl.templates_found = 6; crawl.templates_total = 3; crawl.existing_json = JSON.stringify({ tag_ids: ['GTM-ABC123'], datalayer_events: [{ event: 'view_vacancy', keys: ['vacancy_id', 'location'] }] }); });
    const profiles = current();
    const r = resolveProfile(profiles.find(p => p.profile_id === crawl.profile_id), profiles);
    const fake = [
      ['/vacatures/[slug]', { page_name: 'Vacancy detail', stage: 'Consider', suggestions: [
        { name: 'vacancy_view', element_index: null, trigger_desc: 'Page load of a vacancy page.', reason: 'Base of the view-to-apply funnel.', conversion: 'none', kpi: 'Vacancy views', params: [{ name: 'vacancy_id', value_example: '123' }, { name: 'vacancy_title', value_example: 'Monteur' }, { name: 'location', value_example: 'utrecht' }, { name: 'contract_type', value_example: 'vast' }], already_live: true },
        { name: 'application_start', element_index: 1, trigger_desc: 'Click on "Solliciteer direct" (outbound to the ATS).', reason: 'Main goal is more applications; last step on the site.', conversion: 'macro', kpi: 'View to apply rate', params: [{ name: 'vacancy_id', value_example: '123' }, { name: 'apply_method', value_example: 'ats_redirect' }] },
        { name: 'vacancy_bookmark', element_index: 2, trigger_desc: 'Click on the save button.', reason: 'Shows intent, but bookmark is not in the taxonomy.', conversion: 'micro', params: [] }] }],
      ['/vacatures', { page_name: 'Vacancy overview', stage: 'Discover', suggestions: [
        { name: 'vacancy_list_change', element_index: 1, trigger_desc: 'Change of the location filter.', reason: 'You want to know which filters candidates use.', conversion: 'micro', kpi: 'Filter usage', params: [{ name: 'filter_type', value_example: 'location' }, { name: 'filter_value', value_example: 'utrecht' }, { name: 'results_count', value_example: '12' }] }] }],
      ['/', { page_name: 'Home', stage: 'Discover', suggestions: [
        { name: 'cta_click', element_index: 1, trigger_desc: 'Click on "Bekijk vacatures".', reason: 'Entry into the vacancy funnel.', params: [{ name: 'cta_text', value_example: 'Bekijk vacatures' }, { name: 'cta_location', value_example: 'hero' }] }] }]
    ];
    let i = 0;
    for (const [pattern, parsed] of fake) {
      await step(700, () => {
        const page = { width: 1366, height: 3000, title: parsed.page_name, elements: [{ index: 1, cx: 1000, cy: 700 }, { index: 2, cx: 1000, cy: 800 }] };
        const out = toSuggestions(parsed, page, r, VERBS);
        const page_id = randomUUID();
        db.pages.push({ page_id, plan_id: crawl.plan_id, name: out.page_name, url_pattern: pattern, stage: out.stage, position: i });
        out.suggestions.forEach((s, j) => db.suggestions.push({ suggestion_id: randomUUID(), crawl_id: crawl.crawl_id, plan_id: crawl.plan_id, page_id, ...s, params_json: JSON.stringify(s.params), param_issues_json: JSON.stringify(s.param_issues), position: j, status: 'pending' }));
        crawl.templates_analysed = ++i;
      });
    }
    crawl.status = 'done';
  })();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = (re) => p.match(re);
  try {
    if (!p.startsWith('/api/')) {
      const file = p === '/' ? 'public/index.html' : p === '/naming.js' ? 'src/naming.js' : p === '/implementation.js' ? 'src/implementation.js' : 'public' + p;
      const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      return send(res, 200, await readFile(new URL(file, root)), type);
    }
    if (p === '/api/me') return send(res, 200, { email: user, taxonomyAdmin: true });
    if (p === '/api/taxonomy' && req.method === 'GET') return send(res, 200, tax());
    let x;
    if ((x = m(/^\/api\/taxonomy\/([^/]+)\/history$/))) return send(res, 200, db.taxonomy.filter(t => t.profile_id === x[1]).sort((a, b) => b.version - a.version));
    if ((x = m(/^\/api\/taxonomy\/([^/]+)$/)) && req.method === 'POST') {
      const b = await body(req);
      const cur = current().find(t => t.profile_id === x[1]);
      const version = (cur?.version || 0) + 1;
      db.taxonomy.push({ profile_id: x[1], version, name: b.name, extends: x[1] === 'core' ? null : (cur?.extends ?? 'core'), objects: b.objects, params: b.params, verbs: VERBS, notes: b.notes, created_by: user, created_at: now() });
      return send(res, 200, { profile_id: x[1], version });
    }
    if (p === '/api/crawls' && req.method === 'POST') {
      const b = await body(req);
      if (!b.permission) return send(res, 400, { error: 'Confirm that the client gave permission to crawl the site.' });
      const plan = { plan_id: randomUUID(), title: b.title || 'Site', client: b.client, site_url: b.site_url, profile_id: b.profile_id, taxonomy_version: 1, status: 'draft', version_label: 'v0.1', created_by: user, created_at: now(), updated_by: user, updated_at: now() };
      db.plans.push(plan);
      const crawl = { crawl_id: randomUUID(), plan_id: plan.plan_id, site_url: b.site_url, profile_id: b.profile_id, status: 'queued', pages_found: 0, templates_found: 0, templates_total: 0, templates_analysed: 0, max_pages: b.max_pages, message: '' };
      db.crawls.push(crawl);
      simulateCrawl(crawl);
      return send(res, 201, { crawl_id: crawl.crawl_id, plan_id: plan.plan_id });
    }
    if ((x = m(/^\/api\/crawls\/([^/]+)$/))) {
      const crawl = db.crawls.find(c => c.crawl_id === x[1]);
      return send(res, 200, { crawl, suggestions: ['done', 'failed'].includes(crawl.status) ? db.suggestions.filter(s => s.crawl_id === x[1]) : [], pages: live(db.pages).filter(pg => pg.plan_id === crawl.plan_id) });
    }
    if ((x = m(/^\/api\/crawls\/([^/]+)\/accept-valid$/))) {
      const ids = db.suggestions.filter(s => s.crawl_id === x[1] && s.status === 'pending' && s.naming_verdict === 'valid').map(s => s.suggestion_id);
      ids.forEach(acceptMock);
      return send(res, 200, { accepted: ids.length });
    }
    if ((x = m(/^\/api\/suggestions\/([^/]+)\/(accept|reject|reopen)$/))) {
      const s = db.suggestions.find(q => q.suggestion_id === x[1]);
      if (x[2] === 'accept') { acceptMock(x[1]); return send(res, 200, { event_id: x[1] }); }
      s.status = x[2] === 'reject' ? 'rejected' : 'pending';
      return send(res, 200, { ok: true });
    }
    if (p === '/api/plans' && req.method === 'GET') {
      return send(res, 200, live(db.plans).map(pl => ({ ...pl, event_count: live(db.events).filter(e => e.plan_id === pl.plan_id).length, validated_count: live(db.events).filter(e => e.plan_id === pl.plan_id && e.status === 'validated').length })));
    }
    if (p === '/api/plans' && req.method === 'POST') {
      const b = await body(req);
      const plan = { plan_id: randomUUID(), title: b.title, client: b.client, site_url: b.site_url, profile_id: b.profile_id, taxonomy_version: current().find(t => t.profile_id === b.profile_id).version, status: 'draft', version_label: 'v0.1', created_by: user, created_at: now(), updated_by: user, updated_at: now() };
      db.plans.push(plan);
      ['Discover', 'Consider', 'Apply', 'Convert'].forEach((stage, i) => db.pages.push({ page_id: randomUUID(), plan_id: plan.plan_id, name: stage === 'Discover' ? 'Home' : `${stage} page`, url_pattern: '/', stage, position: i }));
      log(plan.plan_id, 'plan', plan.plan_id, 'create', b);
      return send(res, 201, plan);
    }
    if ((x = m(/^\/api\/plans\/([^/]+)$/))) {
      const plan = db.plans.find(pl => pl.plan_id === x[1]);
      if (!plan) return send(res, 404, { error: 'Plan not found' });
      if (req.method === 'GET') {
        const c = db.crawls.filter(k => k.plan_id === x[1]).at(-1);
        const crawl = c ? { crawl_id: c.crawl_id, status: c.status, pending: db.suggestions.filter(s => s.crawl_id === c.crawl_id && s.status === 'pending').length } : null;
        return send(res, 200, { plan, pages: live(db.pages).filter(pg => pg.plan_id === x[1]).sort((a, b) => a.position - b.position), events: live(db.events).filter(e => e.plan_id === x[1]), crawl });
      }
      if (req.method === 'PATCH') { Object.assign(plan, await body(req), { updated_at: now() }); return send(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { plan.deleted = true; return send(res, 200, { ok: true }); }
    }
    if ((x = m(/^\/api\/plans\/([^/]+)\/changelog$/))) return send(res, 200, db.changelog.filter(c => c.plan_id === x[1]));
    if ((x = m(/^\/api\/plans\/([^/]+)\/pages$/))) {
      const b = await body(req);
      const pg = { page_id: randomUUID(), plan_id: x[1], name: b.name, url_pattern: b.url_pattern || '', stage: b.stage || '', position: b.position ?? 99 };
      db.pages.push(pg); return send(res, 201, pg);
    }
    if ((x = m(/^\/api\/pages\/([^/]+)\/screenshot$/))) {
      const buf = await body(req);
      // Pull the first image out of the multipart body (good enough for a mock).
      const start = buf.indexOf('\r\n\r\n') + 4;
      const end = buf.lastIndexOf(Buffer.from('\r\n--'));
      const path = `screenshots/mock/${x[1]}-${Date.now()}.png`;
      db.shots.set(path, buf.subarray(start, end));
      Object.assign(db.pages.find(pg => pg.page_id === x[1]), { screenshot_path: path });
      return send(res, 200, { screenshot_path: path });
    }
    if ((x = m(/^\/api\/pages\/([^/]+)$/))) {
      const pg = db.pages.find(q => q.page_id === x[1]);
      if (req.method === 'DELETE') pg.deleted = true; else Object.assign(pg, await body(req));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/screenshot') {
      const b = db.shots.get(url.searchParams.get('path'));
      return b ? send(res, 200, b, 'image/png') : send(res, 404, '', 'text/plain');
    }
    if ((x = m(/^\/api\/plans\/([^/]+)\/events$/))) {
      const plan = db.plans.find(pl => pl.plan_id === x[1]);
      const { f, check } = prepareEvent(plan, await body(req));
      if (!f.implementation) f.implementation = defaultMethod(f.action);
      const ev = { status: 'to_build', destinations: 'GA4, BigQuery', position: 99, ...f, event_id: randomUUID(), plan_id: x[1], updated_by: user, updated_at: now() };
      db.events.push(ev); log(x[1], 'event', ev.event_id, 'create', f);
      return send(res, 201, { event: ev, check });
    }
    if ((x = m(/^\/api\/events\/([^/]+)$/))) {
      const ev = db.events.find(e => e.event_id === x[1]);
      if (req.method === 'DELETE') { ev.deleted = true; return send(res, 200, { ok: true }); }
      const { f, check } = prepareEvent(db.plans.find(pl => pl.plan_id === ev.plan_id), await body(req));
      Object.assign(ev, f); log(ev.plan_id, 'event', ev.event_id, 'update', f);
      return send(res, 200, { ok: true, check });
    }
    if ((x = m(/^\/api\/plans\/([^/]+)\/export\.gtm-container\.json$/))) {
      const plan = db.plans.find(pl => pl.plan_id === x[1]);
      return send(res, 200, toGtmContainer(plan, live(db.events).filter(e => e.plan_id === x[1]), url.searchParams.get('measurement_id') ? { measurementId: url.searchParams.get('measurement_id') } : {}));
    }
    if ((x = m(/^\/api\/plans\/([^/]+)\/export\.(csv|gtm\.json)$/))) {
      const plan = db.plans.find(pl => pl.plan_id === x[1]);
      const pages = live(db.pages).filter(pg => pg.plan_id === x[1]);
      const events = live(db.events).filter(e => e.plan_id === x[1]);
      return x[2] === 'csv' ? send(res, 200, toCsv(plan, pages, events), 'text/csv') : send(res, 200, toGtmSpec(plan, pages, events));
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, e.status || 500, { error: e.message });
  }
});

const port = Number(process.env.PORT || 8080);
server.listen(port, () => console.log(`mock on http://localhost:${port}`));
