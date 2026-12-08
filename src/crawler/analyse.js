// Builds the prompt for one page template and turns Claude's answer into suggestions.
// Pure functions (no network) so they can be tested.
import { checkEventName, checkParams } from '../naming.js';

export const SYSTEM = `You are a senior digital analytics consultant at Small Giants drafting a GA4 measurement plan.
You get one page template of a website: a screenshot, the interactive elements found on it (numbered), the tracking already live on the site, the client's goals and a fixed taxonomy.

Rules:
- Use ONLY event names of the form object_action where the object and the action come from the taxonomy and the action is allowed for that object. Never invent other names; if something important cannot be expressed, add it with the closest valid name and explain in "reason".
- Use ONLY parameter names from the parameter dictionary. Include every required parameter of the object. For enum parameters use one of the allowed values as value_example.
- Focus on what the client's goals and hints ask for. Skip decorative or navigation clicks unless they matter for the goals. Do not add page_view for every page; GA4 collects page views already.
- element_index refers to the numbered element the event is tied to, or null if it is not tied to one element (e.g. a page-load event).
- If the existing tracking already sends an event that covers it, still list it and set already_live to true.
- At most 8 suggestions per page, most important first.
- Classify each event's conversion: "macro" = the business goal itself (e.g. a submitted application, a submitted lead or demo request; usually one or two per site), "micro" = a meaningful step towards it (e.g. starting an application, using vacancy filters, a download, a click to call, sharing a vacancy), "none" = useful for analysis but not a conversion.
- Write trigger_desc, business_question, kpi and reason in English, short and concrete.
- Answer with JSON only, no prose, in exactly this shape:
{"page_name": "short human name, e.g. Vacancy detail",
 "stage": "Discover | Consider | Apply | Convert",
 "suggestions": [{"name": "object_action", "element_index": 3, "trigger_desc": "...", "business_question": "...", "kpi": "...",
   "conversion": "macro | micro | none", "params": [{"name": "param_name", "value_example": "..."}], "reason": "why, tied to the goals", "already_live": false}]}`;

export function taxonomyBrief(resolved, verbs) {
  return {
    verbs,
    objects: [...resolved.objects.values()].map(o => ({ object: o.name, actions: o.actions, required_params: o.required_params || [] })),
    params: [...resolved.params.values()].map(p => ({ name: p.name, type: p.type, ...(p.values ? { allowed: p.values } : {}), ...(p.format ? { format: p.format } : {}) }))
  };
}

export function buildMessages({ template, page, resolved, verbs, crawl, existing }) {
  const brief = {
    site: crawl.site_url,
    market_profile: resolved.name,
    client_goals_focus: crawl.focus || [],
    hints_from_consultant: crawl.hints || '',
    page_template: { url_pattern: template.pattern, example_url: page.url, title: page.title, pages_in_template: template.urls.length },
    existing_tracking_on_site: existing,
    taxonomy: taxonomyBrief(resolved, verbs),
    elements: page.elements.map(e => ({ index: e.index, kind: e.kind, text: e.text, ...(e.href ? { href: e.href } : {}), ...(e.outbound ? { outbound: true } : {}), ...(e.name ? { name: e.name } : {}), ...(e.form ? { form: e.form } : {}) }))
  };
  return [{
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: page.screenshotBase64 } },
      { type: 'text', text: 'Draft the measurement plan for this page template.\n\n' + JSON.stringify(brief) }
    ]
  }];
}

export function parseJson(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ }
  }
  throw new Error('Claude did not return valid JSON');
}

const STAGES = ['Discover', 'Consider', 'Apply', 'Convert'];

/** Turn the parsed answer into suggestion rows, with naming check and pin positions. */
export function toSuggestions(parsed, page, resolved, verbs) {
  const out = [];
  const seen = new Set();
  for (const s of (parsed.suggestions || []).slice(0, 8)) {
    const check = checkEventName(s.name, resolved, verbs);
    if (check.verdict === 'invalid') continue;
    const params = (Array.isArray(s.params) ? s.params : []).filter(p => p && p.name).map(p => ({ name: String(p.name), value_example: p.value_example == null ? '' : String(p.value_example) }));
    const el = Number.isInteger(s.element_index) ? page.elements.find(e => e.index === s.element_index) : null;
    const key = check.name + '|' + (el ? el.index : '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: check.name,
      naming_verdict: check.verdict === 'fixed' ? 'valid' : check.verdict,
      param_issues: checkParams(params, check, resolved),
      trigger_desc: String(s.trigger_desc || ''),
      business_question: String(s.business_question || ''),
      kpi: String(s.kpi || ''),
      conversion_type: ['macro', 'micro'].includes(s.conversion) ? s.conversion : null,
      params,
      reason: String(s.reason || ''),
      already_live: !!s.already_live,
      pin_x: el ? +(el.cx / page.width).toFixed(4) : null,
      pin_y: el ? +(el.cy / page.height).toFixed(4) : null
    });
  }
  return {
    page_name: String(parsed.page_name || page.title || '').slice(0, 80),
    stage: STAGES.includes(parsed.stage) ? parsed.stage : '',
    suggestions: out
  };
}
