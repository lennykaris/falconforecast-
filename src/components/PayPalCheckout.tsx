import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, Loader2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchPayPalConfig,
  loadPayPalSdk,
  createPayPalCheckoutOrder,
  capturePayPalCheckoutOrder,
  cancelPayPalCheckoutOrder,
  estimateUsdFromKes,
  type PayPalOrderParams,
} from '../lib/paypal';

interface PayPalCheckoutProps {
  method: 'card' | 'paypal';
  amountKes: number;
  getOrderParams: () => PayPalOrderParams;
  validateBeforeOrder?: () => string | null;
  onSuccess: () => void | Promise<void>;
  disabled?: boolean;
}

export const PayPalCheckout: React.FC<PayPalCheckoutProps> = ({
  method,
  amountKes,
  getOrderParams,
  validateBeforeOrder,
  onSuccess,
  disabled = false,
}) => {
  const { isLoggedIn } = useAuth();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const getOrderParamsRef = useRef(getOrderParams);
  getOrderParamsRef.current = getOrderParams;

  const validateRef = useRef(validateBeforeOrder);
  validateRef.current = validateBeforeOrder;

  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  const lastOrderIdRef = useRef<string | null>(null);

  const [loadingSdk, setLoadingSdk] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');
  const [kesToUsdRate, setKesToUsdRate] = useState<number | null>(null);

  // Extract `amountKes > 0` out of the deps array so oxlint doesn't flag a
  // complex expression inside the dependency list (exhaustive-deps rule).
  const hasAmount = amountKes > 0;

  useEffect(() => {
    if (!isLoggedIn || disabled || !hasAmount) {
      setLoadingSdk(false);
      return;
    }

    let cancelled = false;
    let buttonsInstance: { close?: () => Promise<void> } | null = null;
    // Capture the ref value at effect-run time so the cleanup closure uses the
    // same DOM node — avoids the exhaustive-deps ref-in-cleanup warning.
    const container = containerRef.current;

    (async () => {
      setLoadingSdk(true);
      setError('');

      try {
        const config = await fetchPayPalConfig();
        if (cancelled) return;
        setKesToUsdRate(config.kesToUsdRate);

        const paypal = await loadPayPalSdk(config.clientId, config.currency);
        if (cancelled || !container) return;

        container.innerHTML = '';

        const preferredFunding = method === 'card' ? paypal.FUNDING.CARD : paypal.FUNDING.PAYPAL;

        const buildButtons = (fundingSource?: string) =>
          paypal.Buttons({
            ...(fundingSource ? { fundingSource } : {}),
            style: {
              layout: 'vertical',
              color: fundingSource === paypal.FUNDING.CARD ? 'black' : 'gold',
              shape: 'rect',
              label: 'pay',
              height: 44,
              ...(fundingSource ? {} : { tagline: false }),
            },
            createOrder: async () => {
              setError('');
              const validationError = validateRef.current?.();
              if (validationError) {
                setError(validationError);
                throw new Error(validationError);
              }

              const created = await createPayPalCheckoutOrder(getOrderParamsRef.current());
              lastOrderIdRef.current = created.orderId;
              return created.orderId;
            },
            onApprove: async (data) => {
              setCapturing(true);
              setError('');
              try {
                await capturePayPalCheckoutOrder(data.orderID);
                lastOrderIdRef.current = null;
                await onSuccessRef.current();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Payment could not be verified.');
              } finally {
                if (!cancelled) setCapturing(false);
              }
            },
            onCancel: () => {
              if (lastOrderIdRef.current) {
                void cancelPayPalCheckoutOrder(lastOrderIdRef.current, 'Payment cancelled by user');
                lastOrderIdRef.current = null;
              }
              setError('Checkout was cancelled. You have not been charged.');
            },
            onError: (err) => {
              if (lastOrderIdRef.current) {
                void cancelPayPalCheckoutOrder(lastOrderIdRef.current, 'Checkout interrupted');
                lastOrderIdRef.current = null;
              }
              const msg = err instanceof Error ? err.message : '';
              if (msg) {
                setError(msg);
              } else {
                setError('Could not complete checkout. Please check your details and try again.');
              }
            },
          });

        let instance = buildButtons(preferredFunding);
        if (!instance.isEligible()) {
          // If standalone Card or PayPal button isn't eligible in this browser/region,
          // fall back to PayPal's combined checkout button stack.
          instance = buildButtons(undefined);
        }

        buttonsInstance = instance;
        await instance.render(container);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load Card & PayPal checkout.');
        }
      } finally {
        if (!cancelled) setLoadingSdk(false);
      }
    })();

    return () => {
      cancelled = true;
      if (buttonsInstance?.close) {
        buttonsInstance.close().catch(() => {});
      }
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [method, isLoggedIn, disabled, hasAmount]);

  if (!isLoggedIn) {
    return (
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-center space-y-2.5">
        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Log in to your Falcon Forecast account to pay by Card or PayPal.
        </p>
        <Link
          to="/login"
          className="inline-block px-4 py-2 rounded-xl bg-[#0EA5E9] hover:bg-sky-600 text-white text-xs font-bold uppercase tracking-wider transition-colors"
        >
          Log In to Continue
        </Link>
      </div>
    );
  }

  if (disabled || amountKes <= 0) {
    return (
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-center">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Select a valid plan or pricing option to continue.
        </p>
      </div>
    );
  }

  const estimatedUsd = kesToUsdRate ? estimateUsdFromKes(amountKes, kesToUsdRate) : null;

  return (
    <div className="space-y-3">
      <div className="p-3.5 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-[#0EA5E9]" />
            {method === 'card' ? 'Debit or Credit Card' : 'PayPal Checkout'}
          </span>
          {estimatedUsd && (
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              ${estimatedUsd} USD
            </span>
          )}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {method === 'card'
            ? 'Visa, Mastercard, American Express & Discover accepted — no PayPal account required.'
            : 'Pay securely with your PayPal balance, linked bank account, or saved card.'}{' '}
          {estimatedUsd ? `Processed in USD (converted from KSh ${amountKes.toLocaleString()}).` : ''}
        </p>
      </div>

      <div className="relative rounded-2xl bg-white p-3 border border-slate-200 min-h-[68px]">
        {(loadingSdk || capturing) && (
          <div className="flex items-center justify-center gap-2 py-4 text-xs font-semibold text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-[#0EA5E9]" />
            <span>{capturing ? 'Confirming payment & activating access...' : 'Loading secure checkout...'}</span>
          </div>
        )}
        <div ref={containerRef} className={capturing ? 'pointer-events-none opacity-40' : ''} />
      </div>

      {error && (
        <p role="alert" className="text-xs font-semibold text-rose-500">
          {error}
        </p>
      )}

      <div className="flex items-center justify-center gap-1.5 text-[10px] text-slate-400 dark:text-slate-500">
        <ShieldCheck className="w-3.5 h-3.5 text-[#0EA5E9]" />
        <span>256-bit TLS encrypted payment processing via PayPal</span>
      </div>
    </div>
  );
};
