-- BigQuery schema for the measurement plan tool.
-- Replace ${PROJECT} and ${DATASET}; `npm run setup-bq` does this for you.
-- Rows are written with DML (not streaming inserts) so they can be updated right after a save.
-- Deletes are soft (deleted = TRUE) so the changelog and history stay intact.

CREATE SCHEMA IF NOT EXISTS `${PROJECT}.${DATASET}` OPTIONS (location = '${LOCATION}');

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.plans` (
  plan_id STRING NOT NULL,
  title STRING,
  client STRING,
  site_url STRING,
  profile_id STRING,          -- market profile, e.g. werken_bij
  taxonomy_version INT64,     -- taxonomy version the plan was checked against
  status STRING,              -- draft | in_review | approved
  version_label STRING,       -- e.g. v1.3, shown to clients
  created_by STRING,
  created_at TIMESTAMP,
  updated_by STRING,
  updated_at TIMESTAMP,
  deleted BOOL
);

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.pages` (
  page_id STRING NOT NULL,
  plan_id STRING NOT NULL,
  name STRING,                -- e.g. Vacancy detail
  url_pattern STRING,         -- e.g. /vacatures/[slug]
  stage STRING,               -- journey stage: Discover | Consider | Apply | Convert | custom
  position INT64,             -- order in the journey
  screenshot_path STRING,     -- object path in the GCS bucket
  updated_by STRING,
  updated_at TIMESTAMP,
  deleted BOOL
)
CLUSTER BY plan_id;

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.events` (
  event_id STRING NOT NULL,
  plan_id STRING NOT NULL,
  page_id STRING,
  name STRING,                -- object_action
  object STRING,
  action STRING,
  naming_verdict STRING,      -- valid | fixed | new_term
  trigger_desc STRING,
  business_question STRING,
  kpi STRING,
  conversion_type STRING,     -- macro (key event / main goal) | micro (step towards it) | NULL
  implementation STRING,      -- data_attribute | datalayer | dev_choice (NULL = default: data_attribute for clicks)
  status STRING,              -- to_build | live | validated | needs_approval
  pin_x FLOAT64,              -- 0-1, relative to screenshot width
  pin_y FLOAT64,              -- 0-1, relative to screenshot height
  params_json STRING,         -- [{"name":"vacancy_id","value_example":"12345","description":"..."}]
  owner STRING,
  destinations STRING,        -- e.g. GA4, BigQuery
  notes STRING,
  position INT64,
  updated_by STRING,
  updated_at TIMESTAMP,
  deleted BOOL
)
CLUSTER BY plan_id;

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.taxonomy` (
  profile_id STRING NOT NULL, -- core | werken_bij | recruitment_agency | b2b_lead_gen | ...
  version INT64 NOT NULL,     -- append-only; the highest published version is current
  name STRING,
  extends STRING,
  objects_json STRING,        -- [{"name":"vacancy","actions":["view"],"required_params":["vacancy_id"]}]
  params_json STRING,         -- [{"name":"contract_type","type":"enum","values":["vast","flex"]}]
  verbs STRING,               -- comma-separated fixed verbs
  status STRING,              -- published
  notes STRING,               -- what changed
  created_by STRING,
  created_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.changelog` (
  ts TIMESTAMP,
  user_email STRING,
  plan_id STRING,
  entity STRING,              -- plan | page | event | taxonomy
  entity_id STRING,
  action STRING,              -- create | update | delete | publish
  payload_json STRING
)
PARTITION BY DATE(ts)
CLUSTER BY plan_id;

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.crawls` (
  crawl_id STRING NOT NULL,
  plan_id STRING,
  site_url STRING,
  profile_id STRING,
  focus STRING,               -- JSON array of focus areas
  hints STRING,               -- free-text brief from the consultant
  gtm_id STRING,
  max_pages INT64,
  skip_paths STRING,
  status STRING,              -- queued | crawling | analysing | done | failed
  pages_found INT64,
  templates_found INT64,
  templates_total INT64,      -- templates sent to Claude
  templates_analysed INT64,
  existing_json STRING,       -- tag ids and dataLayer events found on the site
  message STRING,
  created_by STRING,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS `${PROJECT}.${DATASET}.suggestions` (
  suggestion_id STRING NOT NULL, -- becomes the event_id when accepted
  crawl_id STRING,
  plan_id STRING,
  page_id STRING,
  name STRING,
  naming_verdict STRING,
  trigger_desc STRING,
  business_question STRING,
  kpi STRING,
  conversion_type STRING,
  params_json STRING,
  param_issues_json STRING,
  reason STRING,              -- why Claude suggested it
  already_live BOOL,
  pin_x FLOAT64,
  pin_y FLOAT64,
  position INT64,
  status STRING,              -- pending | accepted | rejected
  decided_by STRING,
  decided_at TIMESTAMP,
  created_at TIMESTAMP
)
CLUSTER BY crawl_id;

-- Columns added after the first release (no-ops when they already exist).
ALTER TABLE `${PROJECT}.${DATASET}.events` ADD COLUMN IF NOT EXISTS conversion_type STRING;
ALTER TABLE `${PROJECT}.${DATASET}.suggestions` ADD COLUMN IF NOT EXISTS conversion_type STRING;
ALTER TABLE `${PROJECT}.${DATASET}.events` ADD COLUMN IF NOT EXISTS implementation STRING;

-- Handy view for reporting: current taxonomy per profile.
CREATE OR REPLACE VIEW `${PROJECT}.${DATASET}.taxonomy_current` AS
SELECT * EXCEPT(rn) FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY profile_id ORDER BY version DESC) AS rn
  FROM `${PROJECT}.${DATASET}.taxonomy`
  WHERE status = 'published'
) WHERE rn = 1;

-- Flat event view (one row per event parameter) for Looker Studio or QA queries.
CREATE OR REPLACE VIEW `${PROJECT}.${DATASET}.event_params_flat` AS
SELECT
  p.client, p.title AS plan_title, p.profile_id, pg.name AS page_name, pg.stage,
  e.event_id, e.name AS event_name, e.status, e.kpi, e.conversion_type,
  JSON_VALUE(prm, '$.name') AS param_name,
  JSON_VALUE(prm, '$.value_example') AS param_value_example
FROM `${PROJECT}.${DATASET}.events` e
JOIN `${PROJECT}.${DATASET}.plans` p USING (plan_id)
LEFT JOIN `${PROJECT}.${DATASET}.pages` pg ON pg.page_id = e.page_id
LEFT JOIN UNNEST(JSON_QUERY_ARRAY(e.params_json)) AS prm
WHERE NOT IFNULL(e.deleted, FALSE) AND NOT IFNULL(p.deleted, FALSE);
