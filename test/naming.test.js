import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEventName, checkParams, resolveProfile, toSnake } from '../src/naming.js';
import { PROFILES, VERBS } from '../src/taxonomy-seed.js';

const wb = resolveProfile(PROFILES.find(p => p.profile_id === 'werken_bij'), PROFILES);
const b2b = resolveProfile(PROFILES.find(p => p.profile_id === 'b2b_lead_gen'), PROFILES);

test('toSnake', () => {
  assert.equal(toSnake('ApplyClick'), 'apply_click');
  assert.equal(toSnake(' Vacancy-View '), 'vacancy_view');
});

test('valid profile event', () => {
  const r = checkEventName('application_start', wb, VERBS);
  assert.equal(r.verdict, 'valid');
  assert.equal(r.object, 'application');
});

test('core event is valid in every profile', () => {
  assert.equal(checkEventName('cta_click', b2b, VERBS).verdict, 'valid');
  assert.equal(checkEventName('page_view', wb, VERBS).verdict, 'valid');
});

test('longest object wins (vacancy_list vs vacancy)', () => {
  const r = checkEventName('vacancy_list_change', wb, VERBS);
  assert.equal(r.verdict, 'valid');
  assert.equal(r.object, 'vacancy_list');
});

test('formatting only -> fixed', () => {
  const r = checkEventName('ContentDownloadSubmit', b2b, VERBS);
  assert.equal(r.verdict, 'fixed');
  assert.equal(r.name, 'content_download_submit');
});

test('unknown verb -> new_term', () => {
  assert.equal(checkEventName('vacancy_bookmark', wb, VERBS).verdict, 'new_term');
});

test('action not allowed for object -> new_term', () => {
  assert.equal(checkEventName('vacancy_submit', wb, VERBS).verdict, 'new_term');
});

test('object from other profile -> new_term', () => {
  assert.equal(checkEventName('lead_submit', wb, VERBS).verdict, 'new_term');
});

test('reserved prefix and length', () => {
  assert.equal(checkEventName('ga_custom_view', wb, VERBS).verdict, 'invalid');
  assert.equal(checkEventName('a'.repeat(41) + '_view', wb, VERBS).verdict, 'invalid');
});

test('params: required, enum, unknown', () => {
  const ev = checkEventName('application_start', wb, VERBS);
  const issues = checkParams([{ name: 'vacancy_id' }, { name: 'apply_method', value_example: 'email' }, { name: 'foo' }], ev, wb);
  assert.ok(issues.some(i => i.param === 'apply_method' && i.level === 'error'));
  assert.ok(issues.some(i => i.param === 'foo' && i.level === 'new_term'));
  assert.ok(!issues.some(i => i.param === 'vacancy_id'));
});

test('params: missing required', () => {
  const ev = checkEventName('application_start', wb, VERBS);
  const issues = checkParams([{ name: 'vacancy_id' }], ev, wb);
  assert.ok(issues.some(i => i.param === 'apply_method' && i.msg.startsWith('Required')));
});

test('params: dynamic values pass the enum check', () => {
  const ev = checkEventName('cta_click', wb, VERBS);
  const issues = checkParams([{ name: 'cta_text', value_example: '{{click_text}}' }, { name: 'cta_location', value_example: '{{page_path}}' }], ev, wb);
  assert.ok(!issues.some(i => i.level === 'error'));
});
