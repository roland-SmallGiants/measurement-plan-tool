// Exports: CSV (opens in Google Sheets / Excel) and a GTM-ready JSON spec for developers.
import { METHODS, methodOf, attributeSnippet, dataLayerSnippet, attrName, ATTR_EVENT, GTM_LISTENER } from './implementation.js';

const CSV_COLS = [
  ['stage', 'Stage'], ['page', 'Page'], ['url_pattern', 'URL pattern'], ['name', 'Event'],
  ['trigger_desc', 'Trigger'], ['params', 'Parameters'], ['kpi', 'KPI'], ['conversion', 'Conversion'], ['implementation_label', 'Implementation'], ['attributes', 'Data attributes'],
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
        implementation_label: METHODS[methodOf(e)],
        attributes: methodOf(e) === 'datalayer' ? '' : [ATTR_EVENT + '="' + e.name + '"', ...parseParams(e).map(p => attrName(p.name) + '="' + (p.value_example || '…') + '"')].join(' '),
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
    gtm_setup: rows.some(r => methodOf(r) !== 'datalayer') ? {
      data_attributes: {
        how_it_works: `Developers add ${ATTR_EVENT}="<event name>" plus data-track-<parameter> attributes (underscores become hyphens) to the clicked element. One Custom HTML tag turns those clicks into dataLayer events, so GA4 tags are the same whether the site uses attributes or dataLayer.push().`,
        listener_tag: { type: 'Custom HTML', trigger: 'All Pages (DOM Ready)', html: GTM_LISTENER }
      },
      ga4_tags: 'One GA4 Event tag per event (or one tag with {{Event}} as name), on a Custom Event trigger with the event name, parameters from Data Layer Variables.'
    } : null,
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
      implementation: {
        preferred: methodOf(r),
        options: methodOf(r) === 'datalayer' ? ['datalayer'] : ['data_attribute', 'datalayer'],
        data_attribute_example: methodOf(r) === 'datalayer' ? null : attributeSnippet(r.name, r.paramList),
        datalayer_example: dataLayerSnippet(r.name, r.paramList)
      },
      datalayer_example: {
        event: r.name,
        ...Object.fromEntries(r.paramList.map(p => [p.name, p.value_example || '<' + p.name + '>']))
      },
      ga4: { event_name: r.name, parameters: r.paramList.map(p => p.name), mark_as_key_event: r.conversion_type === 'macro' }
    }))
  };
}
