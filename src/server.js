import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { query, insert, insertMany, update, log, T } from './bq.js';
import { iapUser, isTaxonomyAdmin } from './auth.js';
import { saveScreenshot, streamScreenshot } from './storage.js';
import { toCsv, toGtmSpec } from './export.js';
import { toGtmContainer } from './gtm.js';
import { runCrawlJob } from './jobs.js';
import { checkEventName, checkParams, toSnake } from './naming.js';
import { loadTaxonomy, resolved } from './taxonomy.js';
import { METHODS, defaultMethod } from './implementation.js';

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const pub = fileURLToPath(new URL('../public', import.meta.url));
const src = fileURLToPath(new URL('.', import.meta.url));

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.get('/healthz', (req, res) => res.send('ok'));
app.use(iapUser);
app.use(express.static(pub));
// The naming check runs in the browser too, from the very same file.
app.get('/naming.js', (req, res) => res.sendFile('naming.js', { root: src }));
app.get('/implementation.js', (req, res) => res.sendFile('implementation.js', { root: src }));

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const now = () => new Date();
const id = () => randomUUID();

// ---------- taxonomy ----------

app.get('/api/me', (req, res) => res.json({ email: req.user, taxonomyAdmin: isTaxonomyAdmin(req.user) }));

app.get('/api/taxonomy', wrap(async (req, res) => res.json(await loadTaxonomy())));

app.get('/api/taxonomy/:profile/history', wrap(async (req, res) => {
  res.json(await query(
    `SELECT profile_id, version, notes, created_by, created_at FROM ${T('taxonomy')} WHERE profile_id = @p ORDER BY version DESC`,
    { p: req.params.profile }
  ));
}));

// Publish a new version of a profile (append-only).
app.post('/api/taxonomy/:profile', wrap(async (req, res) => {
  if (!isTaxonomyAdmin(req.user)) return res.status(403).json({ error: 'Only taxonomy admins can publish' });
  const profile_id = toSnake(req.params.profile);
  const { name, objects, params, verbs, notes } = req.body || {};
  if (!Array.isArray(objects) || !Array.isArray(params)) return res.status(400).json({ error: 'objects and params are required' });
  for (const o of objects) {
    if (o.name !== toSnake(o.name)) return res.status(400).json({ error: `Object "${o.name}" must be snake_case` });
  }
  for (const p of params) {
    if (p.name !== toSnake(p.name)) return res.status(400).json({ error: `Parameter "${p.name}" must be snake_case` });
  }
  const { profiles } = await loadTaxonomy(true);
  const current = profiles.find(p => p.profile_id === profile_id);
  const version = (current?.version || 0) + 1;
  const row = {
    profile_id, version, name: name || current?.name || profile_id,
    extends: profile_id === 'core' ? null : (current?.extends ?? 'core'),
    objects_json: JSON.stringify(objects), params_json: JSON.stringify(params),
    verbs: (verbs || current?.verbs || []).join(','), status: 'published', notes: notes || '',
    created_by: req.user, created_at: now()
  };
  await insert('taxonomy', row);
  await log(req.user, null, 'taxonomy', profile_id, 'publish', { version, notes });
  await loadTaxonomy(true);
  res.json({ profile_id, version });
}));

app.post('/api/check', wrap(async (req, res) => {
  const { profile_id, name, params } = req.body || {};
  const { resolved: r, verbs } = await resolved(profile_id);
  const ev = checkEventName(name, r, verbs);
  res.json({ event: ev, params: checkParams(params || [], ev, r) });
}));

// ---------- plans ----------

app.get('/api/plans', wrap(async (req, res) => {
  res.json(await query(`
    SELECT p.*, IFNULL(c.event_count, 0) AS event_count, IFNULL(c.validated_count, 0) AS validated_count
    FROM ${T('plans')} p
    LEFT JOIN (
      SELECT plan_id, COUNT(*) AS event_count, COUNTIF(status = 'validated') AS validated_count
      FROM ${T('events')} WHERE NOT IFNULL(deleted, FALSE) GROUP BY plan_id
    ) c USING (plan_id)
    WHERE NOT IFNULL(p.deleted, FALSE) ORDER BY p.updated_at DESC`));
}));

