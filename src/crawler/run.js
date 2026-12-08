// Cloud Run Job entry point: crawls one site and drafts suggestions.
//   CRAWL_ID=<id> node src/crawler/run.js
import { randomUUID } from 'node:crypto';
import { query, insert, insertMany, update, T } from '../bq.js';
import { saveBuffer } from '../storage.js';
import { resolved } from '../taxonomy.js';
import { claude } from '../vertex.js';
import { openBrowser, crawlSite, capture } from './crawl.js';
import { groupTemplates, pickTemplates } from './templates.js';
import { SYSTEM, buildMessages, parseJson, toSuggestions } from './analyse.js';

const MAX_TEMPLATES = Number(process.env.MAX_TEMPLATES || 12);
const STAGE_ORDER = { Discover: 0, Consider: 1, Apply: 2, Convert: 3, '': 4 };

const crawlId = process.env.CRAWL_ID;
if (!crawlId) { console.error('CRAWL_ID missing'); process.exit(1); }

const now = () => new Date();
const setCrawl = f => update('crawls', crawlId, { ...f, updated_at: now() });

async function main() {
  const [crawl] = await query(`SELECT * FROM ${T('crawls')} WHERE crawl_id = @id`, { id: crawlId });
  if (!crawl) throw new Error('Crawl not found: ' + crawlId);
  crawl.focus = JSON.parse(crawl.focus || '[]');
  const { resolved: r, verbs } = await resolved(crawl.profile_id);

  await setCrawl({ status: 'crawling', message: '' });
  const { browser, context } = await openBrowser();
  const notes = [];
  try {
    const { pages, existing } = await crawlSite(context, {
      startUrl: crawl.site_url, maxPages: Number(crawl.max_pages) || 60, skipPaths: crawl.skip_paths,
      onProgress: n => setCrawl({ pages_found: n }).catch(() => {})
    });
    if (crawl.gtm_id && !existing.tag_ids.includes(crawl.gtm_id)) existing.expected_container = crawl.gtm_id;
    if (!pages.length) throw new Error('No pages could be loaded. Check the URL, or whether the site blocks crawlers.');

    const groups = groupTemplates(pages.map(p => p.url));
    const picked = pickTemplates(groups, MAX_TEMPLATES);
    await setCrawl({ status: 'analysing', pages_found: pages.length, templates_found: groups.length, templates_total: picked.length, templates_analysed: 0, existing_json: JSON.stringify(existing) });

    const results = [];
    let done = 0;
    for (const tpl of picked) {
      try {
        const shot = await capture(context, tpl.urls[0]);
        const path = `screenshots/${crawl.plan_id}/crawl-${crawlId}-${done}.jpg`;
        await saveBuffer(path, shot.buffer, 'image/jpeg');
        const { text } = await claude({ system: SYSTEM, messages: buildMessages({ template: tpl, page: shot, resolved: r, verbs, crawl, existing }), maxTokens: 4096 });
        const out = toSuggestions(parseJson(text), shot, r, verbs);
        results.push({ tpl, shot, path, out });
      } catch (e) {
        console.error('template failed', tpl.pattern, e.message);
        notes.push(`${tpl.pattern}: ${e.message}`);
      }
      done++;
      await setCrawl({ templates_analysed: done }).catch(() => {});
    }

    // Pages in journey order, then their suggestions.
    results.sort((a, b) => (STAGE_ORDER[a.out.stage] ?? 4) - (STAGE_ORDER[b.out.stage] ?? 4) || a.tpl.pattern.localeCompare(b.tpl.pattern));
    const pageRows = [];
    const sugRows = [];
    results.forEach((res, i) => {
      const page_id = randomUUID();
      pageRows.push({
        page_id, plan_id: crawl.plan_id, name: res.out.page_name || res.tpl.pattern, url_pattern: res.tpl.pattern,
        stage: res.out.stage, position: i, screenshot_path: res.path, updated_by: 'ai-crawler', updated_at: now(), deleted: false
      });
      res.out.suggestions.forEach((s, j) => sugRows.push({
        suggestion_id: randomUUID(), crawl_id: crawlId, plan_id: crawl.plan_id, page_id,
        name: s.name, naming_verdict: s.naming_verdict, trigger_desc: s.trigger_desc, business_question: s.business_question,
        kpi: s.kpi, conversion_type: s.conversion_type, params_json: JSON.stringify(s.params), param_issues_json: JSON.stringify(s.param_issues), reason: s.reason,
        already_live: s.already_live, pin_x: s.pin_x, pin_y: s.pin_y, position: j, status: 'pending', created_at: now()
      }));
    });
    await insertMany('pages', pageRows);
    // Keep each statement a reasonable size.
    for (let i = 0; i < sugRows.length; i += 40) await insertMany('suggestions', sugRows.slice(i, i + 40));
    await update('plans', crawl.plan_id, { site_url: crawl.site_url, updated_at: now(), updated_by: crawl.created_by });

    await setCrawl({
      status: results.length ? 'done' : 'failed',
      message: notes.length ? `Some pages could not be analysed: ${notes.join(' | ')}`.slice(0, 2000) : ''
    });
  } finally {
    await browser.close();
  }
}

main().then(() => process.exit(0)).catch(async e => {
  console.error(e);
  await setCrawl({ status: 'failed', message: String(e.message).slice(0, 2000) }).catch(() => {});
  process.exit(1);
});
