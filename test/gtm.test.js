import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toGtmContainer, attributeVariables } from '../src/gtm.js';

const click = { event_id: '1', name: 'cta_click', action: 'click', params_json: '[{"name":"cta_text","value_example":"{{click_text}}"},{"name":"cta_location","value_example":"hero"}]' };
const submit = { event_id: '2', name: 'form_submit', action: 'submit', params_json: '[{"name":"form_name"}]' };
const both = { event_id: '3', name: 'vacancy_share', action: 'share', implementation: 'dev_choice', params_json: '[{"name":"vacancy_id"}]' };

test('one variable per attribute, shared across events', () => {
  const v = attributeVariables([click, { ...click, event_id: '9', name: 'contact_click' }]);
  assert.deepEqual(v.map(x => x.name), ['DT - event', 'DT - cta_location', 'DT - cta_text']);
  assert.ok(v[2].code.includes("getAttribute('data-track-cta-text')"));
});

test('container: click trigger + tag for attributes, custom event for dataLayer, both for dev choice', () => {
  const c = toGtmContainer({ title: 'Site', client: 'SBB' }, [click, submit, both], { measurementId: 'G-ABC123' }).containerVersion;
  const names = x => x.map(y => y.name).sort();
  assert.deepEqual(names(c.trigger), ['Click - cta_click', 'Click - vacancy_share', 'Event - form_submit', 'Event - vacancy_share']);
  assert.deepEqual(names(c.tag), ['GA4 - cta_click', 'GA4 - form_submit', 'GA4 - vacancy_share (data attribute)', 'GA4 - vacancy_share (dataLayer)']);
  assert.ok(c.variable.some(v => v.name === 'DLV - form_name' && v.type === 'v'));
  assert.equal(c.variable.find(v => v.name === 'GA4 - Measurement ID').parameter[0].value, 'G-ABC123');
  const tag = c.tag.find(t => t.name === 'GA4 - cta_click');
  const table = tag.parameter.find(p => p.key === 'eventSettingsTable').list.map(m => m.map.map(x => x.value));
  assert.deepEqual(table, [['cta_text', '{{DT - cta_text}}'], ['cta_location', '{{DT - cta_location}}']]);
  const tr = c.trigger.find(t => t.triggerId === tag.firingTriggerId[0]);
  assert.equal(tr.type, 'CLICK');
  // ids unique
  const ids = [...c.tag.map(t => t.tagId), ...c.trigger.map(t => t.triggerId), ...c.variable.map(v => v.variableId)];
  assert.equal(new Set(ids).size, ids.length);
});