app.post('/api/plans', wrap(async (req, res) => {
  res.status(201).json(await createPlan(req.body || {}, req.user));
}));

async function createPlan(b, user) {
  if (!b.title || !b.profile_id) throw Object.assign(new Error('title and profile_id are required'), { status: 400 });
  const { version } = await resolved(b.profile_id);
  const plan = {
    plan_id: id(), title: b.title, client: b.client || '', site_url: b.site_url || '',
    profile_id: b.profile_id, taxonomy_version: version, status: 'draft', version_label: 'v0.1',
    created_by: user, created_at: now(), updated_by: user, updated_at: now(), deleted: false
  };
  await insert('plans', plan);
  // Start every plan with the usual journey skeleton, so the journey view is never empty.
  const skeleton = b.skeleton === false ? [] : (b.stages && b.stages.length ? b.stages : ['Discover', 'Consider', 'Apply', 'Convert']);
  await insertMany('pages', skeleton.map((stage, i) => ({
    page_id: id(), plan_id: plan.plan_id, name: stage === 'Discover' ? 'Home' : `${stage} page`, url_pattern: '/',
    stage, position: i, updated_by: user, updated_at: now(), deleted: false
  })));
  log(user, plan.plan_id, 'plan', plan.plan_id, 'create', b);
  return plan;
}

async function loadPlan(planId) {
  const [plan] = await query(`SELECT * FROM ${T('plans')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE)`, { id: planId });
  if (!plan) throw Object.assign(new Error('Plan not found'), { status: 404 });
  const pages = await query(`SELECT * FROM ${T('pages')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE) ORDER BY position`, { id: planId });
  const events = await query(`SELECT * FROM ${T('events')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE) ORDER BY position`, { id: planId });
  const [crawl] = await query(`
    SELECT c.crawl_id, c.status, COUNTIF(s.status = 'pending') AS pending
    FROM ${T('crawls')} c LEFT JOIN ${T('suggestions')} s USING (crawl_id)
    WHERE c.plan_id = @id GROUP BY c.crawl_id, c.status, c.created_at ORDER BY c.created_at DESC LIMIT 1`, { id: planId });
  return { plan, pages, events, crawl: crawl || null };
}

app.get('/api/plans/:id', wrap(async (req, res) => res.json(await loadPlan(req.params.id))));

app.patch('/api/plans/:id', wrap(async (req, res) => {
  const allowed = ['title', 'client', 'site_url', 'status', 'version_label'];
  const f = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  await update('plans', req.params.id, { ...f, updated_by: req.user, updated_at: now() });
  await log(req.user, req.params.id, 'plan', req.params.id, 'update', f);
  res.json({ ok: true });
}));

app.delete('/api/plans/:id', wrap(async (req, res) => {
  await update('plans', req.params.id, { deleted: true, updated_by: req.user, updated_at: now() });
  await log(req.user, req.params.id, 'plan', req.params.id, 'delete');
  res.json({ ok: true });
}));

app.get('/api/plans/:id/changelog', wrap(async (req, res) => {
  res.json(await query(`SELECT * FROM ${T('changelog')} WHERE plan_id = @id ORDER BY ts DESC LIMIT 200`, { id: req.params.id }));
}));

// ---------- pages ----------

app.post('/api/plans/:id/pages', wrap(async (req, res) => {
  const b = req.body || {};
  const page = {
    page_id: id(), plan_id: req.params.id, name: b.name || 'New page', url_pattern: b.url_pattern || '',
    stage: b.stage || '', position: Number.isFinite(b.position) ? b.position : 99,
    updated_by: req.user, updated_at: now(), deleted: false
  };
  await insert('pages', page);
  await log(req.user, req.params.id, 'page', page.page_id, 'create', b);
  res.status(201).json(page);
}));

app.patch('/api/pages/:id', wrap(async (req, res) => {
  const allowed = ['name', 'url_pattern', 'stage', 'position'];
  const f = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => allowed.includes(k)));
  await update('pages', req.params.id, { ...f, updated_by: req.user, updated_at: now() });
  await log(req.user, req.body?.plan_id || null, 'page', req.params.id, 'update', f);
  res.json({ ok: true });
}));

