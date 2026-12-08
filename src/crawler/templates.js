// Pure helpers for the crawler: URL normalisation, skip rules, robots.txt and
// grouping URLs into page templates (400 vacancy pages -> one /vacatures/[slug]).

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|pptx?|mp4|mp3|ics|xml|json|css|js)$/i;

export function normaliseUrl(href, base) {
  let u;
  try { u = new URL(href, base); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  u.hash = '';
  u.search = '';
  let p = u.pathname.replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  u.pathname = p;
  return u.toString();
}

export const sameSite = (a, b) => {
  const h = s => new URL(s).hostname.replace(/^www\./, '');
  try { return h(a) === h(b); } catch { return false; }
};

// skip patterns like "/blog/*, /en/*" (simple globs, * = anything)
export function compileSkip(skip) {
  const parts = (Array.isArray(skip) ? skip : String(skip || '').split(','))
    .map(s => s.trim()).filter(Boolean);
  const res = parts.map(g => new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'));
  return path => res.some(r => r.test(path));
}

export function shouldVisit(url, startUrl, skipFn, robots) {
  if (!url || !sameSite(url, startUrl)) return false;
  const path = new URL(url).pathname;
  if (SKIP_EXT.test(path)) return false;
  if (skipFn(path)) return false;
  if (robots && !robots(path)) return false;
  return true;
}

// Minimal robots.txt: Disallow rules for User-agent * (and our own agent name).
export function parseRobots(txt, agent = 'mpt-crawler') {
  const rules = [];
  let applies = false;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') applies = val === '*' || val.toLowerCase() === agent;
    else if (applies && key === 'disallow' && val) rules.push({ allow: false, path: val });
    else if (applies && key === 'allow' && val) rules.push({ allow: true, path: val });
  }
  const toRe = p => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  const compiled = rules.map(r => ({ ...r, re: toRe(r.path), len: r.path.length }));
  // Longest matching rule wins, as in Google's implementation.
  return path => {
    let best = null;
    for (const r of compiled) if (r.re.test(path) && (!best || r.len > best.len)) best = r;
    return best ? best.allow : true;
  };
}

const isVariable = seg => /\d/.test(seg) && /[a-z]/i.test(seg) || /^\d+$/.test(seg) || seg.length > 40 || (seg.match(/-/g) || []).length >= 4;

/**
 * Group URLs into templates. A path segment becomes [slug] when it looks like an id/slug,
 * or when its parent has 3+ children (a listing with detail pages).
 * Returns [{ pattern, urls: [...] }] sorted by pattern.
 */
export function groupTemplates(urls) {
  const paths = urls.map(u => ({ url: u, segs: new URL(u).pathname.split('/').filter(Boolean) }));
  const children = new Map();
  for (const { segs } of paths) {
    if (!segs.length) continue;
    const parent = '/' + segs.slice(0, -1).join('/');
    children.set(parent, (children.get(parent) || 0) + 1);
  }
  const groups = new Map();
  for (const { url, segs } of paths) {
    const pat = segs.map((s, i) => {
      const parent = '/' + segs.slice(0, i).join('/');
      const leaf = i === segs.length - 1;
      if (isVariable(s)) return '[slug]';
      if (leaf && i > 0 && (children.get(parent) || 0) >= 3) return '[slug]';
      return s;
    });
    const pattern = '/' + pat.join('/');
    if (!groups.has(pattern)) groups.set(pattern, []);
    groups.get(pattern).push(url);
  }
  return [...groups.entries()]
    .map(([pattern, list]) => ({ pattern, urls: list }))
    .sort((a, b) => a.pattern.localeCompare(b.pattern));
}

// Pick which templates to analyse with AI: home first, then the biggest groups, max n.
export function pickTemplates(groups, n = 12) {
  const home = groups.filter(g => g.pattern === '/');
  const rest = groups.filter(g => g.pattern !== '/').sort((a, b) => b.urls.length - a.urls.length || a.pattern.length - b.pattern.length);
  return [...home, ...rest].slice(0, n);
}
