import { getSupabaseAdmin, getAuthenticatedUserId } from '../kentapay/_lib/kentapay.js';
import { resolvePayment } from '../kentapay/_lib/resolvePayment.js';
import { computeOrderDetails } from '../_lib/paymentOrder.js';
import {
  getPayPalClientId,
  getPayPalBaseUrl,
  getKesToUsdRate,
  generatePayPalReference,
  convertKesToUsd,
  createPayPalOrder,
  capturePayPalOrder,
  extractPayPalCaptureOutcome,
} from '../_lib/paypal.js';

function getAction(req) {
  if (req.query?.action) {
    return Array.isArray(req.query.action) ? req.query.action[0] : req.query.action;
  }
  const pathname = (req.url || '').split('?')[0];
  const match = pathname.match(/\/api\/paypal\/([^/]+)/);
  return match ? match[1] : '';
}

async function handleConfig(req, res) {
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

async function handleCreateOrder(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : 'Payments are not configured yet' });
    return;
  }

  try {
    const userId = await getAuthenticatedUserId(req, supabase);
    if (!userId) {
      res.status(401).json({ error: 'You must be logged in to pay.' });
      return;
    }

    const {
      kind,
      tipsterId,
      planId,
      billingCycle,
      bio,
      weeklyPrice,
      monthlyPrice,
    } = req.body || {};

    if (!kind) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    const orderDetails = await computeOrderDetails(supabase, userId, {
      kind,
      tipsterId,
      planId,
      billingCycle,
      bio,
      weeklyPrice,
      monthlyPrice,
    });

    if (orderDetails.errorStatus) {
      res.status(orderDetails.errorStatus).json({ error: orderDetails.errorMessage });
      return;
    }

    const { amountUsd } = await convertKesToUsd(orderDetails.amount);
    const reference = generatePayPalReference();

    const { error: insertErr } = await supabase.from('payments').insert([{
      reference,
      type: 'collect',
      kind,
      user_id: userId,
      tipster_id: tipsterId || null,
      billing_cycle: kind === 'tipster_subscription' ? billingCycle : null,
      plan_id: kind === 'vip_subscription' ? planId : null,
      application_bio: orderDetails.applicationBio,
      application_weekly_price: orderDetails.applicationWeeklyPrice,
      application_monthly_price: orderDetails.applicationMonthlyPrice,
      amount: orderDetails.amount,
      platform_cut: orderDetails.platformCut,
      tipster_net: orderDetails.tipsterNet,
      phone: 'PayPal / Card',
      status: 'PENDING',
    }]);

    if (insertErr?.code === '23505' && kind === 'tipster_application') {
      res.status(409).json({
        error: 'Your application payment is already processing. Please wait for confirmation before trying again.',
      });
      return;
    }
    if (insertErr) throw insertErr;

    let paypalOrder;
    try {
      paypalOrder = await createPayPalOrder({
        reference,
        amountUsd,
        description: orderDetails.narration,
      });

      await supabase
        .from('payments')
        .update({ cloud_packet_id: paypalOrder.id })
        .eq('reference', reference);
    } catch (paypalErr) {
      console.error(`PayPal create-order failed for ${reference}:`, paypalErr);
      await supabase
        .from('payments')
        .update({
          status: 'FAILED',
          failure_message: paypalErr instanceof Error ? paypalErr.message : 'PayPal order creation failed',
          updated_at: new Date().toISOString(),
        })
        .eq('reference', reference);
      throw paypalErr;
    }

    res.status(200).json({
      orderId: paypalOrder.id,
      reference,
      amountKes: orderDetails.amount,
      amountUsd,
      currency: 'USD',
    });
  } catch (err) {
    console.error('POST /api/paypal/create-order failed:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'We couldn\'t start PayPal checkout right now. Please try again.',
    });
  }
}

async function handleCaptureOrder(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : 'Payments are not configured yet' });
    return;
  }

  try {
    const userId = await getAuthenticatedUserId(req, supabase);
    if (!userId) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }

    const { orderId } = req.body || {};
    if (!orderId) {
      res.status(400).json({ error: 'Missing orderId' });
      return;
    }

    const { data: payment, error: findErr } = await supabase
      .from('payments')
      .select('*')
      .eq('cloud_packet_id', orderId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!payment) {
      res.status(404).json({ error: 'Payment record not found' });
      return;
    }
    if (payment.user_id !== userId) {
      res.status(403).json({ error: 'Not your payment' });
      return;
    }

    if (payment.status === 'COMPLETE') {
      res.status(200).json({
        status: 'COMPLETE',
        reference: payment.reference,
        receiptNumber: payment.receipt_number || null,
      });
      return;
    }

    if (payment.status === 'FAILED') {
      res.status(409).json({
        status: 'FAILED',
        error: payment.failure_message || 'Payment already failed',
      });
      return;
    }

    const captureData = await capturePayPalOrder(orderId);
    const outcome = extractPayPalCaptureOutcome(captureData);

    if (!outcome.success) {
      await resolvePayment(supabase, payment, {
        success: false,
        failureMessage: outcome.failureMessage,
      });
      res.status(402).json({
        status: 'FAILED',
        error: outcome.failureMessage,
      });
      return;
    }

    if (outcome.payerLabel) {
      await supabase
        .from('payments')
        .update({ phone: outcome.payerLabel })
        .eq('id', payment.id);
    }

    await resolvePayment(supabase, payment, {
      success: true,
      receiptNumber: outcome.captureId,
    });

    res.status(200).json({
      status: 'COMPLETE',
      reference: payment.reference,
      receiptNumber: outcome.captureId,
    });
  } catch (err) {
    console.error('POST /api/paypal/capture-order failed:', err);
    res.status(502).json({
      error: 'Payment verification failed. If you were charged, please contact support with your PayPal receipt.',
    });
  }
}

async function handleCancelOrder(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : 'Server not configured' });
    return;
  }

  try {
    const userId = await getAuthenticatedUserId(req, supabase);
    if (!userId) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }

    const { orderId, reason } = req.body || {};
    if (!orderId) {
      res.status(400).json({ error: 'Missing orderId' });
      return;
    }

    await supabase
      .from('payments')
      .update({
        status: 'FAILED',
        failure_message: reason || 'Payment cancelled by user',
        updated_at: new Date().toISOString(),
      })
      .eq('cloud_packet_id', orderId)
      .eq('user_id', userId)
      .eq('status', 'PENDING');

    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('POST /api/paypal/cancel-order failed:', err);
    res.status(500).json({ error: 'Could not cancel order' });
  }
}

const ROUTES = {
  config: handleConfig,
  'create-order': handleCreateOrder,
  'capture-order': handleCaptureOrder,
  'cancel-order': handleCancelOrder,
};

export default async function handler(req, res) {
  const action = getAction(req);
  const route = ROUTES[action];
  if (!route) {
    res.status(404).json({ error: `Unknown PayPal route: ${action || '(empty)'}` });
    return;
  }
  await route(req, res);
}