app.delete('/api/pages/:id', wrap(async (req, res) => {
  await update('pages', req.params.id, { deleted: true, updated_by: req.user, updated_at: now() });
  await log(req.user, null, 'page', req.params.id, 'delete');
  res.json({ ok: true });
}));

app.post('/api/pages/:id/screenshot', upload.single('file'), wrap(async (req, res) => {
  const [page] = await query(`SELECT plan_id FROM ${T('pages')} WHERE page_id = @id`, { id: req.params.id });
  if (!page) return res.status(404).json({ error: 'Page not found' });
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const path = await saveScreenshot(page.plan_id, req.params.id, req.file);
  await update('pages', req.params.id, { screenshot_path: path, updated_by: req.user, updated_at: now() });
  await log(req.user, page.plan_id, 'page', req.params.id, 'screenshot', { path });
  res.json({ screenshot_path: path });
}));

app.get('/api/screenshot', (req, res) => streamScreenshot(String(req.query.path || ''), res));

// ---------- events ----------

// "Last updated" on the plan is cosmetic, so it is written in the background.
function touchPlan(planId, user) {
  update('plans', planId, { updated_by: user, updated_at: now() }).catch(e => console.error('touchPlan failed', e.message));
}

const EVENT_FIELDS = ['page_id', 'name', 'trigger_desc', 'business_question', 'kpi', 'conversion_type', 'implementation', 'status', 'pin_x', 'pin_y', 'params', 'owner', 'destinations', 'notes', 'position'];
const STATUSES = ['to_build', 'live', 'validated', 'needs_approval'];

// Runs the naming check on every save. Formatting is fixed automatically; unknown terms are
// saved with status needs_approval so they show up for the data lead; invalid names are refused.
async function prepareEvent(planId, body) {
  const [plan] = await query(`SELECT profile_id FROM ${T('plans')} WHERE plan_id = @id`, { id: planId });
  if (!plan) throw Object.assign(new Error('Plan not found'), { status: 404 });
  const f = Object.fromEntries(Object.entries(body || {}).filter(([k]) => EVENT_FIELDS.includes(k)));
  let check = null;
  if (f.name !== undefined) {
    const { resolved: r, verbs } = await resolved(plan.profile_id);
    check = checkEventName(f.name, r, verbs);
    if (check.verdict === 'invalid') throw Object.assign(new Error(check.messages.join(' ')), { status: 400, check });
    f.name = check.name;
    f.object = check.object;
    f.action = check.action;
    f.naming_verdict = check.verdict === 'fixed' ? 'valid' : check.verdict;
    if (check.verdict === 'new_term') f.status = 'needs_approval';
    if (f.params) check.paramIssues = checkParams(f.params, check, r);
  }
  if (f.params) {
    f.params_json = JSON.stringify(f.params.map(p => ({ ...p, name: toSnake(p.name) })));
    delete f.params;
  }
  if (f.status && !STATUSES.includes(f.status)) throw Object.assign(new Error('Unknown status'), { status: 400 });
  if (f.implementation !== undefined) {
    if (f.implementation && !METHODS[f.implementation]) throw Object.assign(new Error('implementation must be data_attribute, datalayer or dev_choice'), { status: 400 });
    f.implementation = f.implementation || null;
  }
  if (f.conversion_type !== undefined) {
    if (!['', null, 'micro', 'macro'].includes(f.conversion_type)) throw Object.assign(new Error('conversion_type must be micro, macro or empty'), { status: 400 });
    f.conversion_type = f.conversion_type || null;
  }
  return { fields: f, check };
}

app.post('/api/plans/:id/events', wrap(async (req, res) => {
  const { fields, check } = await prepareEvent(req.params.id, req.body);
  if (!fields.implementation) fields.implementation = defaultMethod(fields.action);
  const ev = {
    status: 'to_build', destinations: 'GA4, BigQuery', position: 99, ...fields,
    event_id: id(), plan_id: req.params.id, updated_by: req.user, updated_at: now(), deleted: false
  };
  await insert('events', ev);
  touchPlan(req.params.id, req.user);
  await log(req.user, req.params.id, 'event', ev.event_id, 'create', req.body);
  res.status(201).json({ event: ev, check });
}));

