const PLATFORM_CUT_PCT = 0.20;
const VIP_PLAN_IDS = new Set(['weekly_pass', 'monthly_vip', 'annual_vip']);
const TIPSTER_APPLICATION_FEE = 500;

/**
 * Validates a checkout request and computes authoritative KES pricing and metadata from
 * Supabase so neither M-Pesa nor PayPal/Card ever trusts client-supplied amounts.
 */
export async function computeOrderDetails(
  supabase,
  userId,
  { kind, tipsterId, planId, billingCycle, bio, weeklyPrice, monthlyPrice }
) {
  let amount;
  let platformCut = null;
  let tipsterNet = null;
  let narration;
  let accountReference;
  let applicationBio = null;
  let applicationWeeklyPrice = null;
  let applicationMonthlyPrice = null;

  if (kind === 'tipster_subscription') {
    if (!tipsterId || !billingCycle) {
      return { errorStatus: 400, errorMessage: 'Missing tipster or billing cycle' };
    }
    const { data: tipster, error: tErr } = await supabase
      .from('profiles')
      .select('weekly_price, monthly_price, name, role, tipster_status')
      .eq('id', tipsterId)
      .maybeSingle();
    if (tErr || !tipster || tipster.role !== 'tipster') {
      return { errorStatus: 404, errorMessage: 'Tipster not found' };
    }
    if (tipster.tipster_status !== 'active') {
      return { errorStatus: 403, errorMessage: 'This tipster is not currently accepting new subscribers' };
    }
    if (billingCycle !== 'weekly' && billingCycle !== 'monthly') {
      return { errorStatus: 400, errorMessage: 'Choose a valid billing cycle' };
    }
    const configuredPrice = billingCycle === 'weekly' ? tipster.weekly_price : tipster.monthly_price;
    amount = Number(configuredPrice);
    if (configuredPrice == null || !Number.isFinite(amount) || amount <= 0) {
      return { errorStatus: 400, errorMessage: 'This tipster has not set a price for that billing cycle' };
    }
    platformCut = parseFloat((amount * PLATFORM_CUT_PCT).toFixed(2));
    tipsterNet = parseFloat((amount - platformCut).toFixed(2));
    narration = `Falcon Forecast - ${tipster.name} subscription (${billingCycle})`;
    accountReference = 'FFTIPSTER';
  } else if (kind === 'vip_subscription') {
    if (!VIP_PLAN_IDS.has(planId)) {
      return { errorStatus: 400, errorMessage: 'Unknown plan' };
    }
    const { data: vipPlan, error: vipPlanError } = await supabase
      .from('platform_vip_prices')
      .select('price')
      .eq('plan_id', planId)
      .maybeSingle();
    if (vipPlanError) throw vipPlanError;
    amount = Number(vipPlan?.price);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error(`VIP plan price is unavailable for ${planId}`);
    }
    narration = `Falcon Forecast - VIP subscription (${planId.replace('_', ' ')})`;
    accountReference = 'FFVIP';
  } else if (kind === 'tipster_application') {
    applicationBio = typeof bio === 'string' ? bio.trim() : '';
    applicationWeeklyPrice = Number(weeklyPrice);
    applicationMonthlyPrice = Number(monthlyPrice);
    if (!applicationBio || applicationBio.length > 2000) {
      return { errorStatus: 400, errorMessage: 'Enter a bio of up to 2,000 characters' };
    }
    if (
      !Number.isInteger(applicationWeeklyPrice) ||
      applicationWeeklyPrice < 100 ||
      !Number.isInteger(applicationMonthlyPrice) ||
      applicationMonthlyPrice < 200
    ) {
      return {
        errorStatus: 400,
        errorMessage: 'Weekly price must be at least KSh 100 and monthly price at least KSh 200',
      };
    }

    const { data: applicant, error: applicantErr } = await supabase
      .from('profiles')
      .select('role, tipster_status')
      .eq('id', userId)
      .maybeSingle();
    if (applicantErr) throw applicantErr;
    if (!applicant || applicant.role !== 'user') {
      return { errorStatus: 403, errorMessage: 'Only regular user accounts can apply to become a tipster' };
    }
    if (applicant.tipster_status !== 'none') {
      return { errorStatus: 409, errorMessage: 'You already have a tipster application or account' };
    }

    const { data: pendingApplication, error: pendingErr } = await supabase
      .from('payments')
      .select('id')
      .eq('user_id', userId)
      .eq('kind', 'tipster_application')
      .eq('status', 'PENDING')
      .limit(1)
      .maybeSingle();
    if (pendingErr) throw pendingErr;
    if (pendingApplication) {
      return {
        errorStatus: 409,
        errorMessage: 'Your application payment is still processing. Please wait for confirmation before trying again.',
      };
    }

    amount = TIPSTER_APPLICATION_FEE;
    narration = 'Falcon Forecast - Tipster Application Fee';
    accountReference = 'FFTIPAPP';
  } else {
    return { errorStatus: 400, errorMessage: 'Unknown payment kind' };
  }

  return {
    amount,
    platformCut,
    tipsterNet,
    narration,
    accountReference,
    applicationBio,
    applicationWeeklyPrice,
    applicationMonthlyPrice,
  };
}
