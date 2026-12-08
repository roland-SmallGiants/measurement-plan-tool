#!/usr/bin/env bash
# Deploys the measurement plan tool: web app (Cloud Run service, behind IAP) and crawler (Cloud Run job).
# Run from the folder with package.json, signed in with `gcloud auth login` and `gcloud auth application-default login`.
#
#   PROJECT_ID=sg-internal-tools VERTEX_MODEL=<model id from Model Garden> ./deploy.sh      # full setup + deploy
#   PROJECT_ID=sg-internal-tools VERTEX_MODEL=<...> SKIP_SETUP=1 ./deploy.sh              # only build + deploy
#
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID}"
: "${VERTEX_MODEL:?Set VERTEX_MODEL to the Claude model ID shown on its Model Garden page (Vertex AI > Model Garden > Claude)}"
REGION="${REGION:-europe-west4}"                 # Cloud Run region
VERTEX_REGION="${VERTEX_REGION:-europe-west1}"   # region where Claude is enabled in Vertex AI (or "global")
SERVICE="${SERVICE:-measurement-plan-tool}"
JOB="${JOB:-mpt-crawler}"
AR_REPO="${AR_REPO:-mpt}"
BQ_DATASET="${BQ_DATASET:-measurement_plans}"
BQ_LOCATION="${BQ_LOCATION:-EU}"
BUCKET="${BUCKET:-${PROJECT_ID}-measurement-plans}"
ACCESS_MEMBER="${ACCESS_MEMBER:-domain:smallgiants.nl}"
TAXONOMY_ADMINS="${TAXONOMY_ADMINS:-}"
SA="mpt-runner@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

if [[ -z "${SKIP_SETUP:-}" ]]; then
  echo "== Enabling APIs"
  gcloud services enable run.googleapis.com bigquery.googleapis.com storage.googleapis.com iap.googleapis.com \
    cloudbuild.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com

  echo "== Service account and roles"
  gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
    gcloud iam service-accounts create mpt-runner --display-name="Measurement plan tool"
  # BigQuery read/write, Vertex AI (Claude), and starting the crawler job from the web app.
  for role in roles/bigquery.jobUser roles/bigquery.dataEditor roles/aiplatform.user roles/run.developer; do
    gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" --condition=None >/dev/null
  done
  gcloud iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser >/dev/null

  echo "== Screenshot bucket gs://$BUCKET (private)"
  gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || \
    gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
  gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectAdmin >/dev/null

  echo "== Container registry"
  gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" >/dev/null 2>&1 || \
    gcloud artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION"

  echo "== BigQuery dataset, tables and taxonomy (safe to re-run, adds new tables)"
  npm install --no-audit --no-fund >/dev/null
  GCP_PROJECT="$PROJECT_ID" BQ_DATASET="$BQ_DATASET" BQ_LOCATION="$BQ_LOCATION" npm run setup-bq
fi

IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/app:$(date +%Y%m%d-%H%M%S)"
echo "== Building $IMAGE"
gcloud builds submit --tag "$IMAGE" .

COMMON_ENV="GCP_PROJECT=$PROJECT_ID,BQ_DATASET=$BQ_DATASET,BQ_LOCATION=$BQ_LOCATION,GCS_BUCKET=$BUCKET"

echo "== Deploying web app $SERVICE"
gcloud beta run deploy "$SERVICE" \
  --image "$IMAGE" --region "$REGION" --service-account "$SA" \
  --no-allow-unauthenticated --iap \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 3 \
  --update-env-vars "$COMMON_ENV,RUN_REGION=$REGION,CRAWLER_JOB=$JOB${TAXONOMY_ADMINS:+,TAXONOMY_ADMINS=$TAXONOMY_ADMINS}"

echo "== Deploying crawler job $JOB"
gcloud run jobs deploy "$JOB" \
  --image "$IMAGE" --region "$REGION" --service-account "$SA" \
  --command node --args src/crawler/run.js \
  --tasks 1 --max-retries 0 --task-timeout 3600 --cpu 2 --memory 4Gi \
  --set-env-vars "$COMMON_ENV,VERTEX_MODEL=$VERTEX_MODEL,VERTEX_REGION=$VERTEX_REGION"

if [[ -z "${SKIP_SETUP:-}" ]]; then
  echo "== IAP access"
  gcloud run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
    --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" --role=roles/run.invoker >/dev/null
  gcloud beta iap web add-iam-policy-binding --resource-type=cloud-run --service="$SERVICE" --region="$REGION" \
    --member="$ACCESS_MEMBER" --role=roles/iap.httpsResourceAccessor >/dev/null
fi

echo
echo "Done: $(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
