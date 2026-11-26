import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck, Plus, Layers, Pencil, X, Megaphone,
  Users, UserCheck, UserX, DollarSign,
  TrendingUp, Star, AlertCircle, BarChart3, ArrowUpRight, CheckCircle2, Lock, Wallet, Zap
} from 'lucide-react';
import { usePredictions } from '../context/PredictionsContext';
import { useTipsters, PLATFORM_CUT_PCT, isSubscriptionActive } from '../context/TipstersContext';
import { AdminTable } from '../components/AdminTable';
import { AddPredictionModal } from '../components/AddPredictionModal';
import { AdminAdvertisements } from '../components/AdminAdvertisements';
import { WithdrawModal } from '../components/WithdrawModal';
import { useAuth } from '../context/AuthContext';
import { usePlatformPricing } from '../context/PlatformPricingContext';
import { supabase } from '../lib/supabase';
import type { User } from '../types/prediction';

const mapProfileRow = (p: any): User => ({
  id: p.id,
  name: p.name || p.email?.split('@')[0] || 'User',
  email: p.email,
  role: p.role,
  plan: p.plan,
  tipsterStatus: p.tipster_status,
  bio: p.bio,
  avatarUrl: p.avatar_url,
  weeklyPrice: p.weekly_price != null ? Number(p.weekly_price) : undefined,
  monthlyPrice: p.monthly_price != null ? Number(p.monthly_price) : undefined,
  mpesaPhone: p.mpesa_phone || undefined,
  winRate: p.win_rate != null ? Number(p.win_rate) : undefined,
  totalTips: p.total_tips,
  tipsWon: p.tips_won,
  tipsLost: p.tips_lost,
  verified: p.verified,
  canManageNews: p.can_manage_news === true,
  subscribedAt: p.subscribed_at,
  vipExpiresAt: p.vip_expires_at,
  createdAt: p.created_at,
});

type AdminTab = 'predictions' | 'pricing' | 'advertisements' | 'revenue' | 'tipsters' | 'users' | 'payments';

interface PaymentRow {
  id: string;
  reference: string;
  type: 'collect' | 'disburse';
  kind: string;
  amount: number;
  phone: string;
  status: 'PENDING' | 'COMPLETE' | 'FAILED';
  failureMessage: string | null;
  createdAt: string;
}

const mapPaymentRow = (p: any): PaymentRow => ({
  id: p.id,
  reference: p.reference,
  type: p.type,
  kind: p.kind,
  amount: Number(p.amount),
  phone: p.phone,
  status: p.status,
  failureMessage: p.failure_message,
  createdAt: p.created_at,
});

