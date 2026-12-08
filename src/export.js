// Exports: CSV (opens in Google Sheets / Excel) and a GTM-ready JSON spec for developers.

const CSV_COLS = [
  ['stage', 'Stage'], ['page', 'Page'], ['url_pattern', 'URL pattern'], ['name', 'Event'],
  ['trigger_desc', 'Trigger'], ['params', 'Parameters'], ['kpi', 'KPI'], ['conversion', 'Conversion'],
  ['business_question', 'Business question'], ['status', 'Status'], ['owner', 'Owner'],
  ['destinations', 'Destinations'], ['notes', 'Notes']
];

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise formula injection when the CSV is opened in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n;]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

function parseParams(e) {
  try { return JSON.parse(e.params_json || '[]'); } catch { return []; }
}

export function planToRows(plan, pages, events) {
  const pageById = new Map(pages.map(p => [p.page_id, p]));
  return [...events]
    .sort((a, b) => {
      const pa = pageById.get(a.page_id), pb = pageById.get(b.page_id);
      return ((pa?.position ?? 999) - (pb?.position ?? 999)) || ((a.position ?? 0) - (b.position ?? 0));
    })
    .map(e => {
      const pg = pageById.get(e.page_id) || {};
      return {
        ...e,
        stage: pg.stage || '',
        page: pg.name || '',
        url_pattern: pg.url_pattern || '',
        conversion: e.conversion_type === 'macro' ? 'Macro conversion' : e.conversion_type === 'micro' ? 'Micro conversion' : '',
        params: parseParams(e).map(p => p.name).join(', '),
        paramList: parseParams(e)
      };
    });
}

export function toCsv(plan, pages, events) {
  const rows = planToRows(plan, pages, events);
  const lines = [CSV_COLS.map(c => csvCell(c[1])).join(',')];
  for (const r of rows) lines.push(CSV_COLS.map(c => csvCell(r[c[0]])).join(','));
  return '﻿' + lines.join('\r\n'); // BOM so Excel reads UTF-8
}

export function toGtmSpec(plan, pages, events) {
  const rows = planToRows(plan, pages, events);
  return {
    plan: {
      title: plan.title, client: plan.client, site_url: plan.site_url,
      market_profile: plan.profile_id, taxonomy_version: plan.taxonomy_version,
      version: plan.version_label, exported_at: new Date().toISOString()
    },
    kpis: {
      macro_conversions: rows.filter(r => r.conversion_type === 'macro').map(r => ({ event: r.name, kpi: r.kpi || null })),
      micro_conversions: rows.filter(r => r.conversion_type === 'micro').map(r => ({ event: r.name, kpi: r.kpi || null }))
    },
    events: rows.map(r => ({
      event: r.name,
      status: r.status,
      conversion_type: r.conversion_type || null,
      kpi: r.kpi || null,
      page: r.page,
      url_pattern: r.url_pattern,
      trigger: r.trigger_desc,
      parameters: r.paramList.map(p => ({ name: p.name, example: p.value_example || null, description: p.description || null })),
      datalayer_example: {
        event: r.name,
        ...Object.fromEntries(r.paramList.map(p => [p.name, p.value_example || '<' + p.name + '>']))
      },
      ga4: { event_name: r.name, parameters: r.paramList.map(p => p.name), mark_as_key_event: r.conversion_type === 'macro' }
    }))
  };
}
