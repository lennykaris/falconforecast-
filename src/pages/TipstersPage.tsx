import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Crown, CheckCircle2, Star, UserCheck, Lock,
  Filter, Trophy, Zap, X, TrendingUp, ArrowRight, Smartphone, ShieldCheck, ListChecks
} from 'lucide-react';
import { useTipsters } from '../context/TipstersContext';
import { useAuth } from '../context/AuthContext';
import { usePredictions } from '../context/PredictionsContext';
import { ALL_LEAGUES, ALL_MARKETS } from '../data/tipsters';
import { usePaymentFlow } from '../hooks/usePaymentFlow';
import { PaymentPendingView } from '../components/PaymentPendingView';
import { PaymentMethodTabs, type PaymentMethod } from '../components/PaymentMethodTabs';
import { PayPalCheckout } from '../components/PayPalCheckout';
import { Confetti } from '../components/Confetti';
import { TipsterReviewsSection } from '../components/TipsterReviewsSection';
import { PredictionCard } from '../components/PredictionCard';
import { ConvertedPrice } from '../components/ConvertedPrice';
import type { User } from '../types/prediction';

export const TipstersPage: React.FC = () => {
  const { tipsters, isSubscribedToTipster, refetchSubscriptions } = useTipsters();
  const { user, isTipster, isAdmin } = useAuth();
  const { predictions } = usePredictions();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedTipster, setSelectedTipster] = useState<User | null>(null);
  // Separate from selectedTipster (which opens the Subscribe modal) — clicking "See Tips" on
  // a card should show that tipster's picks without forcing a non-subscriber through the
  // checkout flow first; PredictionCard's own paywall keeps the actual VIP content locked for
  // anyone who isn't subscribed regardless.
  const [viewingTipsterTips, setViewingTipsterTips] = useState<User | null>(null);
  const [subscriptionCycle, setSubscriptionCycle] = useState<'weekly' | 'monthly'>('monthly');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('card');
  const [phone, setPhone] = useState('');
  const { payState, payError, submit, markSuccess, reset } = usePaymentFlow();

  // Filters
  const [activeLeague, setActiveLeague] = useState<string>('All');
  const [activeMarket, setActiveMarket] = useState<string>('All');

  // Active only — matches the marketplace grid below. A suspended tipster's `verified` flag
  // was never cleared on suspension, so `|| t.verified` here used to keep them subscribable
  // (and, via the deep-link effect below, payable) after being cut off.
  const activeTipsters = tipsters.filter(t => t.tipsterStatus === 'active');

  // Deep link from a locked prediction card: /tipsters?subscribe=<tipsterId> auto-opens that
  // tipster's modal — resolved against activeTipsters, not the raw `tipsters` list, so a
  // suspended tipster's stale link (e.g. from a VIP prediction they published before being
  // suspended) can't still open a real checkout for them.
  useEffect(() => {
    const subscribeId = searchParams.get('subscribe');
    if (subscribeId && activeTipsters.length > 0) {
      const target = activeTipsters.find(t => t.id === subscribeId);
      if (target) setSelectedTipster(target);
      searchParams.delete('subscribe');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipsters]);

  // Keeps only one modal open at a time — e.g. clicking "Subscribe to Unlock" on a locked
  // pick inside the See Tips modal navigates to ?subscribe=<id>, which opens the Subscribe
  // modal via the effect above; without this the See Tips modal stayed open underneath it.
  useEffect(() => {
    if (selectedTipster) {
      setViewingTipsterTips(null);
      setSubscriptionCycle(
        selectedTipster.monthlyPrice != null && selectedTipster.monthlyPrice > 0 ? 'monthly' : 'weekly'
      );
    }
  }, [selectedTipster]);

  const filtered = activeTipsters.filter(t => {
    const leagueOk = activeLeague === 'All' || (t.leagues || []).includes(activeLeague);
    const marketOk = activeMarket === 'All' || (t.markets || []).includes(activeMarket);
    return leagueOk && marketOk;
  });

  const completeSubscriptionSuccess = async () => {
    await refetchSubscriptions();
    setTimeout(() => {
      reset();
      setSelectedTipster(null);
      setPhone('');
    }, 2200);
  };

  const handleSubscribe = async (tipster: User) => {
    if (!user || !phone.trim()) return;
    const success = await submit({ kind: 'tipster_subscription', tipsterId: tipster.id, billingCycle: subscriptionCycle, phone });
    if (success) {
      await completeSubscriptionSuccess();
    }
  };

  const handlePayPalSubscribeSuccess = async () => {
    markSuccess();
    await completeSubscriptionSuccess();
  };

  const handleCloseSubscribeModal = () => {
    reset();
    setSelectedTipster(null);
    setPhone('');
  };

  const clearFilters = () => { setActiveLeague('All'); setActiveMarket('All'); };
  const hasFilters = activeLeague !== 'All' || activeMarket !== 'All';
  const selectedPrice = selectedTipster
    ? (subscriptionCycle === 'weekly' ? selectedTipster.weeklyPrice : selectedTipster.monthlyPrice)
    : undefined;

  return (
    <div className="min-h-screen bg-white dark:bg-[#0f1827]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-24 pb-28 md:pb-12 space-y-8">

        {/* ── Hero Header ── */}
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-[#0EA5E9] text-xs font-bold uppercase tracking-wider">
            <Crown className="w-4 h-4 fill-[#0EA5E9]" />
            <span>Verified Tipster Marketplace</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 dark:text-white">
            Subscribe to Expert Tipsters
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Browse verified football analysts by league and market type. Subscribe directly to unlock their VIP predictions.
          </p>
          {!isTipster && !isAdmin && (
            <Link
              to="/apply-tipster"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0EA5E9] hover:underline underline-offset-2"
            >
              Are you a tipster? Apply to publish your own tips <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>

        {/* ── Filter Bar ── */}
        <div className="bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
              <Filter className="w-3.5 h-3.5 text-[#0EA5E9]" />
              Filter Tipsters
            </div>
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="flex items-center gap-1 text-[10px] font-bold text-rose-500 hover:text-rose-700"
              >
                <X className="w-3 h-3" /> Clear filters
              </button>
            )}
          </div>

          {/* League filter chips */}
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase mb-2 flex items-center gap-1">
              <Trophy className="w-3 h-3" /> League
            </p>
            <div className="flex flex-wrap gap-2">
              {['All', ...ALL_LEAGUES].map(lg => (
                <button
                  key={lg}
                  onClick={() => setActiveLeague(lg)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                    activeLeague === lg
                      ? 'bg-[#0EA5E9] text-white border-[#0EA5E9]'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-600 hover:border-[#0EA5E9] hover:text-[#0EA5E9]'
                  }`}
                >
                  {lg}
                </button>
              ))}
            </div>
          </div>

          {/* Market filter chips */}
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase mb-2 flex items-center gap-1">
              <Zap className="w-3 h-3" /> Market Type
            </p>
            <div className="flex flex-wrap gap-2">
              {['All', ...ALL_MARKETS].map(mk => (
                <button
                  key={mk}
                  onClick={() => setActiveMarket(mk)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                    activeMarket === mk
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-600 hover:border-amber-400 hover:text-amber-600'
                  }`}
                >
                  {mk}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Results count ── */}
        <div className="flex items-center justify-between">
          <p className="text-xs text-slate-500">
            Showing <strong>{filtered.length}</strong> of {activeTipsters.length} active tipsters
            {hasFilters && <span className="text-[#0EA5E9]"> (filtered)</span>}
          </p>
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <TrendingUp className="w-3 h-3 text-emerald-500" />
            Sorted by win rate
          </div>
        </div>

        {/* ── Tipster Cards Grid ── */}
        {filtered.length === 0 ? (
          <div className="text-center py-20 space-y-2">
            <Star className="w-10 h-10 text-slate-200 mx-auto" />
            <p className="text-sm font-bold text-slate-400">No tipsters match these filters</p>
            <button onClick={clearFilters} className="text-xs text-[#0EA5E9] underline underline-offset-2">
              Clear filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[...filtered]
              .sort((a, b) => (b.winRate || 0) - (a.winRate || 0))
              .map(tipster => {
                // Admins get every tipster's content unlocked without an actual paid
                // subscription — matches PredictionCard's own admin bypass.
                const subscribed = isAdmin || (user ? isSubscribedToTipster(user.id, tipster.id) : false);
                const hasSubscriptionPrice =
                  (tipster.weeklyPrice != null && tipster.weeklyPrice > 0) ||
                  (tipster.monthlyPrice != null && tipster.monthlyPrice > 0);
                return (
                  <div
                    key={tipster.id}
                    className="group bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-3xl p-6 shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between space-y-5"
                  >
                    <div className="space-y-4">
                      {/* Avatar & Name */}
                      <div className="flex items-center space-x-4">
                        <div className="relative">
                          <img
                            src={tipster.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250'}
                            alt={tipster.name}
                            className="w-16 h-16 rounded-2xl object-cover border-2 border-[#0EA5E9]"
                          />
                          {tipster.verified && (
                            <span className="absolute -bottom-1 -right-1 w-5 h-5 bg-[#0EA5E9] rounded-full flex items-center justify-center">
                              <CheckCircle2 className="w-3 h-3 text-white" />
                            </span>
                          )}
                        </div>
                        <div>
                          <h3 className="text-base font-black text-slate-900 dark:text-white">{tipster.name}</h3>
                          <span className="text-[11px] font-semibold text-slate-400">
                            {tipster.subscribersCount?.toLocaleString() || 0} subscribers
                          </span>
                          {tipster.reviewCount ? (
                            <span className="flex items-center gap-1 text-[11px] font-bold text-amber-500 mt-0.5">
                              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                              {tipster.avgRating} <span className="text-slate-400 font-semibold">({tipster.reviewCount})</span>
                            </span>
                          ) : (
                            <span className="block text-[10px] text-slate-300 dark:text-slate-600 mt-0.5">No reviews yet</span>
                          )}
                        </div>
                      </div>

                      {/* Bio */}
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                        {tipster.bio}
                      </p>

                      {/* League Tags */}
                      {tipster.leagues && tipster.leagues.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {tipster.leagues.map(lg => (
                            <button
                              key={lg}
                              onClick={() => setActiveLeague(lg)}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 dark:bg-sky-950/40 text-[#0EA5E9] border border-sky-200 dark:border-sky-800 hover:bg-sky-100 transition-colors"
                            >
                              {lg}
                            </button>
                          ))}
                          {tipster.markets && tipster.markets.map(mk => (
                            <button
                              key={mk}
                              onClick={() => setActiveMarket(mk)}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-600 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 transition-colors"
                            >
                              {mk}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Stats — win_rate/tips_won/tips_lost/total_tips are all computed by a
                          DB trigger from real settled predictions, never self-reported. */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="p-3 bg-sky-50 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900 rounded-2xl text-center">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Win Rate</span>
                          <span className="text-xl font-black text-[#0EA5E9] font-mono">{tipster.winRate ?? 0}%</span>
                        </div>
                        <div className="p-3 bg-slate-50 dark:bg-slate-700/40 border border-slate-200 dark:border-slate-600 rounded-2xl text-center">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Record</span>
                          <span className="text-sm font-black font-mono">
                            <span className="text-emerald-600">{tipster.tipsWon ?? 0}W</span>
                            <span className="text-slate-300 dark:text-slate-600"> - </span>
                            <span className="text-rose-500">{tipster.tipsLost ?? 0}L</span>
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => setViewingTipsterTips(tipster)}
                        className="w-full flex items-center justify-center gap-1 text-[10px] font-bold text-[#0EA5E9] hover:underline"
                      >
                        <ListChecks className="w-3 h-3" />
                        See Tips ({tipster.totalTips ?? 0})
                      </button>
                    </div>

                    {/* Pricing & CTA */}
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-700 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-center">
                          <p className="text-[9px] font-bold text-slate-400 uppercase">Weekly</p>
                          <p className="text-base font-black text-slate-900 dark:text-white font-mono">{tipster.weeklyPrice != null ? `KSh ${tipster.weeklyPrice}` : 'Not set'}<span className="text-[10px] text-slate-400">/wk</span></p>
                          {tipster.weeklyPrice != null && <ConvertedPrice kes={tipster.weeklyPrice} className="text-[9px] text-slate-400 dark:text-slate-500 block" />}
                        </div>
                        <div className="w-px h-8 bg-slate-200 dark:bg-slate-600" />
                        <div className="text-center">
                          <p className="text-[9px] font-bold text-slate-400 uppercase">Monthly</p>
                          <p className="text-base font-black text-[#0EA5E9] font-mono">{tipster.monthlyPrice != null ? `KSh ${tipster.monthlyPrice}` : 'Not set'}<span className="text-[10px] text-slate-400">/mo</span></p>
                          {tipster.monthlyPrice != null && <ConvertedPrice kes={tipster.monthlyPrice} className="text-[9px] text-slate-400 dark:text-slate-500 block" />}
                        </div>
                        <div className="w-px h-8 bg-slate-200 dark:bg-slate-600" />
                        <div className="text-center">
                          <p className="text-[9px] font-bold text-emerald-500 uppercase">Save</p>
                          <p className="text-xs font-black text-emerald-600">
                            {tipster.weeklyPrice != null && tipster.weeklyPrice > 0 && tipster.monthlyPrice != null
                              ? `${Math.round(100 - (tipster.monthlyPrice / (tipster.weeklyPrice * 4.3)) * 100)}%`
                              : '—'}
                          </p>
                        </div>
                      </div>

                      {subscribed ? (
                        <div className="w-full py-3 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 font-bold text-xs uppercase tracking-wider rounded-xl border border-emerald-300 dark:border-emerald-700 text-center flex items-center justify-center space-x-1.5">
                          <UserCheck className="w-4 h-4" />
                          <span>Tipster Picks Unlocked</span>
                        </div>
                      ) : (
                        <button
                          disabled={!hasSubscriptionPrice}
                          onClick={() => {
                            if (!user) { window.location.href = '/login'; return; }
                            setSelectedTipster(tipster);
                          }}
                          className="w-full py-3.5 bg-[#0EA5E9] hover:bg-sky-600 text-white font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-md transition-all hover:shadow-lg flex items-center justify-center space-x-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Crown className="w-4 h-4 fill-white" />
                          <span>{hasSubscriptionPrice ? `Subscribe to ${tipster.name.split(' ')[0]}` : 'Pricing not set'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {/* ── Subscribe Modal ── */}
        {selectedTipster && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
            {payState === 'success' && <Confetti />}
            <div className="relative w-full max-w-md max-h-[85vh] overflow-y-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-3xl p-6 shadow-2xl space-y-5">
              {payState !== 'pending' && (
                <button
                  onClick={handleCloseSubscribeModal}
                  className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              )}

              {payState === 'success' ? (
                <div className="py-8 text-center space-y-4">
                  <div className="w-16 h-16 bg-emerald-50 border-2 border-emerald-300 text-emerald-500 rounded-full flex items-center justify-center mx-auto shadow-md animate-bounce">
                    <CheckCircle2 className="w-10 h-10" />
                  </div>
                  <h4 className="text-xl font-black text-slate-900 dark:text-white">
                    Subscribed to {selectedTipster.name}!
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                    Your {subscriptionCycle} pass is active — their VIP predictions are unlocked now.
                  </p>
                </div>
              ) : payState === 'pending' ? (
                <PaymentPendingView
                  amountLabel={`KSh ${subscriptionCycle === 'weekly' ? selectedTipster.weeklyPrice : selectedTipster.monthlyPrice}`}
                  onCancel={handleCloseSubscribeModal}
                />
              ) : (
                <>
                  <div className="text-center space-y-2">
                    <img
                      src={selectedTipster.avatarUrl}
                      alt={selectedTipster.name}
                      className="w-16 h-16 rounded-2xl object-cover border-2 border-[#0EA5E9] mx-auto"
                    />
                    <h3 className="text-xl font-black text-slate-900 dark:text-white">
                      Subscribe to {selectedTipster.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Choose your billing cycle to unlock all of this tipster's VIP predictions.
                    </p>
                  </div>

                  {/* Cycle Selector */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      disabled={selectedTipster.weeklyPrice == null || selectedTipster.weeklyPrice <= 0}
                      onClick={() => setSubscriptionCycle('weekly')}
                      className={`p-4 rounded-2xl border-2 text-center transition-all ${
                        subscriptionCycle === 'weekly'
                          ? 'border-[#0EA5E9] bg-sky-50 dark:bg-sky-950/40'
                            : 'border-slate-200 dark:border-slate-600 hover:border-sky-300'
                          } disabled:opacity-40 disabled:cursor-not-allowed`}
                    >
                      <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Weekly</p>
                      <p className="text-2xl font-black text-slate-900 dark:text-white font-mono">
                        {selectedTipster.weeklyPrice != null ? `KSh ${selectedTipster.weeklyPrice}` : 'Not set'}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-1">per week</p>
                    </button>
                    <button
                      disabled={selectedTipster.monthlyPrice == null || selectedTipster.monthlyPrice <= 0}
                      onClick={() => setSubscriptionCycle('monthly')}
                      className={`p-4 rounded-2xl border-2 text-center transition-all relative overflow-hidden ${
                        subscriptionCycle === 'monthly'
                          ? 'border-[#0EA5E9] bg-sky-50 dark:bg-sky-950/40'
                            : 'border-slate-200 dark:border-slate-600 hover:border-sky-300'
                          } disabled:opacity-40 disabled:cursor-not-allowed`}
                    >
                      <span className="absolute top-2 right-2 text-[9px] font-black text-white bg-emerald-500 px-1.5 py-0.5 rounded-full">
                        BEST VALUE
                      </span>
                      <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Monthly</p>
                      <p className="text-2xl font-black text-[#0EA5E9] font-mono">
                        {selectedTipster.monthlyPrice != null ? `KSh ${selectedTipster.monthlyPrice}` : 'Not set'}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-1">per month</p>
                    </button>
                  </div>

                  {/* Summary — was breaking out "Tipster earns 80% / Platform fee 20%",
                      internal revenue-split accounting that's meaningless (and a little odd)
                      to show a subscriber mid-checkout. Just the total they're actually
                      paying. */}
                  <div className="bg-slate-50 dark:bg-slate-700/40 rounded-xl p-3 text-xs border border-slate-200 dark:border-slate-600">
                    <div className="flex justify-between items-center text-slate-700 dark:text-slate-200">
                      <span className="font-semibold">Total</span>
                      <div className="text-right">
                        <span className="font-mono font-bold text-sm block">
                          {selectedPrice != null ? `KSh ${selectedPrice}` : 'Not set'}
                        </span>
                        <ConvertedPrice
                          kes={selectedPrice ?? 0}
                          className="text-[10px] text-slate-400 dark:text-slate-500"
                        />
                      </div>
                    </div>
                  </div>

                  <PaymentMethodTabs value={paymentMethod} onChange={setPaymentMethod} />

                  {paymentMethod === 'mpesa' ? (
                    <>
                      {/* M-Pesa phone number */}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-slate-400 uppercase flex items-center gap-1.5">
                          <Smartphone className="w-3 h-3" /> M-Pesa Phone Number
                        </label>
                        <input
                          type="tel"
                          value={phone}
                          onChange={e => setPhone(e.target.value)}
                          placeholder="0712345678"
                          className="w-full px-3.5 py-2.5 border border-slate-300 dark:border-slate-600 rounded-xl text-sm font-bold text-slate-800 dark:text-white dark:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30"
                        />
                      </div>

                      {payError && (
                        <p className="text-xs font-semibold text-rose-500">{payError}</p>
                      )}

                      <div className="space-y-2">
                        <button
                          onClick={() => handleSubscribe(selectedTipster)}
                          disabled={!phone.trim() || selectedPrice == null || selectedPrice <= 0}
                          className="w-full py-3.5 bg-[#0EA5E9] hover:bg-sky-600 text-white font-extrabold text-xs uppercase tracking-wider rounded-xl shadow-md transition-all flex items-center justify-center space-x-2 disabled:opacity-60"
                        >
                          <Lock className="w-4 h-4" />
                          <span>
                            {selectedPrice != null && selectedPrice > 0
                              ? `Pay — KSh ${selectedPrice}/${subscriptionCycle === 'weekly' ? 'wk' : 'mo'}`
                              : 'Price not set'}
                          </span>
                        </button>
                        <button
                          onClick={handleCloseSubscribeModal}
                          className="w-full py-2.5 text-xs font-semibold text-slate-400 hover:text-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2">
                      <PayPalCheckout
                        method={paymentMethod}
                        amountKes={selectedPrice ?? 0}
                        disabled={selectedPrice == null || selectedPrice <= 0}
                        getOrderParams={() => ({
                          kind: 'tipster_subscription',
                          tipsterId: selectedTipster.id,
                          billingCycle: subscriptionCycle,
                        })}
                        onSuccess={handlePayPalSubscribeSuccess}
                      />
                      <button
                        onClick={handleCloseSubscribeModal}
                        className="w-full py-2.5 text-xs font-semibold text-slate-400 hover:text-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <div className="flex flex-col items-center gap-1 text-center">
                      <ShieldCheck className="w-4 h-4 text-[#0EA5E9]" />
                      <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 leading-tight">Secure Checkout</span>
                    </div>
                    <div className="flex flex-col items-center gap-1 text-center">
                      <Zap className="w-4 h-4 text-[#0EA5E9]" />
                      <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 leading-tight">Instant Activation</span>
                    </div>
                    <div className="flex flex-col items-center gap-1 text-center">
                      <Lock className="w-4 h-4 text-[#0EA5E9]" />
                      <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 leading-tight">Cancel Anytime</span>
                    </div>
                  </div>

                  <TipsterReviewsSection
                    tipsterId={selectedTipster.id}
                    canReview={!!user && isSubscribedToTipster(user.id, selectedTipster.id)}
                  />
                </>
              )}
            </div>
          </div>
        )}

        {/* ── See Tips Modal ── */}
        {viewingTipsterTips && (() => {
          const tipsterTips = predictions
            .filter(p => p.tipsterId === viewingTipsterTips.id)
            .sort((a, b) => new Date(b.kickoff).getTime() - new Date(a.kickoff).getTime());
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
              <div className="relative w-full max-w-4xl max-h-[85vh] bg-white dark:bg-[#111c30] border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col">
                <div className="px-6 py-4 bg-slate-50 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-shrink-0">
                  <div className="flex items-center gap-3">
                    <img src={viewingTipsterTips.avatarUrl} alt={viewingTipsterTips.name} className="w-9 h-9 rounded-full object-cover" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{viewingTipsterTips.name}'s Tips</h3>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">{tipsterTips.length} tips available to review</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setViewingTipsterTips(null)}
                    className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-6 overflow-y-auto">
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                    Review settled picks and results before subscribing. Upcoming VIP picks remain exclusive to that tipster's subscribers.
                  </p>
                  {tipsterTips.length === 0 ? (
                    <p className="text-center text-xs text-slate-400 dark:text-slate-500 py-10">
                      No tips available to review yet. Settled picks appear here so you can check a tipster's history before subscribing.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {tipsterTips.map(prediction => (
                        <PredictionCard
                          key={prediction.id}
                          prediction={prediction}
                          onUnlockClick={() => {
                            setViewingTipsterTips(null);
                            setSelectedTipster(viewingTipsterTips);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      </div>
    </div>
  );
};
