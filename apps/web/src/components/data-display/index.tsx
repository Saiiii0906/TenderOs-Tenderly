import { useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { AiEvidence, StoredFile } from '../../types/domain';
import {
  formatCountdown,
  formatFileSize,
  formatUtcTimestamp,
} from '../../utilities/formatters';
import { Button, StatusBadge, type BadgeTone } from '../ui';
import { EmptyState, Skeleton } from '../feedback';

export interface DataColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  align?: 'left' | 'right';
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search or filter criteria.',
  emptyAction,
  sortBy,
  sortOrder,
  onSort,
  caption,
}: {
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  onSort?: (key: string) => void;
  caption?: string;
}) {
  if (loading) {
    return (
      <div className="card card-padded stack-sm" aria-busy="true" aria-label="Loading table">
        <Skeleton height={34} />
        <Skeleton height={44} />
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    );
  }

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }

  return (
    <div className="t-table-wrap" tabIndex={0} role="region" aria-label={caption ?? 'Data table'}>
      <table className="t-table">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((col) => {
              const active = sortBy === col.key;
              return (
                <th
                  key={col.key}
                  scope="col"
                  style={{ textAlign: col.align ?? 'left' }}
                  aria-sort={
                    col.sortable && active
                      ? sortOrder === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : undefined
                  }
                >
                  {col.sortable && onSort ? (
                    <button type="button" className="t-sort-btn" onClick={() => onSort(col.key)}>
                      <span>{col.header}</span>
                      {active ? (
                        sortOrder === 'asc' ? (
                          <ArrowUp size={13} aria-hidden="true" />
                        ) : (
                          <ArrowDown size={13} aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown size={13} aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((col) => (
                <td key={col.key} style={{ textAlign: col.align ?? 'left' }}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div
      className="card"
      style={{
        padding: '12px 16px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        gap: 12,
      }}
    >
      {children}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  limit,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (total === 0) return null;
  const start = (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);
  const pages = Array.from({ length: Math.max(1, totalPages) }, (_, i) => i + 1);

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingTop: 12,
      }}
    >
      <span
        className="tabular-nums"
        style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}
      >
        Showing {start}–{end} of {total}
      </span>
      <nav aria-label="Pagination" style={{ display: 'flex', gap: 6 }}>
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </Button>
        {pages.map((p) => (
          <Button
            key={p}
            variant={p === page ? 'primary' : 'secondary'}
            size="sm"
            aria-current={p === page ? 'page' : undefined}
            onClick={() => onPageChange(p)}
          >
            {p}
          </Button>
        ))}
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </nav>
    </div>
  );
}

function fileTone(status: StoredFile['status']): BadgeTone {
  switch (status) {
    case 'AVAILABLE':
      return 'success';
    case 'SCANNING':
    case 'UPLOADED':
    case 'PENDING_UPLOAD':
      return 'info';
    case 'QUARANTINED':
    case 'REJECTED':
      return 'error';
  }
}

export function DocumentList({
  files,
  onDownload,
  onRetry,
  onRemove,
}: {
  files: StoredFile[];
  onDownload?: (file: StoredFile) => void;
  onRetry?: (file: StoredFile) => void;
  onRemove?: (file: StoredFile) => void;
}) {
  const [renderNowMs] = useState(() => Date.now());
  if (files.length === 0) {
    return (
      <div style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
        No documents attached yet.
      </div>
    );
  }

  return (
    <div className="stack-sm">
      {files.map((file) => {
        const soonExpiry =
          file.expiresAt &&
          new Date(file.expiresAt).getTime() - renderNowMs < 30 * 24 * 3600 * 1000;
        return (
          <div
            key={file.id}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-surface)',
            }}
          >
            <div style={{ minWidth: 200 }}>
              <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{file.originalFilename}</div>
              <div
                style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)', marginTop: 2 }}
              >
                {formatFileSize(file.byteSize)}
              </div>
              {file.rejectionReason ? (
                <div style={{ fontSize: '0.75rem', color: 'var(--color-error)', marginTop: 2 }}>
                  {file.rejectionReason}
                </div>
              ) : null}
              {soonExpiry ? (
                <div style={{ fontSize: '0.75rem', color: 'var(--color-warning)', marginTop: 2 }}>
                  Certificate expires {formatUtcTimestamp(file.expiresAt)}
                </div>
              ) : null}
            </div>
            <div className="row-wrap">
              <StatusBadge label={file.status} tone={fileTone(file.status)} />
              {file.status === 'AVAILABLE' && onDownload ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Download size={14} aria-hidden="true" />}
                  onClick={() => onDownload(file)}
                >
                  Download
                </Button>
              ) : null}
              {(file.status === 'REJECTED' || file.status === 'QUARANTINED') && onRetry ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw size={14} aria-hidden="true" />}
                  onClick={() => onRetry(file)}
                >
                  Retry
                </Button>
              ) : null}
              {onRemove ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={14} aria-hidden="true" />}
                  onClick={() => onRemove(file)}
                >
                  Remove
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface TimelineEntry {
  id: string;
  timestampUtc: string;
  title: string;
  actor?: string;
  badge?: string;
  description?: string;
}

export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  return (
    <ol
      style={{
        listStyle: 'none',
        padding: 0,
        margin: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {entries.map((item) => (
        <li
          key={item.id}
          style={{
            paddingLeft: 14,
            borderLeft: '2px solid var(--color-accent)',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 600, fontSize: '0.875rem' }}>{item.title}</span>
            {item.badge ? <StatusBadge label={item.badge} tone="info" /> : null}
          </div>
          <div
            style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}
          >
            {item.actor ? `${item.actor} • ` : ''}
            {formatUtcTimestamp(item.timestampUtc)}
          </div>
          {item.description ? (
            <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
              {item.description}
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function AiEvidencePanel({
  title,
  evidences,
  onInspectEvidence,
  footer,
}: {
  title: string;
  evidences: AiEvidence[];
  onInspectEvidence?: (ev: AiEvidence) => void;
  footer?: ReactNode;
}) {
  return (
    <div className="card card-padded stack-md" style={{ borderColor: 'var(--color-border)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>{title}</h3>
        <StatusBadge label="Human Review Required" tone="ai" />
      </div>
      <div className="stack-sm">
        {evidences
          .filter(
            (ev, idx, arr) =>
              arr.findIndex(
                (other) =>
                  other.fileName === ev.fileName &&
                  other.pageNumber === ev.pageNumber &&
                  other.excerptText === ev.excerptText,
              ) === idx,
          )
          .map((ev) => {
            const showSection =
              Boolean(ev.sectionHeading) &&
              ev.sectionHeading.trim().toLowerCase() !== `page ${ev.pageNumber}`;
            return (
              <div
                key={ev.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span className="mono" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    {ev.fileName} • v{ev.documentVersion} • Page {ev.pageNumber}
                    {showSection ? ` (${ev.sectionHeading})` : ''}
                  </span>
                  <StatusBadge
                    label={ev.evidenceStatus}
                    tone={
                      ev.evidenceStatus === 'FOUND'
                        ? 'success'
                        : ev.evidenceStatus === 'MISSING_EVIDENCE' ||
                            ev.evidenceStatus === 'CONFLICT'
                          ? 'warning'
                          : 'info'
                    }
                  />
                </div>
                <p
                  style={{
                    fontSize: '0.8125rem',
                    color: 'var(--color-text-secondary)',
                    marginTop: 6,
                  }}
                >
                  “{ev.excerptText}”
                </p>
                {onInspectEvidence ? (
                  <div style={{ marginTop: 8 }}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<ExternalLink size={13} aria-hidden="true" />}
                      onClick={() => onInspectEvidence(ev)}
                    >
                      Open Source Citation
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
      </div>
      {footer}
    </div>
  );
}

export function WorkflowStepper({
  steps,
  currentIndex,
  onSelectStep,
}: {
  steps: string[];
  currentIndex: number;
  onSelectStep?: (idx: number) => void;
}) {
  return (
    <nav aria-label="Workflow steps" style={{ overflowX: 'auto' }}>
      <ol
        style={{
          listStyle: 'none',
          padding: 0,
          margin: 0,
          display: 'flex',
          gap: 8,
          minWidth: 'max-content',
        }}
      >
        {steps.map((label, idx) => {
          const isDone = idx < currentIndex;
          const isActive = idx === currentIndex;
          return (
            <li key={label}>
              <button
                type="button"
                disabled={!onSelectStep}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => onSelectStep?.(idx)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: `1px solid ${
                    isActive
                      ? 'var(--color-accent)'
                      : isDone
                        ? 'var(--color-success-border)'
                        : 'var(--color-border)'
                  }`,
                  background: isActive
                    ? 'var(--color-primary-subtle)'
                    : isDone
                      ? 'var(--color-success-bg)'
                      : 'var(--color-surface)',
                  color: isActive
                    ? 'var(--color-primary)'
                    : isDone
                      ? 'var(--color-success)'
                      : 'var(--color-text-primary)',
                  fontSize: '0.8125rem',
                  fontWeight: isActive || isDone ? 600 : 500,
                  cursor: onSelectStep ? 'pointer' : 'default',
                }}
              >
                <span className="mono">{idx + 1}.</span>
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function DeadlineIndicator({
  deadlineUtc,
  referenceNowMs,
}: {
  deadlineUtc: string;
  referenceNowMs?: number;
}) {
  const { label, isUrgent, isClosed } = formatCountdown(deadlineUtc, referenceNowMs);
  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <span className="mono" style={{ fontSize: '0.75rem' }}>
        {formatUtcTimestamp(deadlineUtc)}
      </span>
      <span
        className="tabular-nums"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          fontSize: '0.75rem',
          fontWeight: 600,
          color: isClosed
            ? 'var(--color-error)'
            : isUrgent
              ? 'var(--color-warning)'
              : 'var(--color-success)',
        }}
      >
        <Clock size={12} aria-hidden="true" />
        <span>{label}</span>
      </span>
    </div>
  );
}
