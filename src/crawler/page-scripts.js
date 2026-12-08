// Functions that run inside the crawled page (passed to page.evaluate as source strings).

// Interactive elements above maxY, numbered, with centre coordinates in page pixels.
export const EXTRACT_ELEMENTS = `(maxY) => {
  const out = [];
  const host = location.hostname.replace(/^www\\./, '');
  const sy = window.scrollY, sx = window.scrollX;
  const txt = el => (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const visible = el => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const push = (el, kind, extra, prio) => {
    const r = el.getBoundingClientRect();
    const top = r.top + sy;
    if (top > maxY) return;
    out.push({ kind, text: txt(el), cx: Math.round(r.left + sx + r.width / 2), cy: Math.round(Math.min(top + r.height / 2, maxY - 2)), prio, ...extra });
  };
  const inForm = new Set();
  document.querySelectorAll('form').forEach((f, i) => {
    if (!visible(f)) return;
    const fields = [...f.querySelectorAll('input, select, textarea')].filter(x => x.type !== 'hidden').map(x => x.name || x.id || x.type).filter(Boolean).slice(0, 12);
    f.querySelectorAll('input, select, textarea, button').forEach(x => inForm.add(x));
    const name = f.getAttribute('name') || f.id || f.getAttribute('aria-label') || ('form_' + (i + 1));
    push(f, fields.some(n => /search|zoek|q$/i.test(n)) ? 'search_form' : 'form', { name, fields: fields.join(', ') }, 0);
  });
  document.querySelectorAll('button, input[type=submit], [role=button]').forEach(el => {
    if (!visible(el)) return;
    push(el, inForm.has(el) ? 'form_button' : 'button', {}, 1);
  });
  document.querySelectorAll('select').forEach(el => {
    if (!visible(el) || inForm.has(el)) return;
    push(el, 'select', { name: el.name || el.id || '' }, 1);
  });
  document.querySelectorAll('a[href]').forEach(el => {
    if (!visible(el)) return;
    const href = el.href || '';
    let kind = 'link', prio = 4, outbound = false;
    if (/^tel:|^mailto:|wa\\.me|whatsapp/i.test(href)) { kind = 'contact_link'; prio = 1; }
    else {
      try { outbound = new URL(href).hostname.replace(/^www\\./, '') !== host; } catch (e) {}
      if (outbound) { kind = 'outbound_link'; prio = 2; }
      else if (/btn|button|cta/i.test(el.className || '')) { kind = 'cta_link'; prio = 2; }
      else if (el.closest('nav, header')) { kind = 'nav_link'; prio = 5; }
    }
    if (/\\.pdf($|\\?)/i.test(href)) { kind = 'download_link'; prio = 2; }
    push(el, kind, { href: href.slice(0, 160), outbound }, prio);
  });
  // Keep the most relevant 60, then number them top-to-bottom.
  const seen = new Set();
  const dedup = out.filter(e => { const k = e.kind + '|' + e.text + '|' + (e.href || ''); if (seen.has(k)) return false; seen.add(k); return true; });
  return dedup.sort((a, b) => a.prio - b.prio || a.cy - b.cy).slice(0, 60).sort((a, b) => a.cy - b.cy || a.cx - b.cx)
    .map((e, i) => { const { prio, ...rest } = e; return { index: i + 1, ...rest }; });
}`;

// Tracking already on the page: GTM / GA4 ids and events in the dataLayer.
export const EXISTING_TRACKING = `() => {
  const ids = Object.keys(window.google_tag_manager || {}).filter(k => /^(GTM|G|AW|DC)-/.test(k));
  const events = (window.dataLayer || [])
    .filter(x => x && typeof x === 'object' && !Array.isArray(x) && typeof x.event === 'string' && !/^gtm\\./.test(x.event))
    .map(x => ({ event: x.event, keys: Object.keys(x).filter(k => k !== 'event' && !/^gtm/.test(k)).slice(0, 15) }));
  return { ids, events };
}`;

// Click away the cookie banner, so screenshots show the page and not the consent wall.
export const COOKIE_SELECTORS = [
  '#onetrust-accept-btn-handler',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#CybotCookiebotDialogBodyButtonAccept',
  'button#didomi-notice-agree-button',
  '.cky-btn-accept',
  '[data-cookiefirst-action="accept"]',
  'button[aria-label*="accept" i]'
];
export const COOKIE_TEXT = /^(alle(s)? (cookies )?accepteren|accepteer( alle)?( cookies)?|akkoord|ja,? (ik ga akkoord|prima)|accept( all)?( cookies)?|allow all|agree|ok(é|e)?|toestaan|alle cookies toestaan)$/i;
