import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { validateUploadFileMetadata } from '../../utilities/permissions';
import {
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { Button, StatusBadge, TextInput, Textarea } from '../../components/ui';
import {
  DataTable,
  DeadlineIndicator,
  DocumentList,
  type DataColumn,
} from '../../components/data-display';
import { FileUploader, InlineAlert, ProgressIndicator } from '../../components/feedback';
import type { StoredFile, Tender } from '../../types/domain';

export function VendorDashboardPage() {
  const { activeMembership } = useAuth();

  const { data: myProposals = [] } = useQuery({
    queryKey: ['vendor-proposals', activeMembership?.id],
    queryFn: () => apiClient.listVendorProposals(),
    enabled: Boolean(activeMembership),
  });

  const { data: openTenders } = useQuery({
    queryKey: ['vendor-open-tenders'],
    queryFn: () => apiClient.listTenders({ scope: 'public', status: 'PUBLISHED', limit: 10 }),
  });

  const { data: vaultData } = useQuery({
    queryKey: ['vendor-profile', activeMembership?.id],
    queryFn: () => apiClient.getVendorProfile(),
    enabled: Boolean(activeMembership),
  });

  const draftsCount = myProposals.filter((x) => x.proposal.status === 'DRAFT').length;
  const submittedCount = myProposals.filter((x) =>
    ['SUBMITTED', 'UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL'].includes(x.proposal.status),
  ).length;
  const availableDocs = (vaultData?.vaultFiles ?? []).filter(
    (f) => f.status === 'AVAILABLE',
  ).length;

  const columns: DataColumn<Tender>[] = [
    {
      key: 'referenceCode',
      header: 'Reference',
      render: (t) => (
        <Link to={`/tenders/${t.id}`} className="mono" style={{ fontWeight: 700 }}>
          {t.referenceCode}
        </Link>
      ),
    },
    {
      key: 'title',
      header: 'Opportunity',
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600 }}>{t.title}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
            {t.buyerOrgName} • v{t.currentVersion}
          </div>
        </div>
      ),
    },
    {
      key: 'submissionDeadline',
      header: 'Deadline (UTC)',
      render: (t) => <DeadlineIndicator deadlineUtc={t.submissionDeadlineUtc} />,
    },
    {
      key: 'action',
      header: 'Proposal Action',
      render: (t) => {
        const existing = myProposals.find((p) => p.tender.id === t.id);
        return (
          <Link to={`/vendor/tenders/${t.id}/proposal`} className="t-btn t-btn--primary t-btn--sm">
            {existing ? `Open (${existing.proposal.status})` : 'Start Proposal'}
          </Link>
        );
      },
    },
  ];

  return (
    <PageTransition>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">Vendor Workspace Dashboard</h1>
            <p className="page-subtitle">
              {activeMembership?.organizationName} • Manage active bids, deadlines, and compliance
              certificates.
            </p>
          </div>
          <Link to="/tenders" className="t-btn t-btn--primary">
            Browse Open Tenders
          </Link>
        </div>

        <StaggerContainer>
          <div className="grid-kpi">
            {[
              {
                label: 'Open Opportunities',
                value: openTenders?.meta.total ?? 0,
                tone: 'published' as const,
              },
              { label: 'Draft Proposals', value: draftsCount, tone: 'draft' as const },
              { label: 'Submitted / Active', value: submittedCount, tone: 'success' as const },
              { label: 'Vault Docs Available', value: availableDocs, tone: 'info' as const },
              {
                label: 'Compliance Profile',
                value: vaultData?.profile.complianceVerified ? 'Verified' : 'Incomplete',
                tone: vaultData?.profile.complianceVerified
                  ? ('success' as const)
                  : ('warning' as const),
              },
            ].map((k) => (
              <StaggerItem key={k.label}>
                <div className="card card-padded stack-sm">
                  <span style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                    {k.label}
                  </span>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span className="tabular-nums" style={{ fontSize: '1.35rem', fontWeight: 700 }}>
                      {k.value}
                    </span>
                    <StatusBadge label="Active" tone={k.tone} />
                  </div>
                </div>
              </StaggerItem>
            ))}
          </div>
        </StaggerContainer>

        <div className="card card-padded stack-md">
          <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
            Published Opportunities & Active Proposals
          </h2>
          <DataTable
            columns={columns}
            rows={openTenders?.data ?? []}
            rowKey={(t) => t.id}
            caption="Open Vendor Opportunities"
          />
        </div>
      </div>
    </PageTransition>
  );
}

