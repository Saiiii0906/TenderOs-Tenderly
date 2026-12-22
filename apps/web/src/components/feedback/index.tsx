import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, CheckCircle2, FileUp, Info, ShieldAlert, X } from 'lucide-react';
import { Button, IconButton } from '../ui';
import { MOTION_DISTANCES, MOTION_DURATIONS, MOTION_EASING } from '../motion/motionTokens';

export function InlineAlert({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const palette = {
    info: {
      bg: 'var(--color-info-bg)',
      border: 'var(--color-info-border)',
      fg: 'var(--color-info)',
      icon: <Info size={18} aria-hidden="true" />,
    },
    success: {
      bg: 'var(--color-success-bg)',
      border: 'var(--color-success-border)',
      fg: 'var(--color-success)',
      icon: <CheckCircle2 size={18} aria-hidden="true" />,
    },
    warning: {
      bg: 'var(--color-warning-bg)',
      border: 'var(--color-warning-border)',
      fg: 'var(--color-warning)',
      icon: <AlertTriangle size={18} aria-hidden="true" />,
    },
    error: {
      bg: 'var(--color-error-bg)',
      border: 'var(--color-error-border)',
      fg: 'var(--color-error)',
      icon: <ShieldAlert size={18} aria-hidden="true" />,
    },
  }[tone];

  return (
    <div
      className="t-alert"
      role={tone === 'error' ? 'alert' : 'status'}
      style={{ backgroundColor: palette.bg, borderColor: palette.border, color: palette.fg }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <span style={{ marginTop: 2, flexShrink: 0 }}>{palette.icon}</span>
        <div>
          <div style={{ fontWeight: 600 }}>{title}</div>
          {children ? (
            <div
              style={{ marginTop: 3, color: 'var(--color-text-primary)', fontSize: '0.8125rem' }}
            >
              {children}
            </div>
          ) : null}
        </div>
      </div>
      {action ? <div style={{ flexShrink: 0 }}>{action}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div
      className="card"
      style={{
        padding: '36px 24px',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
      }}
    >
      {icon ? <div style={{ color: 'var(--color-text-muted)' }}>{icon}</div> : null}
      <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>{title}</h3>
      <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', maxWidth: 440 }}>
        {description}
      </p>
      {action ? <div style={{ marginTop: 6 }}>{action}</div> : null}
    </div>
  );
}

export function Skeleton({
  width = '100%',
  height = 18,
  className = '',
}: {
  width?: string | number;
  height?: string | number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={className}
      style={{
        width,
        height,
        borderRadius: 'var(--radius-sm)',
        backgroundColor: '#E2E8F0',
      }}
    />
  );
}

export function ProgressIndicator({
  label,
  percent,
  helper,
}: {
  label: string;
  percent: number;
  helper?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="stack-sm">
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8125rem' }}>
        <span style={{ fontWeight: 600 }}>{label}</span>
        <span className="tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
          {clamped}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-label={label}
        style={{
          height: 8,
          borderRadius: '9999px',
          background: 'var(--color-surface-subtle)',
          border: '1px solid var(--color-border)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${clamped}%`,
            height: '100%',
            background: 'var(--color-primary)',
            transition: 'width var(--duration-base) var(--ease-standard)',
          }}
        />
      </div>
      {helper ? <span className="t-field__hint">{helper}</span> : null}
    </div>
  );
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const prefersReduced = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    dialogRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="t-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.01 : MOTION_DURATIONS.micro }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="t-dialog"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
            transition={{
              duration: prefersReduced ? 0.01 : MOTION_DURATIONS.component,
              ease: MOTION_EASING.standard,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                paddingBottom: 12,
                borderBottom: '1px solid var(--color-border)',
                marginBottom: 16,
              }}
            >
              <h2 style={{ fontSize: '1.125rem', fontWeight: 600 }}>{title}</h2>
              <IconButton
                label="Close dialog"
                icon={<X size={18} aria-hidden="true" />}
                onClick={onClose}
              />
            </div>
            <div className="stack-md">{children}</div>
            {footer ? (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: 10,
                  marginTop: 20,
                  paddingTop: 14,
                  borderTop: '1px solid var(--color-border)',
                }}
              >
                {footer}
              </div>
            ) : null}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>{description}</p>
      {children}
    </Dialog>
  );
}

export function Drawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="t-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.01 : MOTION_DURATIONS.micro }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="t-drawer"
            initial={prefersReduced ? { opacity: 0 } : { x: MOTION_DISTANCES.drawerX, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { x: MOTION_DISTANCES.drawerX, opacity: 0 }}
            transition={{
              duration: prefersReduced ? 0.01 : MOTION_DURATIONS.component,
              ease: MOTION_EASING.standard,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: 12,
                marginBottom: 16,
                borderBottom: '1px solid var(--color-border)',
              }}
            >
              <h2 style={{ fontSize: '1.125rem', fontWeight: 600 }}>{title}</h2>
              <IconButton
                label="Close drawer"
                icon={<X size={18} aria-hidden="true" />}
                onClick={onClose}
              />
            </div>
            {children}
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export interface ToastItem {
  id: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  message: string;
}

export function ToastRegion({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <div
      aria-live="polite"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        maxWidth: 380,
      }}
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0.01 : MOTION_DURATIONS.micro }}
            className="card"
            style={{
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              boxShadow: 'var(--shadow-lg)',
              borderLeft: `4px solid ${
                t.tone === 'error'
                  ? 'var(--color-error)'
                  : t.tone === 'warning'
                    ? 'var(--color-warning)'
                    : 'var(--color-primary)'
              }`,
            }}
          >
            <span style={{ fontSize: '0.875rem', fontWeight: 500 }}>{t.message}</span>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => onDismiss(t.id)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--color-text-muted)',
                cursor: 'pointer',
              }}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function FileUploader({
  label,
  hint = 'Allowed: PDF, DOCX, XLSX, CSV • Max 25 MB (Private S3 Quarantine Scan)',
  onSelectFile,
  disabled = false,
  error,
}: {
  label: string;
  hint?: string;
  onSelectFile: (file: File) => void;
  disabled?: boolean;
  error?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="stack-sm">
      <div
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (disabled) return;
          const file = e.dataTransfer.files[0];
          if (file) onSelectFile(file);
        }}
        style={{
          border: `1.5px dashed ${error ? 'var(--color-error)' : 'var(--color-border-strong)'}`,
          borderRadius: 'var(--radius-md)',
          background: 'var(--color-surface-subtle)',
          color: 'var(--color-text-primary)',
          padding: '22px 16px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 8,
          transition: 'border-color 0.2s ease, background-color 0.2s ease',
        }}
      >
        <FileUp size={22} color="var(--color-primary)" aria-hidden="true" />
        <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--color-text-primary)' }}>
          {label}
        </div>
        <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>{hint}</div>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.xlsx,.csv"
          className="sr-only"
          aria-label={label}
          disabled={disabled}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectFile(file);
            e.target.value = '';
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          Browse Local File
        </Button>
      </div>
      {error ? (
        <span className="t-field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
