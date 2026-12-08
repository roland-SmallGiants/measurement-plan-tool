import { chromium } from 'playwright';
import { normaliseUrl, shouldVisit, compileSkip, parseRobots } from './templates.js';
import { EXTRACT_ELEMENTS, EXISTING_TRACKING, COOKIE_SELECTORS, COOKIE_TEXT } from './page-scripts.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 mpt-crawler/1.0 (+Small Giants measurement plan tool)';
export const VIEWPORT = { width: 1366, height: 900 };
export const MAX_SHOT_HEIGHT = 3000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function openBrowser() {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: VIEWPORT, userAgent: UA, locale: 'nl-NL', timezoneId: 'Europe/Amsterdam' });
  return { browser, context };
}

export async function dismissCookies(page) {
  for (const sel of COOKIE_SELECTORS) {
    const el = page.locator(sel).first();
    if (await el.isVisible().catch(() => false)) { await el.click({ timeout: 2000 }).catch(() => {}); await sleep(500); return true; }
  }
  const buttons = page.locator('button, a[role=button], [role=button]');
  const n = Math.min(await buttons.count().catch(() => 0), 80);
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    const t = ((await b.innerText().catch(() => '')) || '').trim();
    if (t && t.length < 40 && COOKIE_TEXT.test(t) && await b.isVisible().catch(() => false)) {
      await b.click({ timeout: 2000 }).catch(() => {});
      await sleep(500);
      return true;
    }
  }
  return false;
}

async function load(page, url) {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  return res;
}

/**
 * Breadth-first crawl of one site. Returns { pages: [{url, title}], existing: {ids, events} }.
 * Polite: robots.txt is respected, one page at a time with a short pause.
 */
export async function crawlSite(context, { startUrl, maxPages = 60, skipPaths = '', onProgress = () => {} }) {
  const start = normaliseUrl(startUrl, startUrl);
  const skip = compileSkip(skipPaths);
  let robots = null;
  try {
    const r = await context.request.get(new URL('/robots.txt', start).toString(), { timeout: 10000 });
    if (r.ok()) robots = parseRobots(await r.text());
  } catch { /* no robots.txt */ }

  const page = await context.newPage();
  const queue = [start];
  const queued = new Set(queue);
  const pages = [];
  const ids = new Set();
  const events = new Map();
  let cookiesDone = false;

  while (queue.length && pages.length < maxPages) {
    const url = queue.shift();
    try {
      const res = await load(page, url);
      if (!res || res.status() >= 400) continue;
      if (!cookiesDone) { cookiesDone = await dismissCookies(page); }
      const finalUrl = normaliseUrl(page.url(), page.url());
      if (!shouldVisit(finalUrl, start, skip, robots)) continue;
      if (pages.some(p => p.url === finalUrl)) continue;
      pages.push({ url: finalUrl, title: (await page.title()).slice(0, 120) });

      const t = await page.evaluate(EXISTING_TRACKING).catch(() => ({ ids: [], events: [] }));
      t.ids.forEach(i => ids.add(i));
      for (const e of t.events) events.set(e.event, [...new Set([...(events.get(e.event) || []), ...e.keys])]);

      const links = await page.$$eval('a[href]', as => as.map(a => a.href)).catch(() => []);
      for (const l of links) {
        const n = normaliseUrl(l, finalUrl);
        if (n && !queued.has(n) && shouldVisit(n, start, skip, robots)) { queued.add(n); queue.push(n); }
      }
      if (pages.length % 5 === 0) await onProgress(pages.length);
    } catch (e) {
      console.warn('crawl failed for', url, e.message);
    }
    await sleep(400);
  }
  await page.close();
  await onProgress(pages.length);
  return { pages, existing: { tag_ids: [...ids], datalayer_events: [...events].map(([event, keys]) => ({ event, keys })) } };
}

/** Screenshot (top MAX_SHOT_HEIGHT px) and interactive elements of one URL. */
export async function capture(context, url) {
  const page = await context.newPage();
  try {
    await load(page, url);
    await dismissCookies(page);
    // Scroll down and back to trigger lazy-loaded content.
    await page.evaluate(async max => {
      for (let y = 0; y < Math.min(document.body.scrollHeight, max); y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
      window.scrollTo(0, 0);
    }, MAX_SHOT_HEIGHT);
    await page.waitForTimeout(500);
    const fullHeight = await page.evaluate(() => Math.max(document.body.scrollHeight, document.documentElement.scrollHeight));
    const height = Math.max(Math.min(fullHeight, MAX_SHOT_HEIGHT), VIEWPORT.height);
    const buffer = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height } });
    const elements = await page.evaluate(`(${EXTRACT_ELEMENTS})(${height})`);
    return { url, title: (await page.title()).slice(0, 120), width: VIEWPORT.width, height, buffer, elements, screenshotBase64: buffer.toString('base64') };
  } finally {
    await page.close();
  }
}
