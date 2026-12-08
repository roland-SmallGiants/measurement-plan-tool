export const config = {
  project: process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT,
  dataset: process.env.BQ_DATASET || 'measurement_plans',
  location: process.env.BQ_LOCATION || 'EU',
  bucket: process.env.GCS_BUCKET,
  port: Number(process.env.PORT || 8080),
  // Expected audience of the IAP JWT: /projects/PROJECT_NUMBER/global/backendServices/SERVICE_ID
  // or /projects/PROJECT_NUMBER/locations/REGION/services/SERVICE (IAP on Cloud Run).
  // When empty, the IAP email header is trusted without signature check (only safe behind IAP).
  iapAudience: process.env.IAP_AUDIENCE || '',
  // Comma-separated emails allowed to publish taxonomy versions and approve new terms.
  taxonomyAdmins: (process.env.TAXONOMY_ADMINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  // For local development only: pretend to be this user, skip IAP.
  localUser: process.env.LOCAL_USER || ''
};
