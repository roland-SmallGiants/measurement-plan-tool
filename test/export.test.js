import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toGtmSpec } from '../src/export.js';

const plan = { title: 'Site', client: 'Acme', profile_id: 'werken_bij', taxonomy_version: 1, version_label: 'v1' };
const pages = [{ page_id: 'p1', name: 'Vacancy detail', stage: 'Consider', position: 1, url_pattern: '/v/[slug]' }];
const events = [
  { event_id: 'a', page_id: 'p1', name: 'application_submit', conversion_type: 'macro', kpi: 'Applications', params_json: '[]', status: 'to_build' },
  { event_id: 'b', page_id: 'p1', name: 'application_start', conversion_type: 'micro', trigger_desc: '=cmd', params_json: '[{"name":"vacancy_id"}]', status: 'live' }
];

test('csv has conversion column and neutralises formulas', () => {
  const csv = toCsv(plan, pages, events);
  assert.ok(csv.includes('Conversion'));
  assert.ok(csv.includes('Macro conversion'));
  assert.ok(csv.includes("'=cmd"));
});

test('gtm spec lists KPIs and key events', () => {
  const spec = toGtmSpec(plan, pages, events);
  assert.deepEqual(spec.kpis.macro_conversions.map(k => k.event), ['application_submit']);
  assert.deepEqual(spec.kpis.micro_conversions.map(k => k.event), ['application_start']);
  assert.equal(spec.events.find(e => e.event === 'application_submit').ga4.mark_as_key_event, true);
});
