import { getSupabaseAdmin, getAuthenticatedUserId } from '../kentapay/_lib/kentapay.js';

export default async function handler(req, res) {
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
