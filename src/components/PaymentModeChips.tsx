import { paymentLogo } from '@/lib/payment-logos';

export interface PaymentModeOption {
  id: string;
  name: string;
}

// Every chip is the same fixed size; logos scale inside it with object-fit: contain.
const SIZE = { md: 'h-11 w-32', sm: 'h-9 w-28' } as const;

// Every chip is a white plate in both themes (some wordmarks are dark text).
// Selected: thick yellow ring plus a check badge.
const CHIP =
  'relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-zinc-300 bg-white transition-shadow hover:border-zinc-500 has-checked:border-yellow-400 has-checked:ring-[3px] has-checked:ring-yellow-300 has-focus-visible:ring-2 has-focus-visible:ring-zinc-500/60 dark:border-zinc-600';

const LOGO_CHIP = 'p-1.5';

const TEXT_CHIP = 'gap-2 px-3 font-medium text-zinc-800';

/**
 * Payment method picker: one tap-able chip per method, showing the provider's
 * logo when one is on file (the name stays for screen readers and hover).
 * A radio group, so it posts `name` = mode id like the <select> it replaces.
 * `noneLabel` adds a chip that posts an empty value. Pass `value` + `onChange`
 * to control the selection from the parent (otherwise it's uncontrolled).
 */
export function PaymentModeChips({
  name,
  modes,
  defaultValue,
  required,
  noneLabel,
  size = 'md',
  value,
  onChange,
}: {
  name: string;
  modes: PaymentModeOption[];
  defaultValue?: string | null;
  required?: boolean;
  noneLabel?: string;
  size?: 'sm' | 'md';
  value?: string | null;
  onChange?: (id: string) => void;
}) {
  const controlled = value !== undefined;
  const checkedProps = (id: string, isDefault: boolean) =>
    controlled
      ? { checked: (value ?? '') === id, onChange: () => onChange?.(id) }
      : { defaultChecked: isDefault };
  const box = SIZE[size];
  const text = size === 'sm' ? 'text-xs' : 'text-sm';
  return (
    <div className="flex flex-wrap gap-2">
      {noneLabel && (
        <label className={`${CHIP} ${TEXT_CHIP} ${box} ${text}`}>
          <input
            type="radio"
            name={name}
            value=""
            {...checkedProps('', !defaultValue)}
            className="peer sr-only"
          />
          <CheckBadge />
          <span className="text-zinc-500">{noneLabel}</span>
        </label>
      )}
      {modes.map((m) => {
        const logo = paymentLogo(m.name);
        return (
          <label
            key={m.id}
            title={m.name}
            className={`${CHIP} ${logo ? LOGO_CHIP : TEXT_CHIP} ${box} ${text}`}
          >
            <input
              type="radio"
              name={name}
              value={m.id}
              required={required}
              {...checkedProps(m.id, defaultValue === m.id)}
              className="peer sr-only"
            />
            <CheckBadge />
            {logo ? (
              <>
                {/* biome-ignore lint/performance/noImgElement: tiny static logo, no optimisation needed */}
                <img src={logo} alt="" className="h-full w-full object-contain" />
                <span className="sr-only">{m.name}</span>
              </>
            ) : (
              <>
                {/^cash$/i.test(m.name) && <CashIcon className={size === 'sm' ? 'h-4' : 'h-5'} />}
                <span className="truncate">{m.name}</span>
              </>
            )}
          </label>
        );
      })}
    </div>
  );
}

/** Shown on the selected chip only (the radio is the chip's `peer`). */
function CheckBadge() {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1.5 -right-1.5 hidden size-4 items-center justify-center rounded-full bg-yellow-300 text-black ring-2 ring-white peer-checked:flex dark:ring-zinc-950"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        className="size-2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M2.5 6.2 5 8.5l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** Plain banknote icon for Cash (not a brand). */
function CashIcon({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`${className} w-auto shrink-0 text-emerald-600`}
    >
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5v5M18 9.5v5" />
    </svg>
  );
}
