import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJson, toSuggestions, buildMessages } from '../src/crawler/analyse.js';
import { resolveProfile } from '../src/naming.js';
import { PROFILES, VERBS } from '../src/taxonomy-seed.js';

const wb = resolveProfile(PROFILES.find(p => p.profile_id === 'werken_bij'), PROFILES);
const page = {
  url: 'https://ex.nl/vacatures/monteur', title: 'Monteur | Ex', width: 1366, height: 3000,
  elements: [{ index: 1, kind: 'button', text: 'Solliciteer direct', cx: 1100, cy: 600 }],
  screenshotBase64: 'AAAA'
};

test('parseJson handles fences and prose', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Here you go: {"a":2} thanks'), { a: 2 });
  assert.throws(() => parseJson('nope'));
});

test('toSuggestions checks names, sets pins, drops invalid and duplicates', () => {
  const parsed = {
    page_name: 'Vacancy detail', stage: 'Consider',
    suggestions: [
      { name: 'ApplicationStart', element_index: 1, params: [{ name: 'vacancy_id', value_example: '123' }], already_live: false },
      { name: 'application_start', element_index: 1 },
      { name: 'ga_thing_view' },
      { name: 'vacancy_bookmark', element_index: null }
    ]
  };
  const r = toSuggestions(parsed, page, wb, VERBS);
  assert.equal(r.stage, 'Consider');
  assert.equal(r.suggestions.length, 2);
  assert.equal(r.suggestions[0].name, 'application_start');
  assert.equal(r.suggestions[0].pin_x, +(1100 / 1366).toFixed(4));
  assert.ok(r.suggestions[0].param_issues.some(i => i.param === 'apply_method'));
  assert.equal(r.suggestions[1].naming_verdict, 'new_term');
  assert.equal(r.suggestions[1].pin_x, null);
});

test('buildMessages includes image and taxonomy', () => {
  const m = buildMessages({ template: { pattern: '/vacatures/[slug]', urls: [1, 2] }, page, resolved: wb, verbs: VERBS, crawl: { site_url: 'https://ex.nl', focus: ['Applications'], hints: 'x' }, existing: {} });
  assert.equal(m[0].content[0].type, 'image');
  const brief = JSON.parse(m[0].content[1].text.split('\n\n')[1]);
  assert.ok(brief.taxonomy.objects.some(o => o.object === 'application'));
});

test('conversion type is mapped and limited to macro/micro', () => {
  const r = toSuggestions({ suggestions: [
    { name: 'application_submit', conversion: 'macro', params: [] },
    { name: 'application_start', conversion: 'micro', params: [] },
    { name: 'vacancy_share', conversion: 'none', params: [] },
    { name: 'vacancy_view', conversion: 'huge', params: [] }
  ] }, page, wb, VERBS);
  assert.deepEqual(r.suggestions.map(s => s.conversion_type), ['macro', 'micro', null, null]);
});
