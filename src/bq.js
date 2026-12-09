import { BigQuery } from '@google-cloud/bigquery';
import { config } from './config.js';

export const bigquery = new BigQuery({ projectId: config.project, location: config.location });

export const T = name => `\`${config.project}.${config.dataset}.${name}\``;

// Column types per table, used for MERGE statements and null-safe parameters.
export const SCHEMA = {
  plans: {
    key: 'plan_id',
    cols: {
      plan_id: 'STRING', title: 'STRING', client: 'STRING', site_url: 'STRING',
      profile_id: 'STRING', taxonomy_version: 'INT64', status: 'STRING', version_label: 'STRING',
      created_by: 'STRING', created_at: 'TIMESTAMP', updated_by: 'STRING', updated_at: 'TIMESTAMP', deleted: 'BOOL'
    }
  },
  pages: {
    key: 'page_id',
    cols: {
      page_id: 'STRING', plan_id: 'STRING', name: 'STRING', url_pattern: 'STRING', stage: 'STRING',
      position: 'INT64', screenshot_path: 'STRING', updated_by: 'STRING', updated_at: 'TIMESTAMP', deleted: 'BOOL'
    }
  },
  events: {
    key: 'event_id',
    cols: {
      event_id: 'STRING', plan_id: 'STRING', page_id: 'STRING', name: 'STRING', object: 'STRING', action: 'STRING',
      naming_verdict: 'STRING', trigger_desc: 'STRING', business_question: 'STRING', kpi: 'STRING', conversion_type: 'STRING', implementation: 'STRING', status: 'STRING',
      pin_x: 'FLOAT64', pin_y: 'FLOAT64', params_json: 'STRING', owner: 'STRING', destinations: 'STRING',
      notes: 'STRING', position: 'INT64', updated_by: 'STRING', updated_at: 'TIMESTAMP', deleted: 'BOOL'
    }
  },
  taxonomy: {
    key: null,
    cols: {
      profile_id: 'STRING', version: 'INT64', name: 'STRING', extends: 'STRING', objects_json: 'STRING',
      params_json: 'STRING', verbs: 'STRING', status: 'STRING', notes: 'STRING', created_by: 'STRING', created_at: 'TIMESTAMP'
    }
  },
  crawls: {
    key: 'crawl_id',
    cols: {
      crawl_id: 'STRING', plan_id: 'STRING', site_url: 'STRING', profile_id: 'STRING', focus: 'STRING', hints: 'STRING',
      gtm_id: 'STRING', max_pages: 'INT64', skip_paths: 'STRING', status: 'STRING', pages_found: 'INT64',
      templates_found: 'INT64', templates_total: 'INT64', templates_analysed: 'INT64', existing_json: 'STRING',
      message: 'STRING', created_by: 'STRING', created_at: 'TIMESTAMP', updated_at: 'TIMESTAMP'
    }
  },
  suggestions: {
    key: 'suggestion_id',
    cols: {
      suggestion_id: 'STRING', crawl_id: 'STRING', plan_id: 'STRING', page_id: 'STRING', name: 'STRING',
      naming_verdict: 'STRING', trigger_desc: 'STRING', business_question: 'STRING', kpi: 'STRING', conversion_type: 'STRING',
      params_json: 'STRING', param_issues_json: 'STRING', reason: 'STRING', already_live: 'BOOL',
      pin_x: 'FLOAT64', pin_y: 'FLOAT64', position: 'INT64', status: 'STRING', decided_by: 'STRING',
      decided_at: 'TIMESTAMP', created_at: 'TIMESTAMP'
    }
  },
  changelog: {
    key: null,
    cols: {
      ts: 'TIMESTAMP', user_email: 'STRING', plan_id: 'STRING', entity: 'STRING', entity_id: 'STRING',
      action: 'STRING', payload_json: 'STRING'
    }
  }
};

export async function query(sql, params = {}, types = undefined) {
  const [rows] = await bigquery.query({ query: sql, params, types, location: config.location });
  return rows.map(normalizeRow);
}

// BigQuery returns TIMESTAMP as { value } objects; flatten for JSON responses.
function normalizeRow(r) {
  const out = {};
  for (const [k, v] of Object.entries(r)) out[k] = v && typeof v === 'object' && 'value' in v ? v.value : v;
  return out;
}

function typesFor(table, row) {
  const t = {};
  for (const k of Object.keys(row)) t[k] = SCHEMA[table].cols[k];
  return t;
}

function clean(table, row) {
  const cols = SCHEMA[table].cols;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (!(k in cols)) continue;
    if (v === undefined) continue;
    if (cols[k] === 'TIMESTAMP' && v !== null) out[k] = bigquery.timestamp(v instanceof Date ? v : new Date(v));
    else out[k] = v;
  }
  return out;
}

/** Insert a row with DML (not streaming, so it can be updated right away). */
export async function insert(table, row) {
  const r = clean(table, row);
  const cols = Object.keys(r);
  const sql = `INSERT INTO ${T(table)} (${cols.join(', ')}) VALUES (${cols.map(c => '@' + c).join(', ')})`;
  await query(sql, r, typesFor(table, r));
}

/** Insert several rows of one table in a single DML statement (one BigQuery job). */
export async function insertMany(table, rows) {
  if (!rows.length) return;
  const cleaned = rows.map(r => clean(table, r));
  const cols = [...new Set(cleaned.flatMap(r => Object.keys(r)))];
  const params = {};
  const types = {};
  const values = cleaned.map((r, i) => '(' + cols.map(c => {
    const k = `${c}_${i}`;
    params[k] = r[c] ?? null;
    types[k] = SCHEMA[table].cols[c];
    return '@' + k;
  }).join(', ') + ')');
  await query(`INSERT INTO ${T(table)} (${cols.join(', ')}) VALUES ${values.join(', ')}`, params, types);
}

/** Update the given fields of one row by key. */
export async function update(table, keyValue, fields) {
  const key = SCHEMA[table].key;
  const r = clean(table, fields);
  delete r[key];
  const cols = Object.keys(r);
  if (!cols.length) return;
  const sql = `UPDATE ${T(table)} SET ${cols.map(c => `${c} = @${c}`).join(', ')} WHERE ${key} = @__key`;
  const params = { ...r, __key: keyValue };
  await query(sql, params, { ...typesFor(table, r), __key: 'STRING' });
}

// Changelog writes run in the background: they never block or fail a save.
export function log(user, plan_id, entity, entity_id, action, payload) {
  insert('changelog', {
    ts: new Date(), user_email: user, plan_id, entity, entity_id, action,
    payload_json: payload === undefined ? null : JSON.stringify(payload)
  }).catch(e => console.error('changelog insert failed', e.message));
}
