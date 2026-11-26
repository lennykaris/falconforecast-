import { getSupabaseAdmin, getAuthenticatedUserId } from '../kentapay/_lib/kentapay.js';
import { computeOrderDetails } from '../_lib/paymentOrder.js';
import {
  generatePayPalReference,
  convertKesToUsd,
  createPayPalOrder,
} from '../_lib/paypal.js';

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