app.patch('/api/events/:id', wrap(async (req, res) => {
  const [ev] = await query(`SELECT plan_id FROM ${T('events')} WHERE event_id = @id`, { id: req.params.id });
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  const { fields, check } = await prepareEvent(ev.plan_id, req.body);
  await update('events', req.params.id, { ...fields, updated_by: req.user, updated_at: now() });
  touchPlan(ev.plan_id, req.user);
  await log(req.user, ev.plan_id, 'event', req.params.id, 'update', req.body);
  res.json({ ok: true, fields, check });
}));

app.delete('/api/events/:id', wrap(async (req, res) => {
  const [ev] = await query(`SELECT plan_id FROM ${T('events')} WHERE event_id = @id`, { id: req.params.id });
  await update('events', req.params.id, { deleted: true, updated_by: req.user, updated_at: now() });
  await log(req.user, ev?.plan_id || null, 'event', req.params.id, 'delete');
  res.json({ ok: true });
}));


// ---------- crawls & AI suggestions ----------

app.post('/api/crawls', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.permission) return res.status(400).json({ error: 'Confirm that the client gave permission to crawl the site.' });
  let site;
  try { site = new URL(b.site_url); } catch { return res.status(400).json({ error: 'Enter a full website URL, starting with https://' }); }
  if (!/^https?:$/.test(site.protocol)) return res.status(400).json({ error: 'Only http(s) URLs can be crawled.' });
  const host = site.hostname.replace(/^www\./, '');
  const plan = await createPlan({
    title: b.title || host, client: b.client || host, site_url: site.toString(), profile_id: b.profile_id, skeleton: false
  }, req.user);
  const crawl = {
    crawl_id: id(), plan_id: plan.plan_id, site_url: site.toString(), profile_id: b.profile_id,
    focus: JSON.stringify(Array.isArray(b.focus) ? b.focus.slice(0, 20) : []), hints: String(b.hints || '').slice(0, 4000),
    gtm_id: String(b.gtm_id || '').trim(), max_pages: Math.min(Math.max(Number(b.max_pages) || 60, 1), 200),
    skip_paths: String(b.skip_paths || ''), status: 'queued', pages_found: 0, templates_found: 0,
    templates_total: 0, templates_analysed: 0, created_by: req.user, created_at: now(), updated_at: now()
  };
  await insert('crawls', crawl);
  try {
    await runCrawlJob(crawl.crawl_id);
  } catch (e) {
    console.error('starting crawler job failed', e.message);
    await update('crawls', crawl.crawl_id, { status: 'failed', message: 'Could not start the crawler job: ' + (e.response?.data?.error?.message || e.message), updated_at: now() });
  }
  log(req.user, plan.plan_id, 'crawl', crawl.crawl_id, 'create', { site_url: crawl.site_url, focus: b.focus, hints: b.hints });
  res.status(201).json({ crawl_id: crawl.crawl_id, plan_id: plan.plan_id });
}));

app.get('/api/crawls/:id', wrap(async (req, res) => {
  const [crawl] = await query(`SELECT * FROM ${T('crawls')} WHERE crawl_id = @id`, { id: req.params.id });
  if (!crawl) return res.status(404).json({ error: 'Crawl not found' });
  const suggestions = ['done', 'failed'].includes(crawl.status)
    ? await query(`SELECT * FROM ${T('suggestions')} WHERE crawl_id = @id ORDER BY page_id, position`, { id: req.params.id })
    : [];
  const pages = await query(`SELECT * FROM ${T('pages')} WHERE plan_id = @p AND NOT IFNULL(deleted, FALSE) ORDER BY position`, { p: crawl.plan_id });
  res.json({ crawl, suggestions, pages });
}));

function suggestionToEvent(s, user) {
  let params = [];
  try { params = JSON.parse(s.params_json || '[]'); } catch { /* keep empty */ }
  return {
    name: s.name, page_id: s.page_id, trigger_desc: s.trigger_desc, business_question: s.business_question,
    kpi: s.kpi, conversion_type: s.conversion_type || null, params, pin_x: s.pin_x, pin_y: s.pin_y, status: s.already_live ? 'live' : 'to_build',
    notes: s.reason ? 'AI suggestion: ' + s.reason : ''
  };
}

