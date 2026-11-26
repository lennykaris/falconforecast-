import { supabase } from './supabase';

export interface PayPalConfig {
  clientId: string;
  currency: string;
  kesToUsdRate: number;
  env: 'live' | 'sandbox';
}

export interface PayPalOrderParams {
  kind: 'vip_subscription' | 'tipster_subscription' | 'tipster_application';
  tipsterId?: string;
  planId?: string;
  billingCycle?: 'weekly' | 'monthly';
  bio?: string;
  weeklyPrice?: number;
  monthlyPrice?: number;
}

interface PayPalButtonsInstance {
  isEligible: () => boolean;
  render: (container: HTMLElement) => Promise<void>;
  close?: () => Promise<void>;
}

interface PayPalSdk {
  FUNDING: {
    PAYPAL: string;
    CARD: string;
  };
  Buttons: (options: {
    fundingSource?: string;
    style?: {
      layout?: 'vertical' | 'horizontal';
      color?: 'gold' | 'blue' | 'silver' | 'white' | 'black';
      shape?: 'rect' | 'pill';
      label?: 'paypal' | 'checkout' | 'buynow' | 'pay';
      height?: number;
      tagline?: boolean;
    };
    createOrder: () => Promise<string>;
    onApprove: (data: { orderID: string }) => Promise<void>;
    onCancel?: (data: { orderID?: string }) => void;
    onError?: (err: unknown) => void;
  }) => PayPalButtonsInstance;
}

declare global {
  interface Window {
    paypal?: PayPalSdk;
  }
}

let configPromise: Promise<PayPalConfig> | null = null;
let sdkPromise: Promise<PayPalSdk> | null = null;
let loadedClientId: string | null = null;

export async function fetchPayPalConfig(): Promise<PayPalConfig> {
  if (!configPromise) {
    configPromise = (async () => {
      const res = await fetch('/api/paypal/config');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.clientId) {
        configPromise = null;
        throw new Error(data?.error || 'Card & PayPal payments are not configured yet.');
      }
      return data as PayPalConfig;
    })();
  }
  return configPromise;
}

export function loadPayPalSdk(clientId: string, currency = 'USD'): Promise<PayPalSdk> {
  if (window.paypal && loadedClientId === clientId) {
    return Promise.resolve(window.paypal);
  }
  if (sdkPromise && loadedClientId === clientId) {
    return sdkPromise;
  }

  loadedClientId = clientId;
  sdkPromise = new Promise<PayPalSdk>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-paypal-sdk="true"]');
    if (existing) {
      if (existing.dataset.clientId === clientId && window.paypal) {
        resolve(window.paypal);
        return;
      }
      existing.remove();
    }

    const script = document.createElement('script');
    script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=${encodeURIComponent(currency)}&intent=capture&enable-funding=card`;
    script.async = true;
    script.dataset.paypalSdk = 'true';
    script.dataset.clientId = clientId;
    script.onload = () => {
      if (window.paypal) {
        resolve(window.paypal);
      } else {
        sdkPromise = null;
        reject(new Error('PayPal SDK loaded without initializing buttons.'));
      }
    };
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error('Failed to load PayPal & Card checkout. Check your connection or ad blocker.'));
    };
    document.head.appendChild(script);
  });

  return sdkPromise;
}

export async function createPayPalCheckoutOrder(params: PayPalOrderParams): Promise<{
  orderId: string;
  reference: string;
  amountKes: number;
  amountUsd: string;
  currency: string;
}> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('You must be logged in to pay.');

  const res = await fetch('/api/paypal/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.orderId) {
    throw new Error(data?.error || 'Could not start Card / PayPal checkout.');
  }
  return data;
}

export async function capturePayPalCheckoutOrder(orderId: string): Promise<{
  status: string;
  reference: string;
  receiptNumber?: string | null;
}> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('You must be logged in to complete payment.');

  const res = await fetch('/api/paypal/capture-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ orderId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.status !== 'COMPLETE') {
    throw new Error(data?.error || 'Payment capture failed.');
  }
  return data;
}

export async function cancelPayPalCheckoutOrder(orderId: string, reason?: string): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;
    if (!token) return;

    await fetch('/api/paypal/cancel-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId, reason }),
    });
  } catch {
    // Non-fatal cleanup
  }
}

export function estimateUsdFromKes(amountKes: number, kesToUsdRate: number): string {
  const raw = amountKes * kesToUsdRate;
  return Math.max(0.5, Number(raw.toFixed(2))).toFixed(2);
}