export const AdminPage: React.FC = () => {
  const { predictions, error: predictionsError } = usePredictions();
  const { tipsters, approveTipster, suspendTipster, subscriptions, updateMpesaPhone } = useTipsters();
  const { user, isAdmin, refetchUser } = useAuth();
  const { plans, loading: pricingLoading, error: pricingError, updatePrice } = usePlatformPricing();

  const [activeTab, setActiveTab] = useState<AdminTab>('predictions');
  const [editingPricePlan, setEditingPricePlan] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState('');
  const [priceActionError, setPriceActionError] = useState<string | null>(null);
  const [savingPricePlan, setSavingPricePlan] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  // Admins have nowhere else to set their own payout number — tipsters do it under My
  // Pricing (TipsterDashboardPage), a page admins can't access since it's gated to the
  // tipster role. This is the admin-side equivalent, inline in the Revenue tab.
  const [editingAdminPhone, setEditingAdminPhone] = useState(false);
  const [adminPhoneInput, setAdminPhoneInput] = useState('');

  // Every registered user — the tipsters list from TipstersContext deliberately excludes
  // regular (non-tipster, non-pending) users, so this panel needs its own real fetch of
  // every `profiles` row. RLS only returns the full table once the querying user's own
  // profiles.role is genuinely 'admin' (not just recognized as admin client-side) — see
  // "Public tipsters and own profile viewable" in supabase_schema.sql.
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [newsPermissionError, setNewsPermissionError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    supabase.from('profiles').select('*').then(({ data, error }) => {
      if (error) {
        setUsersError(error.message);
        return;
      }
      setAllUsers((data || []).map(mapProfileRow));
    });
  }, [isAdmin]);

  const setNewsEditorAccess = async (target: User, enabled: boolean) => {
    setNewsPermissionError(null);
    const { error } = await supabase
      .from('profiles')
      .update({ can_manage_news: enabled })
      .eq('id', target.id)
      .select('id')
      .single();
    if (error) {
      setNewsPermissionError(error.message);
      return;
    }
    setAllUsers(users => users.map(current =>
      current.id === target.id ? { ...current, canManageNews: enabled } : current
    ));
  };

  // Payments have no admin UI at all otherwise — a stuck PENDING row or a failed automatic
  // tipster payout is currently only discoverable by querying Supabase directly. RLS's
  // "Admins view all payments" policy already allows this; nothing new needed there.
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [paymentsFilter, setPaymentsFilter] = useState<'problems' | 'all'>('problems');

  useEffect(() => {
    if (!isAdmin) return;
    supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(200).then(({ data, error }) => {
      if (error) {
        setPaymentsError(error.message);
        return;
      }
      setPayments((data || []).map(mapPaymentRow));
    });
  }, [isAdmin]);

  // approveTipster/suspendTipster used to be fired-and-forgotten from the buttons below — a
  // write Supabase's RLS silently matched zero rows on (no thrown error, no `{error}` either,
  // since PostgREST reports "success" either way without a `.select()` to check row count)
  // looked identical to a real success, so the button appeared to "do nothing" and the
  // tipster would show unapproved again on the next real fetch. Now awaited and surfaced.
  const [tipsterActionError, setTipsterActionError] = useState<string | null>(null);
  const [tipsterActionPendingId, setTipsterActionPendingId] = useState<string | null>(null);

  const handleApproveTipster = async (tipsterId: string) => {
    setTipsterActionError(null);
    setTipsterActionPendingId(tipsterId);
    const error = await approveTipster(tipsterId);
    setTipsterActionPendingId(null);
    if (error) setTipsterActionError(error);
  };

  const handleSuspendTipster = async (tipsterId: string) => {
    setTipsterActionError(null);
    setTipsterActionPendingId(tipsterId);
    const error = await suspendTipster(tipsterId);
    setTipsterActionPendingId(null);
    if (error) setTipsterActionError(error);
  };

  const stalePendingCutoff = Date.now() - 15 * 60 * 1000; // Kentapay's own callback should land within minutes
  const problemPayments = payments.filter(p =>
    p.status === 'FAILED' || (p.status === 'PENDING' && new Date(p.createdAt).getTime() < stalePendingCutoff)
  );
  const visiblePayments = paymentsFilter === 'problems' ? problemPayments : payments;

  // Platform Metrics
  const totalPredictions = predictions.length;
  const freePreds = predictions.filter(p => p.tier === 'free').length;
  const vipPreds = predictions.filter(p => p.tier === 'vip').length;
  const wonPreds = predictions.filter(p => p.status === 'won').length;
  const winRate = totalPredictions > 0 ? Math.round((wonPreds / Math.max(totalPredictions, 1)) * 100) : 0;

  const activeTipsters = tipsters.filter(t => t.tipsterStatus === 'active');
  const pendingTipsters = tipsters.filter(t => t.tipsterStatus === 'pending');
  const activeSubscriptions = subscriptions.filter(isSubscriptionActive);
  const totalSubscriptions = activeSubscriptions.length;
  const platformRevenue = activeSubscriptions.reduce((sum, s) => sum + (s.price || 0), 0);

  // Per-tipster revenue breakdown for admin
  const tipsterRevenues = tipsters.map(t => {
    const mySubs = subscriptions.filter(s => s.tipsterId === t.id && isSubscriptionActive(s));
    const gross = mySubs.reduce((sum, s) => sum + (s.price || 0), 0);
    const cut = parseFloat((gross * PLATFORM_CUT_PCT).toFixed(2));
    const net = parseFloat((gross - cut).toFixed(2));
    return { tipster: t, gross, cut, net, count: mySubs.length };
  }).sort((a, b) => b.gross - a.gross);

  const totalGross = tipsterRevenues.reduce((s, r) => s + r.gross, 0);
  const totalPlatformCut = tipsterRevenues.reduce((s, r) => s + r.cut, 0);
  const totalTipsterNet = tipsterRevenues.reduce((s, r) => s + r.net, 0);

  // Lifetime platform money — unlike totalGross/totalPlatformCut above (which only look at
  // currently-ACTIVE tipster subscriptions), these sum every COMPLETE payment ever, tipster
  // and VIP alike, so a subscription expiring doesn't make its past revenue disappear from
  // the historical picture.
  const completedPayments = payments.filter(p => p.status === 'COMPLETE');
  const vipRevenue = completedPayments.filter(p => p.kind === 'vip_subscription').reduce((s, p) => s + p.amount, 0);
  const tipsterSubRevenue = completedPayments.filter(p => p.kind === 'tipster_subscription').reduce((s, p) => s + p.amount, 0);
  // Platform Revenue: the total gross that has ever flowed through the platform, tipster
  // subscriptions and VIP combined — a top-line, lifetime number.
  const lifetimePlatformRevenue = tipsterSubRevenue + vipRevenue;
  // Platform Earnings: what the platform actually keeps — the 20% cut of tipster subs, plus
  // the full amount of every VIP subscription (VIP isn't split with any tipster). This is the
  // number that funds the withdrawable balance below, distinct from the gross revenue above.
  const platformEarnings = parseFloat((tipsterSubRevenue * PLATFORM_CUT_PCT).toFixed(2)) + vipRevenue;

  const TABS: { key: AdminTab; label: string; icon: React.ElementType; count?: number }[] = [
    { key: 'predictions', label: 'Predictions CMS', icon: Layers, count: totalPredictions },
    { key: 'pricing', label: 'VIP Pricing', icon: DollarSign },
    { key: 'advertisements', label: 'Advertisements', icon: Megaphone },
    { key: 'revenue', label: 'Revenue', icon: BarChart3, count: undefined },
    { key: 'tipsters', label: 'Tipsters', icon: Star, count: tipsters.length },
    { key: 'users', label: 'All Users', icon: Users, count: allUsers.length },
    { key: 'payments', label: 'Payments', icon: AlertCircle, count: problemPayments.length },
  ];

  const statusBadge = (status: string) => {
    if (status === 'active') return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800';
    if (status === 'pending') return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800';
    if (status === 'suspended') return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-300 dark:border-rose-800';
    return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800';
  };

  const roleBadge = (role: string) => {
    if (role === 'admin') return 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-400 border-purple-300 dark:border-purple-800';
    if (role === 'tipster') return 'bg-sky-50 dark:bg-sky-950/40 text-[#0EA5E9] border-sky-200 dark:border-sky-800';
    return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800';
  };

  const saveVipPrice = async (planId: string) => {
    setPriceActionError(null);
    setSavingPricePlan(planId);
    const error = await updatePrice(planId, Number(priceInput));
    setSavingPricePlan(null);
    if (error) {
      setPriceActionError(error.message);
      return;
    }
    setEditingPricePlan(null);
  };

  // Guard: this panel exposes platform revenue and every tipster's earnings — RLS blocks
  // the underlying mutations for non-admins, but the page itself must never even render
  // for them in the first place.
  if (!user || !isAdmin) {
    return (
      <div className="max-w-2xl mx-auto px-4 pt-32 pb-28 text-center">
        <Lock className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-4" />
        <h2 className="text-2xl font-black text-slate-800 dark:text-slate-200 mb-2">Admins Only</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
          This panel is restricted to Falcon Forecast administrators.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0EA5E9] text-white font-bold rounded-xl text-sm shadow-md hover:bg-sky-600 dark:hover:bg-sky-500 transition-colors"
        >
          Back to Home <ArrowUpRight className="w-4 h-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-24 pb-28 md:pb-10 space-y-8 bg-white dark:bg-[#111c30] min-h-screen">

      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div>
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-[#0EA5E9] text-xs font-bold uppercase tracking-wider mb-2">
            <ShieldCheck className="w-4 h-4" />
            <span>Super Admin Control Panel</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white">Platform Management</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Full CRUD over predictions, tipsters, users. Approve tipsters, set pricing, view revenue.
          </p>
        </div>

        <div className="flex items-center space-x-3">
          {activeTab === 'predictions' && (
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-5 py-2.5 bg-[#0EA5E9] hover:bg-sky-600 dark:hover:bg-sky-500 text-white font-extrabold text-xs rounded-xl shadow-md transition-all flex items-center space-x-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>New Prediction</span>
            </button>
          )}
        </div>
      </div>

      {/* Platform Metrics Cards */}
      {predictionsError && (
        <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
          Could not load predictions: {predictionsError}
        </p>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-bold uppercase">Predictions</span>
            <Layers className="w-4 h-4 text-[#0EA5E9]" />
          </div>
          <span className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white font-mono">{totalPredictions}</span>
          <p className="text-[10px] text-slate-400 dark:text-slate-500">{freePreds} Free · {vipPreds} VIP</p>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-bold uppercase">Win Rate</span>
            <TrendingUp className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
          </div>
          <span className="text-2xl sm:text-3xl font-black text-emerald-600 dark:text-emerald-400 font-mono">{winRate}%</span>
          <p className="text-[10px] text-slate-400 dark:text-slate-500">{wonPreds} won of {totalPredictions}</p>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-bold uppercase">Active Tipsters</span>
            <Star className="w-4 h-4 text-amber-400 dark:text-amber-500 fill-amber-300" />
          </div>
          <span className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white font-mono">{activeTipsters.length}</span>
          {pendingTipsters.length > 0 && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">⚠ {pendingTipsters.length} pending approval</p>
          )}
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-bold uppercase">Platform Rev.</span>
            <DollarSign className="w-4 h-4 text-[#0EA5E9]" />
          </div>
          <span className="text-2xl sm:text-3xl font-black text-[#0EA5E9] font-mono">KSh {platformRevenue.toLocaleString()}</span>
          <p className="text-[10px] text-slate-400 dark:text-slate-500">{totalSubscriptions} active subscriptions</p>
        </div>
      </div>

      {/* Pending Tipster Approval Banner */}
      {pendingTipsters.length > 0 && (
        <div className="flex items-center justify-between px-5 py-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-2xl">
          <div className="flex items-center space-x-2 text-amber-800 dark:text-amber-400">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span className="text-xs font-bold">
              {pendingTipsters.length} tipster application{pendingTipsters.length > 1 ? 's' : ''} awaiting your approval.
            </span>
          </div>
          <button
            onClick={() => setActiveTab('tipsters')}
            className="text-[11px] font-bold text-amber-700 dark:text-amber-400 underline underline-offset-2"
          >
            Review now →
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex gap-1">
        {TABS.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center space-x-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors -mb-px ${
              activeTab === tab.key
                ? 'border-[#0EA5E9] text-[#0EA5E9]'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                activeTab === tab.key ? 'bg-sky-50 dark:bg-sky-950/40 text-[#0EA5E9]' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab: Predictions CMS */}
      {activeTab === 'predictions' && (
        <AdminTable onOpenAddModal={() => setIsAddModalOpen(true)} />
      )}

      {activeTab === 'pricing' && (
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-black text-slate-900 dark:text-white">Platform VIP prices</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Update platform-wide Premium plan prices. The price shown at checkout and charged by M-Pesa use this value.
            </p>
          </div>
          {(pricingError || priceActionError) && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {priceActionError || `Could not load VIP prices: ${pricingError}`}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            {plans.map(plan => (
              <div key={plan.id} className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 space-y-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{plan.period.replace('/', '')}</p>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1">{plan.name}</h3>
                </div>
                {editingPricePlan === plan.id ? (
                  <div className="flex items-center gap-2">
                    <label className="flex-1">
                      <span className="sr-only">Price in Kenyan shillings</span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={priceInput}
                        onChange={event => setPriceInput(event.target.value)}
                        className="w-full input-field text-sm"
                      />
                    </label>
                    <button
                      onClick={() => saveVipPrice(plan.id)}
                      disabled={savingPricePlan === plan.id || pricingLoading || !!pricingError}
                      className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 disabled:opacity-50"
                      aria-label={`Save ${plan.name} price`}
                      title="Save price"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setEditingPricePlan(null)}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500"
                      aria-label="Cancel price edit"
                      title="Cancel"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-xl font-black font-mono text-slate-900 dark:text-white">{plan.price}</span>
                    <button
                      disabled={pricingLoading || !!pricingError}
                      onClick={() => {
                        setPriceActionError(null);
                        setEditingPricePlan(plan.id);
                        setPriceInput(String(plan.rawPrice));
                      }}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-[#0EA5E9]"
                      aria-label={`Edit ${plan.name} price`}
                      title="Edit VIP price"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'advertisements' && <AdminAdvertisements />}

      {/* Tab: Platform Revenue & Sources */}
      {activeTab === 'revenue' && (
        <div className="space-y-6">
          {/* Withdrawable Balance — the platform's own real, spendable money (platform_cut +
              full VIP amounts, credited automatically on every completed payment — see
              resolvePayment.js). Separate from the Revenue/Earnings figures below, which are
              informational totals, not what's actually available to cash out right now. */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-md">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5" /> Available Balance
              </span>
              <span className="text-3xl font-black font-mono block mt-1">KSh {(user?.balance ?? 0).toLocaleString()}</span>
              <p className="text-[10px] opacity-70 mt-0.5">Platform's 20% cut + full VIP revenue, credited automatically — withdraw any amount, anytime</p>
            </div>
            {user?.mpesaPhone ? (
              <button
                onClick={() => setWithdrawOpen(true)}
                disabled={(user?.balance ?? 0) <= 0}
                className="px-5 py-3 bg-white text-emerald-700 font-black text-xs uppercase tracking-wider rounded-xl shadow-md transition-all hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 flex-shrink-0"
              >
                <Wallet className="w-4 h-4" /> Withdraw
              </button>
            ) : editingAdminPhone ? (
              <form
                onSubmit={e => {
                  e.preventDefault();
                  if (!user || !adminPhoneInput.trim()) return;
                  updateMpesaPhone(user.id, adminPhoneInput.trim());
                  setEditingAdminPhone(false);
                }}
                className="flex items-center gap-2 flex-shrink-0"
              >
                <input
                  autoFocus
                  type="tel"
                  value={adminPhoneInput}
                  onChange={e => setAdminPhoneInput(e.target.value)}
                  placeholder="0712345678"
                  className="w-36 px-3 py-2.5 rounded-xl border-0 text-xs font-bold text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-white"
                />
                <button type="submit" className="px-3 py-2.5 bg-white text-emerald-700 font-black text-xs uppercase rounded-xl shadow-md">Save</button>
              </form>
            ) : (
              <button
                onClick={() => { setAdminPhoneInput(''); setEditingAdminPhone(true); }}
                className="px-5 py-3 bg-white/15 hover:bg-white/25 text-white font-bold text-xs rounded-xl transition-all flex-shrink-0"
              >
                Add M-Pesa number to withdraw
              </button>
            )}
          </div>

          {/* Platform Revenue vs Platform Earnings — kept visually distinct on purpose.
              Revenue is the lifetime gross that has flowed through the platform (tipster subs
              + VIP combined); Earnings is only the slice the platform actually keeps (20% of
              tipster subs, 100% of VIP). Revenue will always be the bigger number — most of a
              tipster subscription's gross belongs to the tipster, not the platform. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-gradient-to-br from-[#0EA5E9] to-sky-700 text-white shadow-md space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">Platform Revenue</span>
                <DollarSign className="w-4 h-4 opacity-70" />
              </div>
              <span className="text-3xl font-black font-mono">KSh {lifetimePlatformRevenue.toLocaleString()}</span>
              <p className="text-[10px] opacity-70">Lifetime gross collected — tipster subs + VIP combined</p>
            </div>
            <div className="p-5 rounded-2xl bg-white dark:bg-[#111c30] border border-emerald-200 dark:border-emerald-800 shadow-xs space-y-1">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-[10px] font-bold uppercase tracking-wider">Platform Earnings</span>
                <TrendingUp className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
              </div>
              <span className="text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400">KSh {platformEarnings.toLocaleString()}</span>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">What the platform actually keeps — 20% of tipster subs + 100% of VIP</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-2xl p-5">
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Zap className="w-5 h-5 text-[#0EA5E9]" />
                Active Tipster Subscriptions Snapshot
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                Currently-active tipster subscriptions only (expired ones drop out) — the breakdown below, and the
                basis for the per-tipster table. FalconForecast takes a 20% cut on every tipster subscription.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono">
              <div className="bg-white dark:bg-[#111c30] px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 shadow-xs">
                <span className="text-[10px] text-slate-400 dark:text-slate-500 block uppercase font-sans font-bold">Total Gross</span>
                <span className="text-lg font-black text-slate-900 dark:text-white">KSh {totalGross.toLocaleString()}</span>
              </div>
              <div className="bg-white dark:bg-[#111c30] px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 shadow-xs">
                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block uppercase font-sans font-bold">Platform Cut (20%)</span>
                <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">KSh {totalPlatformCut.toLocaleString()}</span>
              </div>
              <div className="bg-white dark:bg-[#111c30] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block uppercase font-sans font-bold">Tipsters Payout (80%)</span>
                <span className="text-lg font-black text-slate-700 dark:text-slate-300">KSh {totalTipsterNet.toLocaleString()}</span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800/60 flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Revenue Breakdown by Tipster Source</h4>
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">{tipsterRevenues.length} active revenue streams</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4">Tipster Source</th>
                    <th className="py-3.5 px-4 text-center">Active Subs</th>
                    <th className="py-3.5 px-4 text-center">Weekly / Monthly Price</th>
                    <th className="py-3.5 px-4 text-center">Gross Generated</th>
                    <th className="py-3.5 px-4 text-center">Platform Revenue (20%)</th>
                    <th className="py-3.5 px-4 text-right">Tipster Payout (80%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                  {tipsterRevenues.map(({ tipster: t, gross, cut, net, count }) => (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-3">
                          <img
                            src={t.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=60'}
                            alt={t.name}
                            className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                          />
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1">
                              {t.name}
                              {t.verified && <CheckCircle2 className="w-3 h-3 text-[#0EA5E9]" />}
                            </span>
                            <span className="block text-[10px] text-slate-400 dark:text-slate-500 font-mono">{t.email}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-800 dark:text-slate-200">
                        {count}
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono text-slate-500 dark:text-slate-400 text-[11px]">
                        KSh {t.weeklyPrice ?? 'Not set'} / KSh {t.monthlyPrice ?? 'Not set'}
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-900 dark:text-white">
                        KSh {gross.toLocaleString()}
                      </td>

                      <td className="py-3.5 px-4 text-center font-mono font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40/40">
                        KSh {cut.toLocaleString()}
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        KSh {net.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab: Tipsters Management */}
      {activeTab === 'tipsters' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Approve or suspend tipster accounts. Update their subscription pricing. Changes sync to Supabase instantly.
          </p>

          {tipsterActionError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{tipsterActionError}</span>
            </div>
          )}

          <div className="bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4">Tipster</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-center">Win Rate</th>
                    <th className="py-3.5 px-4 text-center">Record (W-L)</th>
                    <th className="py-3.5 px-4 text-center">Subscribers</th>
                    <th className="py-3.5 px-4 text-center">Weekly Price</th>
                    <th className="py-3.5 px-4 text-center">Monthly Price</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                  {tipsters.map(t => {
                    return (
                      <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center space-x-3">
                            <img
                              src={t.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=60'}
                              alt={t.name}
                              className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                            />
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">{t.name}</span>
                              <span className="block text-[10px] text-slate-400 dark:text-slate-500 font-mono">{t.email}</span>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <span className={`text-[10px] font-bold px-2 py-1 rounded-full border ${statusBadge(t.tipsterStatus || 'none')}`}>
                            {t.tipsterStatus === 'active' ? '✅ Active' : t.tipsterStatus === 'pending' ? '⏳ Pending' : t.tipsterStatus === 'suspended' ? '🚫 Suspended' : '—'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-center font-mono font-bold text-[#0EA5E9]">
                          {t.winRate ?? 0}%
                        </td>

                        <td className="py-3.5 px-4 text-center font-mono text-slate-600 dark:text-slate-300">
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">{t.tipsWon ?? 0}W</span>
                          {' – '}
                          <span className="text-rose-500 dark:text-rose-400 font-bold">{t.tipsLost ?? 0}L</span>
                          <span className="block text-[9px] text-slate-400 dark:text-slate-500 font-sans">{t.totalTips ?? 0} tips given</span>
                        </td>

                        <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-800 dark:text-slate-200">
                          {t.subscribersCount || 0}
                        </td>

                        <td className="py-3.5 px-4 text-center font-mono">
                          <span className="text-slate-500 dark:text-slate-400">KSh {t.weeklyPrice ?? 'Not set'}</span>
                          <span className="text-[9px] text-slate-400 dark:text-slate-500 block">set by tipster</span>
                        </td>

                        <td className="py-3.5 px-4 text-center font-mono">
                          <span className="text-slate-500 dark:text-slate-400">KSh {t.monthlyPrice ?? 'Not set'}</span>
                          <span className="text-[9px] text-slate-400 dark:text-slate-500 block">set by tipster</span>
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            {t.tipsterStatus === 'pending' && (
                              <button
                                onClick={() => handleApproveTipster(t.id)}
                                disabled={tipsterActionPendingId === t.id}
                                className="px-2 py-1 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 rounded border border-emerald-300 dark:border-emerald-800 text-[10px] font-bold flex items-center space-x-1 disabled:opacity-50"
                                title="Approve tipster"
                              >
                                <UserCheck className="w-3 h-3" />
                                <span>{tipsterActionPendingId === t.id ? 'Approving…' : 'Approve'}</span>
                              </button>
                            )}
                            {t.tipsterStatus === 'active' && (
                              <button
                                onClick={() => handleSuspendTipster(t.id)}
                                disabled={tipsterActionPendingId === t.id}
                                className="px-2 py-1 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/40 rounded border border-rose-300 dark:border-rose-800 text-[10px] font-bold flex items-center space-x-1 disabled:opacity-50"
                                title="Suspend tipster"
                              >
                                <UserX className="w-3 h-3" />
                                <span>{tipsterActionPendingId === t.id ? 'Suspending…' : 'Suspend'}</span>
                              </button>
                            )}
                            {t.tipsterStatus === 'suspended' && (
                              <button
                                onClick={() => handleApproveTipster(t.id)}
                                disabled={tipsterActionPendingId === t.id}
                                className="px-2 py-1 bg-sky-50 dark:bg-sky-950/40 text-[#0EA5E9] hover:bg-sky-100 dark:hover:bg-sky-900/40 rounded border border-sky-200 dark:border-sky-800 text-[10px] font-bold disabled:opacity-50"
                                title="Reinstate tipster"
                              >
                                {tipsterActionPendingId === t.id ? 'Reinstating…' : 'Reinstate'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab: All Users */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Overview of all registered users, their roles, plans, and subscription status. Grant News Editor access to trusted users who should publish and manage articles.
          </p>

          {newsPermissionError && (
            <p className="text-xs font-semibold text-rose-500 dark:text-rose-400">Could not update News Editor access: {newsPermissionError}</p>
          )}
          {usersError && (
            <p className="text-xs font-semibold text-rose-500 dark:text-rose-400">
              Failed to load users: {usersError}. This usually means your own profiles.role isn't
              actually 'admin' in the database — Row Level Security blocks seeing other users'
              rows otherwise, even if this panel let you in.
            </p>
          )}

          <div className="bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4">User</th>
                    <th className="py-3.5 px-4 text-center">Role</th>
                    <th className="py-3.5 px-4 text-center">Plan</th>
                    <th className="py-3.5 px-4 text-center">Tipster Status</th>
                    <th className="py-3.5 px-4 text-center">News Editor</th>
                    <th className="py-3.5 px-4 text-right">Joined</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                  {allUsers.map(u => (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-3">
                          {u.avatarUrl ? (
                            <img src={u.avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#0EA5E9] to-sky-700 flex items-center justify-center text-white font-extrabold text-xs">
                              {u.name?.charAt(0) || '?'}
                            </div>
                          )}
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white block">{u.name}</span>
                            <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">{u.email}</span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-full border capitalize ${roleBadge(u.role)}`}>
                          {u.role}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-full border capitalize ${
                          u.plan !== 'free'
                            ? 'bg-sky-50 dark:bg-sky-950/40 text-[#0EA5E9] border-sky-200 dark:border-sky-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                        }`}>
                          {u.plan.replace(/_/g, ' ')}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {u.tipsterStatus && u.tipsterStatus !== 'none' ? (
                          <span className={`text-[10px] font-bold px-2 py-1 rounded-full border ${statusBadge(u.tipsterStatus)}`}>
                            {u.tipsterStatus}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <label className="inline-flex items-center gap-2 text-[10px] font-semibold">
                          <input
                            type="checkbox"
                            checked={u.canManageNews === true}
                            onChange={event => setNewsEditorAccess(u, event.target.checked)}
                            aria-label={`Grant News Editor access to ${u.name}`}
                            className="accent-[#0EA5E9]"
                          />
                          {u.canManageNews ? 'Enabled' : 'Off'}
                        </label>
                      </td>

                      <td className="py-3.5 px-4 text-right font-mono text-slate-500 dark:text-slate-400 text-[10px]">
                        {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab: Payments — the only place a stuck PENDING row or a failed automatic tipster
          payout is visible at all otherwise; those only ever showed up as a raw Supabase
          query before this existed. */}
      {activeTab === 'payments' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              "Problems" = failed, or still pending 15+ minutes after being created (Kentapay's
              callback should normally land within minutes — a payment stuck longer than that
              likely means a dropped callback; check /api/kentapay/query-status's reconciliation
              or the reference directly with Kentapay support).
            </p>
            <div className="flex gap-1.5 flex-shrink-0">
              {(['problems', 'all'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => setPaymentsFilter(f)}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider border ${
                    paymentsFilter === f
                      ? 'bg-[#0EA5E9] text-white border-[#0EA5E9]'
                      : 'bg-white dark:bg-[#111c30] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:border-[#0EA5E9]'
                  }`}
                >
                  {f === 'problems' ? `Problems (${problemPayments.length})` : `All (${payments.length})`}
                </button>
              ))}
            </div>
          </div>

          {paymentsError && (
            <p className="text-xs font-semibold text-rose-500 dark:text-rose-400">Failed to load payments: {paymentsError}</p>
          )}

          <div className="bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3.5 px-4">Reference</th>
                    <th className="py-3.5 px-4">Type / Kind</th>
                    <th className="py-3.5 px-4 text-center">Amount</th>
                    <th className="py-3.5 px-4">Phone / Method</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Failure Reason</th>
                    <th className="py-3.5 px-4 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                  {visiblePayments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400 dark:text-slate-500">
                        {paymentsFilter === 'problems' ? 'No payment problems right now.' : 'No payments yet.'}
                      </td>
                    </tr>
                  ) : visiblePayments.map(p => (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4 font-mono text-[10px] text-slate-500 dark:text-slate-400">{p.reference}</td>
                      <td className="py-3 px-4">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{p.type}</span>
                        <span className="block text-[10px] text-slate-400 dark:text-slate-500">{p.kind.replace(/_/g, ' ')}</span>
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-800 dark:text-slate-200">KSh {p.amount.toLocaleString()}</td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">{p.phone}</td>
                      <td className="py-3 px-4">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-full border ${
                          p.status === 'COMPLETE' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800'
                            : p.status === 'FAILED' ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-300 dark:border-rose-800'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800'
                        }`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 max-w-[220px] truncate" title={p.failureMessage || undefined}>
                        {p.failureMessage || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 dark:text-slate-400 text-[10px]">
                        {new Date(p.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add Prediction Modal */}
      <AddPredictionModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
      />

      <WithdrawModal
        isOpen={withdrawOpen}
        onClose={() => setWithdrawOpen(false)}
        balance={user?.balance ?? 0}
        mpesaPhone={user?.mpesaPhone}
        onSuccess={refetchUser}
      />
    </div>
  );
};