// Accept one or more suggestions: each becomes an event with event_id = suggestion_id.
async function acceptSuggestions(ids, user) {
  if (!ids.length) return [];
  const rows = await query(`SELECT * FROM ${T('suggestions')} WHERE suggestion_id IN UNNEST(@ids) AND status = 'pending'`, { ids });
  if (!rows.length) return [];
  const events = [];
  for (const s of rows) {
    const { fields } = await prepareEvent(s.plan_id, suggestionToEvent(s, user));
    if (!fields.implementation) fields.implementation = defaultMethod(fields.action);
    events.push({ destinations: 'GA4, BigQuery', position: s.position ?? 99, ...fields, event_id: s.suggestion_id, plan_id: s.plan_id, updated_by: user, updated_at: now(), deleted: false });
  }
  for (let i = 0; i < events.length; i += 40) await insertMany('events', events.slice(i, i + 40));
  await query(`UPDATE ${T('suggestions')} SET status = 'accepted', decided_by = @u, decided_at = CURRENT_TIMESTAMP() WHERE suggestion_id IN UNNEST(@ids)`,
    { u: user, ids: rows.map(r => r.suggestion_id) });
  touchPlan(rows[0].plan_id, user);
  log(user, rows[0].plan_id, 'suggestion', rows.map(r => r.suggestion_id).join(','), 'accept');
  return events.map(e => e.event_id);
}

app.post('/api/suggestions/:id/accept', wrap(async (req, res) => {
  const ids = await acceptSuggestions([req.params.id], req.user);
  if (!ids.length) return res.status(409).json({ error: 'Already decided' });
  res.json({ event_id: ids[0] });
}));

app.post('/api/suggestions/:id/reject', wrap(async (req, res) => {
  await query(`UPDATE ${T('suggestions')} SET status = 'rejected', decided_by = @u, decided_at = CURRENT_TIMESTAMP() WHERE suggestion_id = @id AND status = 'pending'`, { u: req.user, id: req.params.id });
  res.json({ ok: true });
}));

app.post('/api/suggestions/:id/reopen', wrap(async (req, res) => {
  await query(`UPDATE ${T('suggestions')} SET status = 'pending', decided_by = @u, decided_at = CURRENT_TIMESTAMP() WHERE suggestion_id = @id AND status = 'rejected'`, { u: req.user, id: req.params.id });
  res.json({ ok: true });
}));

// Accept every pending suggestion whose name is valid in the taxonomy (new terms stay for review).
app.post('/api/crawls/:id/accept-valid', wrap(async (req, res) => {
  const rows = await query(`SELECT suggestion_id FROM ${T('suggestions')} WHERE crawl_id = @id AND status = 'pending' AND naming_verdict = 'valid'`, { id: req.params.id });
  const ids = await acceptSuggestions(rows.map(r => r.suggestion_id), req.user);
  res.json({ accepted: ids.length });
}));

// ---------- exports ----------

const fileName = plan => `${toSnake(plan.client || 'client')}_${toSnake(plan.title)}_${plan.version_label || ''}`.replace(/_+$/, '');

app.get('/api/plans/:id/export.csv', wrap(async (req, res) => {
  const { plan, pages, events } = await loadPlan(req.params.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(plan)}.csv"`);
  res.send(toCsv(plan, pages, events));
}));

app.get('/api/plans/:id/export.gtm-container.json', wrap(async (req, res) => {
  const { plan, events } = await loadPlan(req.params.id);
  const id = String(req.query.measurement_id || '').trim();
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(plan)}_gtm_container.json"`);
  res.json(toGtmContainer(plan, events, /^G-[A-Z0-9]+$/i.test(id) ? { measurementId: id.toUpperCase() } : {}));
}));

app.get('/api/plans/:id/export.gtm.json', wrap(async (req, res) => {
  const { plan, pages, events } = await loadPlan(req.params.id);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(plan)}_gtm_spec.json"`);
  res.json(toGtmSpec(plan, pages, events));
}));

// ---------- errors ----------

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message, check: err.check });
});

app.listen(config.port, () => console.log(`measurement-plan-tool listening on ${config.port}`));
