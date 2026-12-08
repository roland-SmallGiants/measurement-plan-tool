import { query, T } from './bq.js';
import { resolveProfile } from './naming.js';

let taxCache = { at: 0, data: null };
export async function loadTaxonomy(force = false) {
  if (!force && taxCache.data && Date.now() - taxCache.at < 60_000) return taxCache.data;
  const rows = await query(`SELECT * FROM ${T('taxonomy_current')}`);
  const profiles = rows.map(r => ({
    profile_id: r.profile_id, version: Number(r.version), name: r.name, extends: r.extends,
    objects: JSON.parse(r.objects_json || '[]'), params: JSON.parse(r.params_json || '[]'),
    verbs: (r.verbs || '').split(',').filter(Boolean), notes: r.notes, created_by: r.created_by, created_at: r.created_at
  }));
  const verbs = profiles.find(p => p.profile_id === 'core')?.verbs || profiles[0]?.verbs || [];
  taxCache = { at: Date.now(), data: { profiles, verbs } };
  return taxCache.data;
}

export async function resolved(profileId) {
  const { profiles, verbs } = await loadTaxonomy();
  const p = profiles.find(x => x.profile_id === profileId);
  if (!p) throw Object.assign(new Error(`Unknown market profile ${profileId}`), { status: 400 });
  return { resolved: resolveProfile(p, profiles), verbs, version: p.version };
}

