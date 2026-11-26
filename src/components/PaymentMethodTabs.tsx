import React, { useRef } from 'react';
import { CreditCard, Smartphone, Wallet } from 'lucide-react';

export type PaymentMethod = 'card' | 'paypal' | 'mpesa';

interface PaymentMethodTabsProps {
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
  disabled?: boolean;
}

const METHODS: Array<{ id: PaymentMethod; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'card', label: 'Card', icon: CreditCard },
  { id: 'paypal', label: 'PayPal', icon: Wallet },
  { id: 'mpesa', label: 'M-Pesa', icon: Smartphone },
];

export const PaymentMethodTabs: React.FC<PaymentMethodTabsProps> = ({ value, onChange, disabled }) => {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (disabled) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % METHODS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + METHODS.length) % METHODS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = METHODS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      onChange(METHODS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div className="space-y-1.5">
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
        Payment Method
      </span>
      <div
        role="tablist"
        aria-label="Payment method"
        className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700"
      >
        {METHODS.map((m, idx) => {
          const Icon = m.icon;
          const selected = value === m.id;
          return (
            <button
              key={m.id}
              ref={el => { tabRefs.current[idx] = el; }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(m.id)}
              onKeyDown={e => handleKeyDown(e, idx)}
              className={`relative flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-bold transition-all disabled:opacity-50 ${
                selected
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm border-b-2 border-[#0EA5E9]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border-b-2 border-transparent'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${selected ? 'text-[#0EA5E9]' : ''}`} />
              <span className="truncate">{m.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
