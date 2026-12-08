// Starts the crawler Cloud Run Job for one crawl, via the Cloud Run Admin API.
import { GoogleAuth } from 'google-auth-library';
import { config } from './config.js';

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

export async function runCrawlJob(crawlId) {
  const region = process.env.RUN_REGION || 'europe-west4';
  const job = process.env.CRAWLER_JOB || 'mpt-crawler';
  const client = await auth.getClient();
  const url = `https://run.googleapis.com/v2/projects/${config.project}/locations/${region}/jobs/${job}:run`;
  const res = await client.request({
    url, method: 'POST',
    data: { overrides: { containerOverrides: [{ env: [{ name: 'CRAWL_ID', value: crawlId }] }] } }
  });
  return res.data?.metadata?.name || res.data?.name || '';
}
