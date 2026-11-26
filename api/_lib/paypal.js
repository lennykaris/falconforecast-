const REQUEST_TIMEOUT_MS = 15000;
const FALLBACK_KES_TO_USD_RATE = 0.0077;
const RATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let tokenCache = null; // { accessToken, expiresAt }
let rateCache = null; // { rate, expiresAt }

export function getPayPalBaseUrl() {
  if (process.env.PAYPAL_BASE_URL) return process.env.PAYPAL_BASE_URL.replace(/\/+$/, '');
  return process.env.PAYPAL_ENV === 'sandbox'
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com';
}

export function getPayPalClientId() {
  return process.env.PAYPAL_CLIENT_ID || process.env.VITE_PAYPAL_CLIENT_ID || '';
}

function getPayPalSecret() {
  return process.env.PAYPAL_SECRET_KEY || process.env.PAYPAL_CLIENT_SECRET || '';
}

export function generatePayPalReference() {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `PP${Date.now().toString(36).toUpperCase()}${rand}`;
}

async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`PayPal request timed out after ${timeoutMs / 1000}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function getPayPalAccessToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.accessToken;

  const clientId = getPayPalClientId();
  const secret = getPayPalSecret();
  if (!clientId || !secret) {
    throw new Error('PayPal credentials (PAYPAL_CLIENT_ID / PAYPAL_SECRET_KEY) are not configured on the server');
  }

  const basicAuth = Buffer.from(`${clientId}:${secret}`).toString('base64');
  const res = await fetchWithTimeout(`${getPayPalBaseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(data?.error_description || data?.error || `PayPal auth failed: ${res.status}`);
  }

  const expiresInMs = (Number(data.expires_in) || 300) * 1000;
  tokenCache = {
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(30_000, expiresInMs - 60_000),
  };
  return tokenCache.accessToken;
}

/**
 * Fetches KES -> USD rate (same open.er-api.com source used for frontend currency display),
 * cached in-process for 6 hours with a safe fallback rate.
 */
export async function getKesToUsdRate() {
  if (rateCache && rateCache.expiresAt > Date.now()) return rateCache.rate;

  try {
    const res = await fetchWithTimeout('https://open.er-api.com/v6/latest/KES', { method: 'GET' }, 6000);
    const data = await res.json().catch(() => ({}));
    const usd = Number(data?.rates?.USD);
    if (data?.result === 'success' && Number.isFinite(usd) && usd > 0) {
      rateCache = { rate: usd, expiresAt: Date.now() + RATE_CACHE_TTL_MS };
      return usd;
    }
  } catch {
    // Fall back cleanly below if the exchange rate API is temporarily unreachable.
  }

  return rateCache?.rate || FALLBACK_KES_TO_USD_RATE;
}

export async function convertKesToUsd(amountKes) {
  const rate = await getKesToUsdRate();
  const rawUsd = Number(amountKes) * rate;
  const amountUsd = Math.max(0.5, Number(rawUsd.toFixed(2))).toFixed(2);
  return { amountUsd, rate };
}

export async function createPayPalOrder({ reference, amountUsd, description }) {
  const token = await getPayPalAccessToken();
  const res = await fetchWithTimeout(`${getPayPalBaseUrl()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': reference,
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: reference,
          custom_id: reference,
          description: String(description || 'Falcon Forecast').slice(0, 127),
          amount: {
            currency_code: 'USD',
            value: amountUsd,
          },
        },
      ],
      application_context: {
        brand_name: 'Falcon Forecast',
        shipping_preference: 'NO_SHIPPING',
        user_action: 'PAY_NOW',
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    const detail = data?.details?.[0]?.description || data?.message || `PayPal create order failed: ${res.status}`;
    throw new Error(detail);
  }
  return data;
}

export async function getPayPalOrder(orderId) {
  const token = await getPayPalAccessToken();
  const res = await fetchWithTimeout(
    `${getPayPalBaseUrl()}/v2/checkout/orders/${encodeURIComponent(orderId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `PayPal get order failed: ${res.status}`);
  }
  return data;
}

export async function capturePayPalOrder(orderId) {
  const token = await getPayPalAccessToken();
  const res = await fetchWithTimeout(
    `${getPayPalBaseUrl()}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    }
  );
  const data = await res.json().catch(() => ({}));

  if (res.status === 422 && data?.details?.[0]?.issue === 'ORDER_ALREADY_CAPTURED') {
    return await getPayPalOrder(orderId);
  }

  if (!res.ok) {
    const detail = data?.details?.[0]?.description || data?.message || `PayPal capture failed: ${res.status}`;
    return { _captureError: true, status: data?.status || 'FAILED', message: detail, raw: data };
  }

  return data;
}

export function extractPayPalCaptureOutcome(orderData) {
  if (!orderData || orderData._captureError) {
    return {
      success: false,
      failureMessage: orderData?.message || 'Card or PayPal payment could not be completed.',
    };
  }

  const capture = orderData?.purchase_units?.[0]?.payments?.captures?.[0];
  const isCompleted =
    orderData.status === 'COMPLETED' && (!capture || capture.status === 'COMPLETED');

  if (!isCompleted) {
    const reason =
      capture?.status_details?.reason ||
      orderData?.details?.[0]?.description ||
      orderData?.message ||
      `Payment not completed (${capture?.status || orderData.status || 'UNKNOWN'})`;
    return { success: false, failureMessage: reason };
  }

  const captureId = capture?.id || orderData.id;
  const card = orderData.payment_source?.card;
  const email = orderData.payer?.email_address;

  let payerLabel = 'PayPal';
  if (card) {
    const brand = card.brand ? String(card.brand).toUpperCase() : 'Card';
    const last4 = card.last_digits ? ` •••• ${card.last_digits}` : '';
    payerLabel = `Card (${brand}${last4})`;
  } else if (email) {
    payerLabel = `PayPal (${email})`;
  }

  return {
    success: true,
    captureId,
    payerLabel,
  };
}
