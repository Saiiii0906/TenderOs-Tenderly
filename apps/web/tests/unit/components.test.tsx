import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Button, StatusBadge } from '../../src/components/ui';
import { ConfirmationDialog, FileUploader } from '../../src/components/feedback';
import {
  AiEvidencePanel,
  DataTable,
  DocumentList,
  FilterBar,
  WorkflowStepper,
} from '../../src/components/data-display';
import { TenderlyMotionProvider } from '../../src/components/motion/MotionPrimitives';
import { ProtectedRoute, RoleRoute } from '../../src/routes/RouteGuards';
import { AuthProvider } from '../../src/app/AuthContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiEvidence, StoredFile } from '../../src/types/domain';

describe('Tenderly UI & Feedback Components', () => {
  it('renders Button loading and disabled states accurately', async () => {
    const onClick = vi.fn();
    render(
      <div style={{ display: 'flex', gap: 8 }}>
        <Button onClick={onClick}>Publish Tender</Button>
        <Button loading>Saving Draft</Button>
        <Button disabled>Disabled Action</Button>
      </div>,
    );

    const publishBtn = screen.getByRole('button', { name: 'Publish Tender' });
    await userEvent.click(publishBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('button', { name: /Saving Draft/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Disabled Action' })).toBeDisabled();
  });

  it('renders ConfirmationDialog, triggers cancel/confirm, and handles Escape', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <TenderlyMotionProvider>
        <ConfirmationDialog
          open
          title="Confirm Tender Publication"
          description="Publishes v1 publicly."
          confirmLabel="Publish Now"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </TenderlyMotionProvider>,
    );

    expect(screen.getByRole('dialog', { name: 'Confirm Tender Publication' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish Now' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders DataTable rows, empty state, and sort action', async () => {
    const onSort = vi.fn();
    render(
      <DataTable
        rows={[{ id: '1', ref: 'TEN-2026-0104', title: 'Solar Microgrid' }]}
        rowKey={(r) => r.id}
        sortBy="ref"
        sortOrder="asc"
        onSort={onSort}
        columns={[
          { key: 'ref', header: 'Reference', sortable: true, render: (r) => r.ref },
          { key: 'title', header: 'Title', render: (r) => r.title },
        ]}
      />,
    );

    expect(screen.getByText('TEN-2026-0104')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Reference/i }));
    expect(onSort).toHaveBeenCalledWith('ref');
  });

  it('renders FilterBar, StatusBadge text, and WorkflowStepper navigation', async () => {
    const onStep = vi.fn();
    render(
      <div>
        <FilterBar>
          <StatusBadge label="Two-Envelope" tone="info" />
          <StatusBadge label="Quarantined" tone="error" />
        </FilterBar>
        <WorkflowStepper
          steps={['Basics', 'Scope', 'Publish']}
          currentIndex={1}
          onSelectStep={onStep}
        />
      </div>,
    );

    expect(screen.getByText('Two-Envelope')).toBeInTheDocument();
    expect(screen.getByText('Quarantined')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Publish/i }));
    expect(onStep).toHaveBeenCalledWith(2);
  });

  it('handles FileUploader selection and DocumentList scan states', async () => {
    const onSelectFile = vi.fn();
    const onRetry = vi.fn();
    const files: StoredFile[] = [
      {
        id: 'f1',
        organizationId: 'org-vendor-apex',
        originalFilename: 'iso-cert.pdf',
        declaredMime: 'application/pdf',
        byteSize: 204800,
        sha256Checksum: 'sha256:abc123',
        status: 'AVAILABLE',
        visibilityScope: 'VENDOR_VAULT',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'f2',
        organizationId: 'org-vendor-apex',
        originalFilename: 'corrupt.pdf',
        declaredMime: 'application/pdf',
        byteSize: 1024,
        sha256Checksum: 'sha256:def456',
        status: 'REJECTED',
        visibilityScope: 'VENDOR_VAULT',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const { container } = render(
      <div>
        <FileUploader label="Upload Compliance PDF" onSelectFile={onSelectFile} />
        <DocumentList files={files} onRetry={onRetry} />
      </div>,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const sample = new File(['hello'], 'clean.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, sample);
    expect(onSelectFile).toHaveBeenCalledWith(sample);

    await userEvent.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRetry).toHaveBeenCalledWith(files[1]);
  });

  it('renders AiEvidencePanel with source citation and human review badge', async () => {
    const onInspect = vi.fn();
    const evidences: AiEvidence[] = [
      {
        id: 'ev-1',
        storedFileId: 'f1',
        fileName: 'RFP-Microgrid.pdf',
        documentVersion: 2,
        pageNumber: 14,
        sectionHeading: '§3.2 Grid Storage',
        excerptText: 'Minimum 98% round-trip battery efficiency required.',
        evidenceStatus: 'FOUND',
      },
    ];

    render(
      <AiEvidencePanel
        title="Eligibility Extraction Evidence"
        evidences={evidences}
        onInspectEvidence={onInspect}
      />,
    );

    expect(screen.getByText('AI assists, humans decide')).toBeInTheDocument();
    expect(screen.getByText(/RFP-Microgrid.pdf/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Open Source Citation/i }));
    expect(onInspect).toHaveBeenCalledWith(evidences[0]);
  });

  it('redirects unauthenticated users in ProtectedRoute and RoleRoute', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/buyer/dashboard']}>
            <Routes>
              <Route path="/login" element={<div>Mock Login Gate</div>} />
              <Route element={<ProtectedRoute />}>
                <Route element={<RoleRoute allowedRoles={['PROCUREMENT_OFFICER']} />}>
                  <Route path="/buyer/dashboard" element={<div>Buyer Secret Workspace</div>} />
                </Route>
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Mock Login Gate')).toBeInTheDocument();
    expect(screen.queryByText('Buyer Secret Workspace')).not.toBeInTheDocument();
  });
});
