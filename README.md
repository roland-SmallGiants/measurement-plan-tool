# Measurement plan tool

Small Giants' internal tool for building measurement plans: a journey map and a spec sheet per plan, with screenshots and pins showing where each event fires, plus a fixed taxonomy and naming convention per market profile.

It runs on Cloud Run behind IAP, stores everything in BigQuery and keeps screenshots in a private Cloud Storage bucket.

## What's in Phase 1

- **Plans**: client, website, market profile, version label, status (draft / in review / approved).
- **Journey view**: pages in funnel order with a screenshot and their events, colour-coded by status.
- **Spec sheet**: every event with a screenshot thumbnail, trigger, parameters, KPI, owner and status. You can filter by step and status and search.
- **Page view**: upload a screenshot and click on it to place an event pin.
- **Event editor**: suggestions from the taxonomy and a live naming check.
  - Formatting is fixed automatically: `ApplyClick` is saved as `apply_click`.
  - Unknown objects or verbs are saved with status *Needs approval*.
  - Names that GA4 would reject are refused.
  - Parameters are checked against the dictionary: allowed enum values, required parameters per object, and the GA4 limit of 25 per event.
- **Taxonomy**: market profiles Core, Werken-bij, Recruitment agency and B2B lead generation. Each profile builds on Core.
  - Versions are append-only, so every publish records who changed what.
  - Taxonomy admins (`TAXONOMY_ADMINS`) can edit and publish a profile.
- **Exports**:
  - CSV, which opens in Google Sheets or Excel.
  - A GTM-ready JSON spec with a dataLayer example per event.
  - PDF via the browser's print dialog.
- **Changelog**: every create, update and delete is logged per plan.

## Deploy

Requirements: the `gcloud` CLI, Node 20 or newer (for the one-time BigQuery setup) and owner rights on the project.

```bash
gcloud auth login
gcloud auth application-default login

PROJECT_ID=<talent-tracker-project> \
TAXONOMY_ADMINS=you@smallgiants.nl \
./deploy.sh
```

The script does the following:

1. Enables the APIs.
2. Creates the `mpt-runner` service account and the private bucket `<project>-measurement-plans`.
3. Creates the BigQuery dataset `measurement_plans` (EU) with its tables and views, and seeds taxonomy v1.
4. Deploys to Cloud Run (`europe-west4`) with IAP enabled.
5. Gives `domain:smallgiants.nl` access through IAP.

Override any default with environment variables: `REGION`, `SERVICE`, `BQ_DATASET`, `BQ_LOCATION`, `BUCKET`, `ACCESS_MEMBER`.

For later deploys, skip the setup:

```bash
PROJECT_ID=<project> SKIP_SETUP=1 ./deploy.sh
```

If the Talent Tracker dashboards use a load balancer with IAP instead of IAP directly on Cloud Run, drop `--iap` from the script and attach the service to the same load balancer. The app accepts the IAP headers either way. To verify the IAP signature, set `IAP_AUDIENCE` to that backend's audience.

## Run locally

```bash
npm install
gcloud auth application-default login
GCP_PROJECT=<project> GCS_BUCKET=<bucket> npm run dev   # http://localhost:8080, signed in as dev@smallgiants.nl
npm test                                                # naming check tests
```

## Data model (BigQuery `measurement_plans`)

| Table | What it holds |
|---|---|
| `plans` | One row per plan |
| `pages` | Journey steps or page templates, with their screenshot path |
| `events` | Events with trigger, KPI, status, pin position and `params_json` |
| `taxonomy` | Append-only versions per market profile (`objects_json`, `params_json`, `verbs`) |
| `changelog` | Every change, partitioned by day |
| `taxonomy_current` (view) | The current version of each profile |
| `event_params_flat` (view) | One row per event parameter, for Looker Studio or QA |

Rows are written with DML, not streaming inserts, so they can be edited right after saving. Deletes are soft (`deleted = TRUE`).

## Next phases

- **Phase 2, website crawl and AI draft:**
  - A Cloud Run job with Playwright that groups pages into templates, takes screenshots and reads the dataLayer and GTM tags already on the site.
  - Claude on Vertex AI (EU region) drafts events based on the plan's market profile and the hints you give it.
  - Suggestions land in a review screen. They go through the same naming check before they reach the plan.
- **Phase 3, validation:** compare the plan with the GA4 export in BigQuery, so *Validated* is set automatically and missing or unexpected events are flagged.

## Naming convention

The event name pattern is `object_action`: snake_case, in English, at most 40 characters.

- The **object** must come from the plan's market profile or from Core.
- The **action** must be one of the fixed verbs: `view click start submit complete select change share error`. It must also be allowed for that object.
- The rules live in `src/naming.js`. The server runs it on every save, and the browser runs the same file for the live check.
