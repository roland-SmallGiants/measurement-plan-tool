// GTM: variables that read the data-track-* attributes, and a container file to import into GTM
// (Admin > Import container > Merge). Everything is generated from the plan, nothing is hard-coded per client.
import { ATTR_EVENT, attrName, methodOf } from './implementation.js';

const parseParams = e => { try { return JSON.parse(e.params_json || '[]'); } catch { return []; } };
export const varName = key => key === 'event' ? 'DT - event' : `DT - ${key}`;
export const dlvName = key => `DLV - ${key}`;

/**
 * Custom JavaScript variable: finds the element with data-track-event (the clicked element or a parent,
 * so clicks on an icon or <span> inside a link work too) and returns one attribute.
 * {{click_text}}, {{click_url}} and {{page_path}} in the attribute are replaced with the real value.
 */
export function attributeVariableCode(attribute) {
  return `function () {
  var el = {{Click Element}};
  el = el && el.closest ? el.closest('[${ATTR_EVENT}]') : null;
  if (!el) return undefined;
  var v = el.getAttribute('${attribute}');
  if (v === null) return undefined;
  if (v === '{{click_text}}') return (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
  if (v === '{{click_url}}') return el.href || el.getAttribute('href') || '';
  if (v === '{{page_path}}') return location.pathname;
  return v;
}`;
}

/** Variables needed for the data-attribute events of a plan: one for the event name, one per parameter. */
export function attributeVariables(events) {
  const keys = new Set();
  for (const e of events) if (methodOf(e) !== 'datalayer') parseParams(e).forEach(p => p.name && keys.add(p.name));
  return [
    { name: varName('event'), type: 'Custom JavaScript', attribute: ATTR_EVENT, code: attributeVariableCode(ATTR_EVENT) },
    ...[...keys].sort().map(k => ({ name: varName(k), type: 'Custom JavaScript', attribute: attrName(k), parameter: k, code: attributeVariableCode(attrName(k)) }))
  ];
}

export const CLICK_SELECTOR = `[${ATTR_EVENT}], [${ATTR_EVENT}] *`;

// ---------- container import file ----------

const T = (key, value) => ({ type: 'TEMPLATE', key, value: String(value) });
const B = (key, value) => ({ type: 'BOOLEAN', key, value: String(!!value) });
const I = (key, value) => ({ type: 'INTEGER', key, value: String(value) });
const cond = (type, a, b) => ({ type, parameter: [T('arg0', a), T('arg1', b)] });

export function toGtmContainer(plan, events, { measurementId = 'G-XXXXXXXXXX' } = {}) {
  let next = 1;
  const id = () => String(next++);
  const base = { accountId: '0', containerId: '0' };
  const variable = [];
  const trigger = [];
  const tag = [];

  const addVar = v => { const row = { ...base, variableId: id(), ...v }; variable.push(row); return row; };
  addVar({ name: 'GA4 - Measurement ID', type: 'c', parameter: [T('value', measurementId)], notes: 'Replace with the GA4 measurement ID of this site.' });

  const attrEvents = events.filter(e => methodOf(e) !== 'datalayer');
  const dlEvents = events.filter(e => methodOf(e) !== 'data_attribute');

  for (const v of (attrEvents.length ? attributeVariables(events) : [])) {
    addVar({ name: v.name, type: 'jsm', parameter: [T('javascript', v.code)], notes: `Reads ${v.attribute} from the clicked element (or its parent with ${ATTR_EVENT}).` });
  }
  const dlKeys = new Set();
  dlEvents.forEach(e => parseParams(e).forEach(p => p.name && dlKeys.add(p.name)));
  for (const k of [...dlKeys].sort()) {
    addVar({ name: dlvName(k), type: 'v', parameter: [I('dataLayerVersion', 2), B('setDefaultValue', false), T('name', k)] });
  }

  const ga4Tag = (name, eventName, params, valueOf, triggerId, notes) => tag.push({
    ...base, tagId: id(), name, type: 'gaawe', notes,
    parameter: [
      B('sendEcommerceData', false),
      T('eventName', eventName),
      T('measurementIdOverride', '{{GA4 - Measurement ID}}'),
      ...(params.length ? [{ type: 'LIST', key: 'eventSettingsTable', list: params.map(p => ({ type: 'MAP', map: [T('parameter', p.name), T('parameterValue', valueOf(p.name))] })) }] : [])
    ],
    firingTriggerId: [triggerId], tagFiringOption: 'ONCE_PER_EVENT'
  });

  for (const e of attrEvents) {
    const tr = { ...base, triggerId: id(), name: `Click - ${e.name}`, type: 'CLICK',
      filter: [cond('CSS_SELECTOR', '{{Click Element}}', CLICK_SELECTOR), cond('EQUALS', `{{${varName('event')}}}`, e.name)] };
    trigger.push(tr);
    ga4Tag(`GA4 - ${e.name}${methodOf(e) === 'dev_choice' ? ' (data attribute)' : ''}`, e.name, parseParams(e).filter(p => p.name),
      k => `{{${varName(k)}}}`, tr.triggerId, e.trigger_desc || '');
  }
  for (const e of dlEvents) {
    const tr = { ...base, triggerId: id(), name: `Event - ${e.name}`, type: 'CUSTOM_EVENT',
      customEventFilter: [cond('EQUALS', '{{_event}}', e.name)] };
    trigger.push(tr);
    ga4Tag(`GA4 - ${e.name}${methodOf(e) === 'dev_choice' ? ' (dataLayer)' : ''}`, e.name, parseParams(e).filter(p => p.name),
      k => `{{${dlvName(k)}}}`, tr.triggerId, e.trigger_desc || '');
  }

  return {
    exportFormatVersion: 2,
    exportTime: new Date().toISOString().replace('T', ' ').slice(0, 19),
    containerVersion: {
      ...base, containerVersionId: '0', path: 'accounts/0/containers/0/versions/0',
      container: { ...base, path: 'accounts/0/containers/0', name: `${plan.client || ''} ${plan.title || ''}`.trim(), usageContext: ['WEB'] },
      tag, trigger, variable,
      builtInVariable: [
        { ...base, type: 'CLICK_ELEMENT', name: 'Click Element' },
        { ...base, type: 'EVENT', name: 'Event' }
      ]
    }
  };
}
