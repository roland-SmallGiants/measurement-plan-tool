// Claude on Vertex AI via the rawPredict endpoint (Anthropic Messages API format).
import { GoogleAuth } from 'google-auth-library';

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

export async function claude({ system, messages, maxTokens = 4096, temperature = 0.2 }) {
  const project = process.env.GCP_PROJECT;
  const region = process.env.VERTEX_REGION || 'europe-west1';
  const model = process.env.VERTEX_MODEL;
  if (!model) throw new Error('VERTEX_MODEL is not set (copy the model ID from Vertex AI Model Garden)');
  const host = region === 'global' ? 'aiplatform.googleapis.com' : `${region}-aiplatform.googleapis.com`;
  const url = `https://${host}/v1/projects/${project}/locations/${region}/publishers/anthropic/models/${model}:rawPredict`;
  const client = await auth.getClient();

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await client.request({
        url, method: 'POST',
        data: { anthropic_version: 'vertex-2023-10-16', system, messages, max_tokens: maxTokens, temperature }
      });
      const text = (res.data.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      return { text, usage: res.data.usage || {} };
    } catch (e) {
      lastErr = e;
      const status = e.response?.status;
      // Retry rate limits and transient errors with backoff.
      if (![429, 500, 502, 503, 529].includes(status)) break;
      await new Promise(r => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
  const detail = lastErr?.response?.data?.error?.message || lastErr?.message;
  throw new Error(`Vertex AI call failed: ${detail}`);
}
