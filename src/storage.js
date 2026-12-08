import { Storage } from '@google-cloud/storage';
import { config } from './config.js';

const storage = new Storage({ projectId: config.project });
const bucket = () => storage.bucket(config.bucket);

const ALLOWED = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export async function saveScreenshot(planId, pageId, file) {
  const ext = ALLOWED[file.mimetype];
  if (!ext) throw Object.assign(new Error('Only PNG, JPG or WebP screenshots'), { status: 400 });
  const path = `screenshots/${planId}/${pageId}-${Date.now()}.${ext}`;
  await bucket().file(path).save(file.buffer, { contentType: file.mimetype, resumable: false });
  return path;
}

export async function saveBuffer(path, buffer, contentType) {
  await bucket().file(path).save(buffer, { contentType, resumable: false });
  return path;
}

// The bucket stays private; screenshots are streamed through the app so IAP protects them too.
export function streamScreenshot(path, res) {
  if (!/^screenshots\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(path)) {
    res.status(400).end();
    return;
  }
  const f = bucket().file(path);
  f.createReadStream()
    .on('response', r => {
      res.setHeader('Content-Type', r.headers['content-type'] || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=86400');
    })
    .on('error', e => { if (!res.headersSent) res.status(e.code === 404 ? 404 : 500).end(); })
    .pipe(res);
}
