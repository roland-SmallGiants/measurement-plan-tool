import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { query, insert, insertMany, update, log, T } from './bq.js';
import { iapUser, isTaxonomyAdmin } from './auth.js';
import { saveScreenshot, streamScreenshot } from './storage.js';
import { toCsv, toGtmSpec } from './export.js';
import { checkEventName, checkParams, resolveProfile, toSnake } from './naming.js';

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

const wrap = fn => (req, res, next) => fn(req, res, next).catch(next);
const now = () => new Date();
const id = () => randomUUID();

// ---------- taxonomy ----------

let taxCache = { at: 0, data: null };
async function loadTaxonomy(force = false) {
  if (!force && taxCache.data && Date.now() - taxCache.at < 60_000) return taxCache.data;
  const rows = await query(`SELECT * FROM ${T('taxonomy_current')}`);
  const profiles = rows.map(r => ({
    profile_id: r.profile_id, version: Number(r.version), name: r.name, extends: r.extends,
    objects: JSON.parse(r.objects_json || '[]'), params: JSON.parse(r.params_json || '[]'),
    verbs: (r.verbs || '').split(',').filter(Boolean), notes: r.notes, created_by: r.created_by, created_at: r.created_at
  }));
  const verbs = profiles.find(p => p.profile_id === 'core')?.verbs || profiles[0]?.verbs || [];
  taxCache = { at: Date.now(), data: { profiles, verbs } };
  return taxCache.data;
}

async function resolved(profileId) {
  const { profiles, verbs } = await loadTaxonomy();
  const p = profiles.find(x => x.profile_id === profileId);
  if (!p) throw Object.assign(new Error(`Unknown market profile ${profileId}`), { status: 400 });
  return { resolved: resolveProfile(p, profiles), verbs, version: p.version };
}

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
  const b = req.body || {};
  if (!b.title || !b.profile_id) return res.status(400).json({ error: 'title and profile_id are required' });
  const { version } = await resolved(b.profile_id);
  const plan = {
    plan_id: id(), title: b.title, client: b.client || '', site_url: b.site_url || '',
    profile_id: b.profile_id, taxonomy_version: version, status: 'draft', version_label: 'v0.1',
    created_by: req.user, created_at: now(), updated_by: req.user, updated_at: now(), deleted: false
  };
  await insert('plans', plan);
  // Start every plan with the usual journey skeleton, so the journey view is never empty.
  const skeleton = (b.stages && b.stages.length ? b.stages : ['Discover', 'Consider', 'Apply', 'Convert']);
  await insertMany('pages', skeleton.map((stage, i) => ({
    page_id: id(), plan_id: plan.plan_id, name: stage === 'Discover' ? 'Home' : `${stage} page`, url_pattern: '/',
    stage, position: i, updated_by: req.user, updated_at: now(), deleted: false
  })));
  await log(req.user, plan.plan_id, 'plan', plan.plan_id, 'create', b);
  res.status(201).json(plan);
}));

async function loadPlan(planId) {
  const [plan] = await query(`SELECT * FROM ${T('plans')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE)`, { id: planId });
  if (!plan) throw Object.assign(new Error('Plan not found'), { status: 404 });
  const pages = await query(`SELECT * FROM ${T('pages')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE) ORDER BY position`, { id: planId });
  const events = await query(`SELECT * FROM ${T('events')} WHERE plan_id = @id AND NOT IFNULL(deleted, FALSE) ORDER BY position`, { id: planId });
  return { plan, pages, events };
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

const EVENT_FIELDS = ['page_id', 'name', 'trigger_desc', 'business_question', 'kpi', 'status', 'pin_x', 'pin_y', 'params', 'owner', 'destinations', 'notes', 'position'];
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
  return { fields: f, check };
}

app.post('/api/plans/:id/events', wrap(async (req, res) => {
  const { fields, check } = await prepareEvent(req.params.id, req.body);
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

// ---------- exports ----------

const fileName = plan => `${toSnake(plan.client || 'client')}_${toSnake(plan.title)}_${plan.version_label || ''}`.replace(/_+$/, '');

app.get('/api/plans/:id/export.csv', wrap(async (req, res) => {
  const { plan, pages, events } = await loadPlan(req.params.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(plan)}.csv"`);
  res.send(toCsv(plan, pages, events));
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
