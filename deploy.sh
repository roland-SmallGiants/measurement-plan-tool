#!/usr/bin/env bash
# Deploys the measurement plan tool to Cloud Run behind IAP.
# Run from the repo root, signed in with `gcloud auth login` and `gcloud auth application-default login`.
#
#   PROJECT_ID=my-project ./deploy.sh            # first deploy: creates everything
#   PROJECT_ID=my-project SKIP_SETUP=1 ./deploy.sh  # later deploys: only builds and deploys
#
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID (same project as the Talent Tracker dashboards)}"
REGION="${REGION:-europe-west4}"
SERVICE="${SERVICE:-measurement-plan-tool}"
BQ_DATASET="${BQ_DATASET:-measurement_plans}"
BQ_LOCATION="${BQ_LOCATION:-EU}"
BUCKET="${BUCKET:-${PROJECT_ID}-measurement-plans}"
ACCESS_MEMBER="${ACCESS_MEMBER:-domain:smallgiants.nl}"   # who may open the app (domain:, group: or user:)
TAXONOMY_ADMINS="${TAXONOMY_ADMINS:-}"                     # comma-separated emails; empty = everyone
SA="mpt-runner@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

if [[ -z "${SKIP_SETUP:-}" ]]; then
  echo "== Enabling APIs"
  gcloud services enable run.googleapis.com bigquery.googleapis.com storage.googleapis.com \
    iap.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com

  echo "== Service account"
  gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
    gcloud iam service-accounts create mpt-runner --display-name="Measurement plan tool"
  for role in roles/bigquery.jobUser roles/bigquery.dataEditor; do
    gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" --condition=None >/dev/null
  done

  echo "== Screenshot bucket gs://$BUCKET (private)"
  gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || \
    gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
  gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectAdmin >/dev/null

  echo "== BigQuery dataset, tables and taxonomy v1"
  if command -v node >/dev/null; then
    npm install --no-audit --no-fund >/dev/null
    GCP_PROJECT="$PROJECT_ID" BQ_DATASET="$BQ_DATASET" BQ_LOCATION="$BQ_LOCATION" npm run setup-bq
  else
    echo "Node.js not found: run 'GCP_PROJECT=$PROJECT_ID npm run setup-bq' on a machine with Node 20+ before first use." >&2
  fi
fi

echo "== Build and deploy $SERVICE to $REGION"
gcloud beta run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --service-account "$SA" \
  --no-allow-unauthenticated \
  --iap \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 3 \
  --set-env-vars "GCP_PROJECT=$PROJECT_ID,BQ_DATASET=$BQ_DATASET,BQ_LOCATION=$BQ_LOCATION,GCS_BUCKET=$BUCKET,TAXONOMY_ADMINS=$TAXONOMY_ADMINS"

echo "== IAP access"
# IAP needs to invoke the service, and your team needs access through IAP.
gcloud run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" --role=roles/run.invoker >/dev/null
gcloud beta iap web add-iam-policy-binding --resource-type=cloud-run --service="$SERVICE" --region="$REGION" \
  --member="$ACCESS_MEMBER" --role=roles/iap.httpsResourceAccessor >/dev/null

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo
echo "Done: $URL"
echo "Optional hardening: redeploy with IAP_AUDIENCE=/projects/${PROJECT_NUMBER}/locations/${REGION}/services/${SERVICE} to verify IAP signatures."