export function VendorVaultAndProfilePage({
  defaultSection = 'vault',
}: {
  defaultSection?: 'vault' | 'profile';
}) {
  const queryClient = useQueryClient();
  const { activeMembership, notify } = useAuth();
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const { data } = useQuery({
    queryKey: ['vendor-profile', activeMembership?.id],
    queryFn: () => apiClient.getVendorProfile(),
    enabled: Boolean(activeMembership),
    refetchInterval: (q) => {
      const files = q.state.data?.vaultFiles ?? [];
      return files.some((f) => ['PENDING_UPLOAD', 'UPLOADED', 'SCANNING'].includes(f.status))
        ? 400
        : false;
    },
  });

  const [summary, setSummary] = useState('');
  const [turnover, setTurnover] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  const profile = data?.profile;
  const vaultFiles = data?.vaultFiles ?? [];

  const updateProfile = useMutation({
    mutationFn: () =>
      apiClient.updateVendorProfile({
        summary: summary || profile?.summary,
        annualTurnover: turnover || profile?.annualTurnover,
        contactEmail: email || profile?.contactEmail,
        contactPhone: phone || profile?.contactPhone,
      }),
    onSuccess: () => {
      notify('Vendor profile updated.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['vendor-profile'] });
    },
  });

  const handleSelectFile = async (file: File) => {
    setUploadError(null);
    const validation = validateUploadFileMetadata(file);
    if (!validation.valid) {
      setUploadError(validation.error ?? 'Invalid file.');
      return;
    }
    try {
      setUploadProgress(25);
      const pending = await apiClient.requestUpload({
        originalFilename: file.name,
        declaredMime: file.type || 'application/pdf',
        byteSize: file.size,
        visibilityScope: 'VENDOR_VAULT',
      });
      if (pending.presignedPutUrl) {
        setUploadProgress(50);
        const s3Res = await fetch(pending.presignedPutUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/pdf' },
          body: file,
        });
        if (!s3Res.ok) {
          throw new Error('Failed to upload document bytes to private storage.');
        }
      }
      setUploadProgress(75);
      await apiClient.confirmUpload(pending.id);
      setUploadProgress(100);
      setTimeout(() => setUploadProgress(null), 500);
      notify(`Uploaded "${file.name}" for malware scanning.`, 'info');
      void queryClient.invalidateQueries({ queryKey: ['vendor-profile'] });
    } catch (err) {
      setUploadProgress(null);
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  const completeness =
    (profile?.summary ? 35 : 0) +
    (profile?.annualTurnover ? 25 : 0) +
    (profile?.contactEmail ? 20 : 0) +
    (vaultFiles.some((f) => f.status === 'AVAILABLE') ? 20 : 0);

  return (
    <PageTransition>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">
              {defaultSection === 'profile'
                ? 'Vendor Organization Profile'
                : 'Compliance Document Vault'}
            </h1>
            <p className="page-subtitle">
              Reusable certificates are scanned in private S3 staging before entering AVAILABLE
              state.
            </p>
          </div>
          <StatusBadge
            label={`Profile ${completeness}% Complete`}
            tone={completeness >= 80 ? 'success' : 'warning'}
          />
        </div>

        <div className="grid-2">
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Compliance Document Vault</h2>
            <InlineAlert tone="info" title="Mock Upload Lifecycle">
              Include &ldquo;quarantine&rdquo; or &ldquo;reject&rdquo; in a filename to preview
              Quarantined/Rejected states; normal PDF/DOCX/XLSX/CSV files under 25 MB scan cleanly
              to AVAILABLE.
            </InlineAlert>
            <FileUploader
              label="Upload Compliance Certificate (Mock S3 Direct PUT)"
              onSelectFile={(f) => void handleSelectFile(f)}
              error={uploadError ?? undefined}
            />
            {uploadProgress !== null ? (
              <ProgressIndicator label="Uploading to Private S3 Staging" percent={uploadProgress} />
            ) : null}
            <DocumentList
              files={vaultFiles}
              onDownload={async (f: StoredFile) => {
                const win = !apiClient.isMockMode ? window.open('about:blank', '_blank') : null;
                if (win) win.opener = null;
                try {
                  const res = await apiClient.requestDownloadUrl(f.id);
                  if (win) {
                    win.location.replace(res.downloadUrl);
                  }
                  notify(`Presigned download URL (${res.expiresInSeconds}s) ready.`, 'success');
                } catch (err) {
                  win?.close();
                  notify(err instanceof Error ? err.message : 'Download blocked.', 'error');
                }
              }}
              onRetry={async (f: StoredFile) => {
                if (f.status === 'QUARANTINED' || f.status === 'REJECTED') {
                  notify('Select a clean replacement file using the uploader above.', 'info');
                  return;
                }
                if (apiClient.retryDocumentScan) {
                  await apiClient.retryDocumentScan(f.id);
                  await queryClient.invalidateQueries({ queryKey: ['vendor-profile'] });
                  notify(`Re-queued scan for ${f.originalFilename}.`, 'info');
                }
              }}
            />
          </div>

          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
              Vendor Profile & Financial Details
            </h2>
            <ProgressIndicator label="Profile Readiness" percent={completeness} />
            <Textarea
              label="Capabilities Summary"
              defaultValue={profile?.summary ?? ''}
              onChange={(e) => setSummary(e.target.value)}
            />
            <TextInput
              label="Annual Turnover (Decimal USD)"
              defaultValue={profile?.annualTurnover ?? ''}
              onChange={(e) => setTurnover(e.target.value)}
            />
            <div className="grid-2">
              <TextInput
                label="Bids Contact Email"
                defaultValue={profile?.contactEmail ?? ''}
                onChange={(e) => setEmail(e.target.value)}
              />
              <TextInput
                label="Bids Contact Phone"
                defaultValue={profile?.contactPhone ?? ''}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div>
              <Button loading={updateProfile.isPending} onClick={() => updateProfile.mutate()}>
                Save Vendor Profile
              </Button>
            </div>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
