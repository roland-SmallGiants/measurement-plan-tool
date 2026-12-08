import { OAuth2Client } from 'google-auth-library';
import { config } from './config.js';

const client = new OAuth2Client();

// Identifies the user from Identity-Aware Proxy. The service is deployed with
// --no-allow-unauthenticated + IAP, so every request that reaches it passed Google sign-in.
// With IAP_AUDIENCE set, the signed IAP JWT is verified as well (recommended).
export async function iapUser(req, res, next) {
  try {
    if (config.localUser) { req.user = config.localUser; return next(); }

    if (config.iapAudience) {
      const jwt = req.header('x-goog-iap-jwt-assertion');
      if (!jwt) return res.status(401).json({ error: 'Missing IAP assertion' });
      const keys = await client.getIapPublicKeys();
      const ticket = await client.verifySignedJwtWithCertsAsync(
        jwt, keys.pubkeys, config.iapAudience, ['https://cloud.google.com/iap']
      );
      req.user = ticket.getPayload().email;
      return next();
    }

    const h = req.header('x-goog-authenticated-user-email');
    if (!h) return res.status(401).json({ error: 'Not signed in through IAP' });
    req.user = h.replace(/^accounts\.google\.com:/, '');
    next();
  } catch (e) {
    console.error('auth failed', e.message);
    res.status(401).json({ error: 'Invalid IAP assertion' });
  }
}

export function isTaxonomyAdmin(email) {
  // With no admins configured, everyone may edit the taxonomy (handy for the pilot).
  if (!config.taxonomyAdmins.length) return true;
  return config.taxonomyAdmins.includes(String(email).toLowerCase());
}
