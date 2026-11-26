import { getPayPalClientId, getPayPalBaseUrl, getKesToUsdRate } from '../_lib/paypal.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const clientId = getPayPalClientId();
  if (!clientId) {
    res.status(503).json({ error: 'PayPal is not configured on the server' });
    return;
  }

  const kesToUsdRate = await getKesToUsdRate();
  const isSandbox = getPayPalBaseUrl().includes('sandbox.paypal.com');

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    clientId,
    currency: 'USD',
    kesToUsdRate,
    env: isSandbox ? 'sandbox' : 'live',
  });
}
