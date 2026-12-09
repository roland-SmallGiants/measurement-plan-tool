import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultMethod, methodOf, attrName, attributeSnippet, dataLayerSnippet } from '../src/implementation.js';
import { toGtmSpec, toCsv } from '../src/export.js';

test('clicks default to data attributes, the rest to dataLayer', () => {
  assert.equal(defaultMethod('click'), 'data_attribute');
  assert.equal(defaultMethod('submit'), 'datalayer');
  assert.equal(methodOf({ action: 'click' }), 'data_attribute');
  assert.equal(methodOf({ action: 'click', implementation: 'datalayer' }), 'datalayer');
});

test('attribute names and snippets', () => {
  assert.equal(attrName('cta_text'), 'data-track-cta-text');
  const html = attributeSnippet('cta_click', [{ name: 'cta_text', value_example: '{{click_text}}' }, { name: 'cta_location', value_example: 'card' }, { name: 'x' }]);
  assert.equal(html, 'data-track-event="cta_click"\ndata-track-cta-text="{{click_text}}"\ndata-track-cta-location="card"\ndata-track-x="…"');
  const dl = dataLayerSnippet('cta_click', [{ name: 'cta_text', value_example: '{{click_text}}' }, { name: 'cta_location', value_example: 'card' }]);
  assert.ok(dl.includes('cta_text: "{{click_text}}" /* text of the clicked element */'));
  assert.ok(dl.includes('cta_location: "card"'));
});

test('GTM spec has attribute variables only when needed, and both options for clicks', () => {
  const plan = { title: 'S', client: 'A', profile_id: 'core' };
  const click = { event_id: '1', name: 'cta_click', action: 'click', params_json: '[{"name":"cta_text"}]' };
  const submit = { event_id: '2', name: 'form_submit', action: 'submit', params_json: '[]' };
  const a = toGtmSpec(plan, [], [click, submit]);
  assert.deepEqual(a.gtm_setup.data_attributes.variables.map(v => v.name), ['DT - event', 'DT - cta_text']);
  assert.deepEqual(a.events.find(e => e.event === 'cta_click').implementation.options, ['data_attribute', 'datalayer']);
  assert.equal(a.events.find(e => e.event === 'form_submit').implementation.preferred, 'datalayer');
  assert.equal(toGtmSpec(plan, [], [submit]).gtm_setup.data_attributes, null);
  assert.ok(toCsv(plan, [], [click]).includes('data-track-cta-text'));
});
