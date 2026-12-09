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
  - A GTM container file to import (Admin → Import container → Merge): variables, triggers and a GA4 event tag per event, built from the plan.
  - PDF via the browser's print dialog.
- **KPIs**: each event can be a *macro conversion* (the business goal itself, marked as a GA4 key event in the GTM spec) or a *micro conversion* (a meaningful step towards it). The KPIs tab lists them separately; the spec sheet and the exports carry the same column, and the AI draft suggests a classification.
- **Implementation per event**: *data attribute on the element* (default for all `click` events), *dataLayer push* (default for everything else) or *developer's choice*. The editor shows the matching code for developers. Data attributes follow one fixed convention, `data-track-event="cta_click"` plus `data-track-<parameter>` (`cta_text` → `data-track-cta-text`). Required fields come from the taxonomy and appear automatically. Values can be fixed or taken from the page: `{{click_text}}`, `{{click_url}}`, `{{page_path}}` (the GTM variables fill these in at click time). GTM reads them with Custom JavaScript variables (`DT - event`, `DT - cta_text`, …) that look up the attribute on the clicked element or its parent.
- **Changelog**: every create, update and delete is logged per plan.

## Phase 2: plan from a website (crawl + AI draft)

The "New plan from URL" screen starts the crawler, a Cloud Run job (`mpt-crawler`) running headless Chromium:

1. **Crawl:** breadth-first, same site only. It respects robots.txt and your skip paths, stops at the page limit (default 60) and dismisses common cookie banners.
2. **Templates:** URLs are grouped into page templates, e.g. `/vacatures/[slug]`. Up to 12 templates are analysed, starting with the home page and then the largest groups.
3. **Capture:** for each template it takes a screenshot (top 3000 px) and a numbered list of interactive elements: forms, buttons, filters, outbound links (such as the ATS), contact links and CTAs.
4. **Existing tracking:** GTM and GA4 ids and the events already in the dataLayer.
5. **AI draft:** Claude on Vertex AI gets the screenshot, the elements, the existing tracking, your focus areas and hints, and the plan's taxonomy. It may only use names from that taxonomy. Every suggestion goes through the same naming check as manual edits, and gets a pin on the element it belongs to.
6. **Review:** the review screen lets you accept, accept and edit, or reject each suggestion, or accept everything that fits the taxonomy in one go. New terms are never accepted automatically.

Cost: one Claude call per template, so at most 12 per crawl.

## Deploy

Requirements: the `gcloud` CLI, Node 20 or newer, owner rights on the project, and Claude enabled in Vertex AI Model Garden.

```bash
gcloud auth login
gcloud auth application-default login

PROJECT_ID=sg-internal-tools \
VERTEX_MODEL=<model ID from the Claude page in Model Garden> \
VERTEX_REGION=europe-west1 \
TAXONOMY_ADMINS=you@smallgiants.nl \
./deploy.sh
```

- `VERTEX_REGION` must be a region where that Claude model is enabled (or `global`).
- The script is safe to re-run. It adds new BigQuery tables without touching existing data.
- For several taxonomy admins, set them afterwards in the Cloud Run console. The comma in the value conflicts with gcloud's own separator.
- **Automatic deploys from GitHub:** create a Cloud Build trigger on pushes to `main` that uses `cloudbuild.yaml` from the repo root. It builds one image and updates both the web app and the crawler job.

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

- **Phase 3, validation:** compare the plan with the GA4 export in BigQuery, so *Validated* is set automatically and missing or unexpected events are flagged.

## Naming convention

The event name pattern is `object_action`: snake_case, in English, at most 40 characters.

- The **object** must come from the plan's market profile or from Core.
- The **action** must be one of the fixed verbs: `view click start submit complete select change share error`. It must also be allowed for that object.
- The rules live in `src/naming.js`. The server runs it on every save, and the browser runs the same file for the live check.
