import { getSupabaseAdmin, getAuthenticatedUserId } from '../kentapay/_lib/kentapay.js';
import { resolvePayment } from '../kentapay/_lib/resolvePayment.js';
import { capturePayPalOrder, extractPayPalCaptureOutcome } from '../_lib/paypal.js';

export default async function handler(req, res) {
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
