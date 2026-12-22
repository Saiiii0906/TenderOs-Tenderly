import { forwardRef, useId } from 'react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Search,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
  Loader2,
} from 'lucide-react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'destructive' | 'ghost';
  size?: 'md' | 'sm';
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    disabled,
    children,
    className = '',
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`t-btn t-btn--${variant} ${size === 'sm' ? 't-btn--sm' : ''} ${className}`.trim()}
      {...rest}
    >
      {loading ? <Loader2 size={16} className="t-spin" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon: ReactNode;
}

export function IconButton({
  label,
  icon,
  className = '',
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`t-icon-btn ${className}`.trim()}
      {...rest}
    >
      {icon}
    </button>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { label, error, hint, required, id, className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const describedBy = error ? errId : hint ? hintId : undefined;

  return (
    <div className="t-field">
      <label className="t-field__label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="t-field__req" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <input
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={describedBy}
        className={`t-input ${error ? 't-input--error' : ''} ${className}`.trim()}
        {...rest}
      />
      {error ? (
        <span id={errId} className="t-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={hintId} className="t-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, required, id, className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  return (
    <div className="t-field">
      <label className="t-field__label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="t-field__req" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <textarea
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? errId : hint ? hintId : undefined}
        className={`t-textarea ${error ? 't-input--error' : ''} ${className}`.trim()}
        {...rest}
      />
      {error ? (
        <span id={errId} className="t-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={hintId} className="t-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
});

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  error?: string;
  hint?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, error, hint, required, id, className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  return (
    <div className="t-field">
      <label className="t-field__label" htmlFor={inputId}>
        {label}
        {required ? (
          <span className="t-field__req" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <select
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? errId : hint ? hintId : undefined}
        className={`t-select ${error ? 't-input--error' : ''} ${className}`.trim()}
        {...rest}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error ? (
        <span id={errId} className="t-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={hintId} className="t-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
});

export function SearchField({
  label = 'Search',
  value,
  onChange,
  placeholder = 'Search...',
}: {
  label?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="t-field" style={{ flex: '1 1 240px' }}>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <Search
          size={16}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 12,
            color: 'var(--color-text-muted)',
            pointerEvents: 'none',
          }}
        />
        <input
          id={id}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="t-input"
          style={{ paddingLeft: 36, paddingRight: value ? 40 : 12 }}
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onChange('')}
            style={{
              position: 'absolute',
              right: 6,
              minWidth: 28,
              minHeight: 28,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              background: 'transparent',
              color: 'var(--color-text-secondary)',
              cursor: 'pointer',
              padding: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
  error,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="t-field">
      <label
        htmlFor={id}
        style={{
          display: 'inline-flex',
          alignItems: 'flex-start',
          gap: 10,
          minHeight: 36,
          cursor: disabled ? 'not-allowed' : 'pointer',
          fontSize: '0.875rem',
        }}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          style={{ width: 18, height: 18, marginTop: 2, accentColor: '#0F766E' }}
        />
        <span>{label}</span>
      </label>
      {error ? (
        <span className="t-field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export interface RadioGroupOption {
  value: string;
  label: string;
  description?: string;
}

export function RadioGroup({
  legend,
  name,
  value,
  options,
  onChange,
  disabled,
}: {
  legend: string;
  name: string;
  value: string;
  options: RadioGroupOption[];
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset style={{ border: 'none', padding: 0, margin: 0 }} disabled={disabled}>
      <legend className="t-field__label" style={{ marginBottom: 8 }}>
        {legend}
      </legend>
      <div className="stack-sm">
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <label
              key={opt.value}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                border: `1px solid ${selected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                background: selected ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              <input
                type="radio"
                name={name}
                value={opt.value}
                checked={selected}
                onChange={() => onChange(opt.value)}
                style={{ marginTop: 3, accentColor: '#0F766E' }}
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{opt.label}</div>
                {opt.description ? (
                  <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                    {opt.description}
                  </div>
                ) : null}
              </div>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function DateTimeField({
  label,
  value,
  onChange,
  error,
  hint = 'Server authoritative UTC timestamp',
  required,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (isoUtc: string) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const localVal = value ? value.slice(0, 16) : '';
  return (
    <TextInput
      type="datetime-local"
      label={`${label} (UTC)`}
      value={localVal}
      required={required}
      disabled={disabled}
      error={error}
      hint={hint}
      onChange={(e) => {
        const raw = e.target.value;
        onChange(raw ? `${raw}:00.000Z` : '');
      }}
    />
  );
}

export type BadgeTone =
  | 'draft'
  | 'published'
  | 'closed'
  | 'evaluation'
  | 'awarded'
  | 'cancelled'
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'locked'
  | 'ai';

const BADGE_STYLES: Record<BadgeTone, { bg: string; fg: string; border: string; icon: ReactNode }> =
  {
    draft: {
      bg: 'var(--color-status-draft-bg)',
      fg: 'var(--color-status-draft-fg)',
      border: '#CBD5E1',
      icon: <FileText size={13} aria-hidden="true" />,
    },
    published: {
      bg: 'var(--color-status-published-bg)',
      fg: 'var(--color-status-published-fg)',
      border: '#A7F3D0',
      icon: <CheckCircle2 size={13} aria-hidden="true" />,
    },
    closed: {
      bg: 'var(--color-status-closed-bg)',
      fg: 'var(--color-status-closed-fg)',
      border: '#FDE68A',
      icon: <Clock size={13} aria-hidden="true" />,
    },
    evaluation: {
      bg: 'var(--color-status-eval-bg)',
      fg: 'var(--color-status-eval-fg)',
      border: '#BAE6FD',
      icon: <Sparkles size={13} aria-hidden="true" />,
    },
    awarded: {
      bg: 'var(--color-status-awarded-bg)',
      fg: 'var(--color-status-awarded-fg)',
      border: '#99F6E4',
      icon: <CheckCircle2 size={13} aria-hidden="true" />,
    },
    cancelled: {
      bg: 'var(--color-status-cancelled-bg)',
      fg: 'var(--color-status-cancelled-fg)',
      border: '#FECACA',
      icon: <XCircle size={13} aria-hidden="true" />,
    },
    success: {
      bg: 'var(--color-success-bg)',
      fg: 'var(--color-success)',
      border: 'var(--color-success-border)',
      icon: <CheckCircle2 size={13} aria-hidden="true" />,
    },
    warning: {
      bg: 'var(--color-warning-bg)',
      fg: 'var(--color-warning)',
      border: 'var(--color-warning-border)',
      icon: <AlertTriangle size={13} aria-hidden="true" />,
    },
    error: {
      bg: 'var(--color-error-bg)',
      fg: 'var(--color-error)',
      border: 'var(--color-error-border)',
      icon: <ShieldAlert size={13} aria-hidden="true" />,
    },
    info: {
      bg: 'var(--color-info-bg)',
      fg: 'var(--color-info)',
      border: 'var(--color-info-border)',
      icon: <FileText size={13} aria-hidden="true" />,
    },
    locked: {
      bg: 'var(--color-surface-subtle)',
      fg: 'var(--color-text-primary)',
      border: 'var(--color-border-strong)',
      icon: <Lock size={13} aria-hidden="true" />,
    },
    ai: {
      bg: 'var(--color-primary-subtle)',
      fg: 'var(--color-primary)',
      border: 'var(--color-success-border)',
      icon: <Sparkles size={13} aria-hidden="true" />,
    },
  };

export function StatusBadge({ label, tone = 'info' }: { label: string; tone?: BadgeTone }) {
  const s = BADGE_STYLES[tone];
  return (
    <span className="t-badge" style={{ backgroundColor: s.bg, color: s.fg, borderColor: s.border }}>
      {s.icon}
      <span>{label}</span>
    </span>
  );
}

export function tenderStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'DRAFT':
      return 'draft';
    case 'PUBLISHED':
      return 'published';
    case 'SUBMISSION_CLOSED':
      return 'closed';
    case 'EVALUATION':
      return 'evaluation';
    case 'AWARDED':
      return 'awarded';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'info';
  }
}
