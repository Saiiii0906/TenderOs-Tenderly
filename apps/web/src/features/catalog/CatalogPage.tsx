import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../services/apiClient';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import {
  Button,
  SearchField,
  Select,
  StatusBadge,
  TextInput,
  tenderStatusTone,
} from '../../components/ui';
import {
  DataTable,
  DeadlineIndicator,
  FilterBar,
  Pagination,
  type DataColumn,
} from '../../components/data-display';
import { EmptyState, InlineAlert } from '../../components/feedback';
import type { Tender } from '../../types/domain';

export function CatalogPage() {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('ALL');
  const [buyerOrgId, setBuyerOrgId] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [closingBefore, setClosingBefore] = useState('');
  const [sortBy, setSortBy] = useState<'submissionDeadline' | 'publishedAt' | 'referenceCode'>(
    'submissionDeadline',
  );
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const { data: buyerOrgs = [] } = useQuery({
    queryKey: ['public-buyer-directory'],
    queryFn: () =>
      apiClient.listPublicBuyers
        ? apiClient.listPublicBuyers()
        : Promise.resolve([
            { id: 'org-buyer-northstar', name: 'Northstar Public Transit' },
            { id: 'org-buyer-metro', name: 'Metro Water & Power' },
          ]),
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [
      'public-catalog',
      q,
      category,
      buyerOrgId,
      status,
      closingBefore,
      sortBy,
      sortOrder,
      page,
    ],
    queryFn: () =>
      apiClient.listTenders({
        scope: 'public',
        q,
        category,
        buyerOrgId,
        status,
        closingBefore: closingBefore ? `${closingBefore}T23:59:59.000Z` : undefined,
        sortBy,
        sortOrder,
        page,
        limit: 6,
      }),
  });

  const resetFilters = () => {
    setQ('');
    setCategory('ALL');
    setBuyerOrgId('ALL');
    setStatus('ALL');
    setClosingBefore('');
    setPage(1);
  };

  const columns: DataColumn<Tender>[] = [
    {
      key: 'referenceCode',
      header: 'Reference',
      sortable: true,
      render: (t) => (
        <Link to={`/tenders/${t.id}`} className="mono" style={{ fontWeight: 600 }}>
          {t.referenceCode}
        </Link>
      ),
    },
    {
      key: 'title',
      header: 'Title',
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600 }}>{t.title}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
            {t.envelopeMode === 'TWO_ENVELOPE' ? 'Two-Envelope' : 'Single Envelope'} •{' '}
            {t.awardMethod} • v{t.currentVersion}
          </div>
        </div>
      ),
    },
    {
      key: 'buyerOrgName',
      header: 'Issuing Organization',
      render: (t) => t.buyerOrgName,
    },
    {
      key: 'category',
      header: 'Category',
      render: (t) => t.category,
    },
    {
      key: 'publishedAt',
      header: 'Published',
      sortable: true,
      render: (t) => <span className="mono">{formatUtcTimestamp(t.publishedAt)}</span>,
    },
    {
      key: 'submissionDeadline',
      header: 'Deadline (UTC)',
      sortable: true,
      render: (t) => <DeadlineIndicator deadlineUtc={t.submissionDeadlineUtc} />,
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />,
    },
    {
      key: 'action',
      header: 'Details',
      render: (t) => (
        <Link to={`/tenders/${t.id}`} style={{ fontWeight: 600 }}>
          View Details
        </Link>
      ),
    },
  ];

  const rows = data?.data ?? [];

  return (
    <PageTransition>
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: '24px 20px' }} className="stack-md">
        <div className="page-header" style={{ marginBottom: 4 }}>
          <div>
            <h1 className="page-title">Public Tender Catalog</h1>
            <p className="page-subtitle">
              Discover published opportunities, review eligibility criteria, and download public RFP
              documents.
            </p>
          </div>
          <span
            className="mono"
            style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}
          >
            {data?.meta.total ?? 0} tenders matching criteria
          </span>
        </div>

        <FilterBar>
          <SearchField
            label="Search tenders"
            value={q}
            onChange={(next) => {
              setQ(next);
              setPage(1);
            }}
            placeholder="Search reference ID, title, or organization..."
          />
          <div style={{ minWidth: 170 }}>
            <Select
              label="Category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Categories' },
                { value: 'Clean Energy & Fleet', label: 'Clean Energy & Fleet' },
                { value: 'IT & Cybersecurity', label: 'IT & Cybersecurity' },
                { value: 'Civil Engineering', label: 'Civil Engineering' },
              ]}
            />
          </div>
          <div style={{ minWidth: 190 }}>
            <Select
              label="Issuing Organization"
              value={buyerOrgId}
              onChange={(e) => {
                setBuyerOrgId(e.target.value);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Organizations' },
                ...(buyerOrgs.length > 0
                  ? buyerOrgs.map((org) => ({ value: org.id, label: org.name }))
                  : [
                      { value: 'org-buyer-northstar', label: 'Northstar Public Transit' },
                      { value: 'org-buyer-metro', label: 'Metro Water & Power' },
                    ]),
              ]}
            />
          </div>
          <div style={{ minWidth: 160 }}>
            <Select
              label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Public Statuses' },
                { value: 'PUBLISHED', label: 'Published' },
                { value: 'SUBMISSION_CLOSED', label: 'Submission Closed' },
                { value: 'EVALUATION', label: 'Evaluation' },
                { value: 'AWARDED', label: 'Awarded' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
          </div>
          <div style={{ minWidth: 160 }}>
            <TextInput
              type="date"
              label="Closing Before"
              value={closingBefore}
              onChange={(e) => {
                setClosingBefore(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Button variant="secondary" size="sm" onClick={resetFilters}>
            Clear Filters
          </Button>
        </FilterBar>

        {isError ? (
          <InlineAlert
            tone="error"
            title="Unable to load tender catalog"
            action={
              <Button size="sm" variant="secondary" onClick={() => void refetch()}>
                Retry
              </Button>
            }
          >
            {error instanceof Error ? error.message : 'Unexpected error'}
          </InlineAlert>
        ) : null}

        {/* Desktop & Tablet Table */}
        <div className="t-sidebar-desktop">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(t) => t.id}
            loading={isLoading}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSort={(key) => {
              const nextKey = key as 'submissionDeadline' | 'publishedAt' | 'referenceCode';
              if (sortBy === nextKey) {
                setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
              } else {
                setSortBy(nextKey);
                setSortOrder('asc');
              }
            }}
            emptyTitle="No tenders match your filters"
            emptyDescription="Clear or broaden your search keywords, status, or deadline filters."
            emptyAction={
              <Button variant="secondary" onClick={resetFilters}>
                Clear All Filters
              </Button>
            }
            caption="Public Tender Catalog"
          />
        </div>

        {/* Mobile Stacked Cards (390px) */}
        <div
          className="mobile-menu-trigger"
          style={{ flexDirection: 'column', width: '100%', gap: 12 }}
        >
          {rows.length === 0 && !isLoading ? (
            <EmptyState
              title="No tenders match your filters"
              description="Reset filters to view open opportunities."
              action={
                <Button variant="secondary" onClick={resetFilters}>
                  Clear Filters
                </Button>
              }
            />
          ) : (
            rows.map((t) => (
              <div key={t.id} className="card card-padded stack-sm" style={{ width: '100%' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                    {t.referenceCode}
                  </span>
                  <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />
                </div>
                <div style={{ fontWeight: 600 }}>{t.title}</div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                  {t.buyerOrgName} • {t.category}
                </div>
                <DeadlineIndicator deadlineUtc={t.submissionDeadlineUtc} />
                <Link
                  to={`/tenders/${t.id}`}
                  className="t-btn t-btn--primary"
                  style={{ width: '100%', marginTop: 6 }}
                >
                  View Tender
                </Link>
              </div>
            ))
          )}
        </div>

        {data ? (
          <Pagination
            page={data.meta.page}
            totalPages={data.meta.totalPages}
            total={data.meta.total}
            limit={data.meta.limit}
            onPageChange={setPage}
          />
        ) : null}
      </div>
    </PageTransition>
  );
}
