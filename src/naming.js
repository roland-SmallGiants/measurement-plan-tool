// Naming convention check. Pure functions, no dependencies, so the same file
// is served to the browser (/naming.js) and used by the API on every save.
//
// Rule: event name = object_action, snake_case, English, max 40 characters.
// object comes from the profile's dictionary (incl. Core), action from VERBS
// and must be allowed for that object.

export const MAX_EVENT_NAME = 40;
export const MAX_PARAM_NAME = 40;
export const MAX_PARAMS_PER_EVENT = 25; // GA4 limit

const RESERVED_PREFIXES = ['ga_', 'google_', 'firebase_'];

export function toSnake(s) {
  return String(s || '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .toLowerCase();
}

// Merge a profile with the profile it extends (one level, Core).
export function resolveProfile(profile, allProfiles) {
  const base = profile.extends ? allProfiles.find(p => p.profile_id === profile.extends) : null;
  const objects = new Map();
  const params = new Map();
  for (const src of [base, profile]) {
    if (!src) continue;
    for (const o of src.objects || []) objects.set(o.name, { ...o, source: src.profile_id });
    for (const p of src.params || []) params.set(p.name, { ...p, source: src.profile_id });
  }
  return { ...profile, objects, params };
}

// Split a snake_case name into object + action by trying the longest known object first.
function splitName(name, resolved, verbs) {
  const objs = [...resolved.objects.keys()].sort((a, b) => b.length - a.length);
  for (const o of objs) {
    if (name.startsWith(o + '_')) return { object: o, action: name.slice(o.length + 1) };
  }
  const i = name.lastIndexOf('_');
  if (i > 0 && verbs.includes(name.slice(i + 1))) return { object: name.slice(0, i), action: name.slice(i + 1) };
  return { object: null, action: null };
}

/**
 * Check one event name against a resolved profile.
 * Returns { verdict: 'valid'|'fixed'|'new_term'|'invalid', name, original, object, action, messages[] }
 * 'fixed' means only formatting changed (case, separators); the suggested name is in `name`.
 */
export function checkEventName(input, resolved, verbs) {
  const messages = [];
  const original = String(input || '');
  if (!original.trim()) return { verdict: 'invalid', name: '', original, object: null, action: null, messages: ['Event name is empty.'] };

  let name = toSnake(original);
  let verdict = name === original ? 'valid' : 'fixed';
  if (verdict === 'fixed') messages.push(`Formatted as snake_case: ${name}.`);

  if (RESERVED_PREFIXES.some(p => name.startsWith(p))) {
    return { verdict: 'invalid', name, original, object: null, action: null, messages: [...messages, 'Names starting with ga_, google_ or firebase_ are reserved by GA4.'] };
  }
  if (!/^[a-z]/.test(name)) {
    return { verdict: 'invalid', name, original, object: null, action: null, messages: [...messages, 'Event names must start with a letter.'] };
  }
  if (name.length > MAX_EVENT_NAME) {
    return { verdict: 'invalid', name, original, object: null, action: null, messages: [...messages, `Longer than ${MAX_EVENT_NAME} characters.`] };
  }

  const { object, action } = splitName(name, resolved, verbs);
  if (!object || !action) {
    return { verdict: 'new_term', name, original, object, action, messages: [...messages, 'Does not follow object_action with a known object and verb. Needs approval as a new term.'] };
  }
  const obj = resolved.objects.get(object);
  if (!verbs.includes(action)) {
    return { verdict: 'new_term', name, original, object, action, messages: [...messages, `"${action}" is not one of the fixed verbs (${verbs.join(', ')}).`] };
  }
  if (!obj) {
    return { verdict: 'new_term', name, original, object, action, messages: [...messages, `"${object}" is not in the ${resolved.name} dictionary.`] };
  }
  if (!obj.actions.includes(action)) {
    return { verdict: 'new_term', name, original, object, action, messages: [...messages, `"${action}" is not an allowed action for ${object} (allowed: ${obj.actions.join(', ')}).`] };
  }
  if (verdict === 'valid') messages.push('Object and action are in the dictionary.');
  return { verdict, name, original, object, action, messages };
}

/**
 * Check the parameters of an event: names in the dictionary, enum values allowed,
 * required params present, GA4 count limit.
 * params: [{ name, value_example }]
 */
export function checkParams(params, eventCheck, resolved) {
  const issues = [];
  const list = Array.isArray(params) ? params : [];
  if (list.length > MAX_PARAMS_PER_EVENT) issues.push({ level: 'error', msg: `More than ${MAX_PARAMS_PER_EVENT} parameters (GA4 limit).` });
  const seen = new Set();
  for (const p of list) {
    const n = toSnake(p.name);
    if (n !== p.name) issues.push({ level: 'fix', param: p.name, msg: `Rename to ${n}.` });
    if (seen.has(n)) issues.push({ level: 'error', param: n, msg: 'Duplicate parameter.' });
    seen.add(n);
    const def = resolved.params.get(n);
    if (!def) { issues.push({ level: 'new_term', param: n, msg: 'Not in the parameter dictionary.' }); continue; }
    const dynamic = /^\{\{[a-z_]+\}\}$/.test(String(p.value_example || '').trim());
    if (def.type === 'enum' && p.value_example && !dynamic && !def.values.includes(p.value_example)) {
      issues.push({ level: 'error', param: n, msg: `"${p.value_example}" is not allowed (${def.values.join(' | ')}).` });
    }
  }
  const obj = eventCheck && eventCheck.object ? resolved.objects.get(eventCheck.object) : null;
  if (obj) {
    for (const r of obj.required_params || []) {
      if (!seen.has(r)) issues.push({ level: 'error', param: r, msg: `Required for ${obj.name}.` });
    }
  }
  return issues;
}
