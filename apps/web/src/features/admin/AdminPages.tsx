import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatUtcTimestamp } from '../../utilities/formatters';
import {
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { Button, RadioGroup, Select, StatusBadge, TextInput } from '../../components/ui';
import { DataTable, Timeline, type DataColumn } from '../../components/data-display';
import { Dialog, InlineAlert } from '../../components/feedback';
import type { AwardApprovalMode, Membership, Organization, RoleType } from '../../types/domain';

export function OrgMembersGovernancePage() {
  const queryClient = useQueryClient();
  const { activeMembership, notify } = useAuth();
  const orgId = activeMembership?.organizationId ?? '';

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<RoleType>(
    activeMembership?.orgType === 'VENDOR' ? 'VENDOR' : 'PROCUREMENT_OFFICER',
  );
  const [extHours, setExtHours] = useState('72');

  const { data: orgsPage } = useQuery({
    queryKey: ['org-self', orgId],
    queryFn: () => apiClient.listOrganizations(),
    enabled: Boolean(orgId),
  });

  const currentOrg = orgsPage?.data.find((o) => o.id === orgId);

  const { data: members = [], isLoading } = useQuery({
    queryKey: ['org-members', orgId],
    queryFn: () => apiClient.listMemberships(orgId),
    enabled: Boolean(orgId),
  });

  const { data: auditEvents = [] } = useQuery({
    queryKey: ['org-audit', orgId],
    queryFn: () => apiClient.listAuditEvents(),
    enabled: Boolean(orgId),
  });

  const updatePolicy = useMutation({
    mutationFn: (mode: AwardApprovalMode) =>
      apiClient.updateOrganizationSettings(orgId, {
        awardApprovalMode: mode,
        amendmentExtensionHours: Number(extHours || '72'),
      }),
    onSuccess: (updated) => {
      notify(
        `Updated policy: ${updated.awardApprovalMode} (${updated.amendmentExtensionHours}h).`,
        'success',
      );
      void queryClient.invalidateQueries({ queryKey: ['org-self', orgId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Policy update failed', 'error'),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      apiClient.inviteMember(orgId, { email: inviteEmail, fullName: inviteName, role: inviteRole }),
    onSuccess: () => {
      setInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
      notify('Member invited to organization.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['org-members', orgId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Invite failed', 'error'),
  });

  const roleMutation = useMutation({
    mutationFn: ({ membershipId, role }: { membershipId: string; role: RoleType }) =>
      apiClient.updateMemberRole(orgId, membershipId, role),
    onSuccess: () => {
      notify('Member role updated.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['org-members', orgId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Role update failed', 'error'),
  });

  const deactivateMutation = useMutation({
    mutationFn: (membershipId: string) => apiClient.deactivateMember(orgId, membershipId),
    onSuccess: () => {
      notify('Member deactivated and active sessions revoked.', 'warning');
      void queryClient.invalidateQueries({ queryKey: ['org-members', orgId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Deactivation failed', 'error'),
  });

  const roleOptions =
    activeMembership?.orgType === 'VENDOR'
      ? [
          { value: 'ORG_ADMIN', label: 'ORG_ADMIN' },
          { value: 'VENDOR', label: 'VENDOR' },
        ]
      : [
          { value: 'ORG_ADMIN', label: 'ORG_ADMIN' },
          { value: 'PROCUREMENT_OFFICER', label: 'PROCUREMENT_OFFICER' },
          { value: 'EVALUATOR', label: 'EVALUATOR' },
        ];

  const columns: DataColumn<Membership>[] = [
    {
      key: 'name',
      header: 'Member',
      render: (m) => <span style={{ fontWeight: 600 }}>{m.userFullName}</span>,
    },
    { key: 'email', header: 'Email', render: (m) => <span className="mono">{m.userEmail}</span> },
    {
      key: 'role',
      header: 'Assigned Role',
      render: (m) => (
        <Select
          label={`Role for ${m.userFullName}`}
          value={m.role}
          disabled={m.status !== 'ACTIVE'}
          onChange={(e) =>
            roleMutation.mutate({ membershipId: m.id, role: e.target.value as RoleType })
          }
          options={roleOptions}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => (
        <StatusBadge label={m.status} tone={m.status === 'ACTIVE' ? 'success' : 'error'} />
      ),
    },
    {
      key: 'action',
      header: 'Access Control',
      render: (m) => (
        <Button
          size="sm"
          variant="destructive"
          disabled={m.status !== 'ACTIVE' || m.id === activeMembership?.id}
          onClick={() => deactivateMutation.mutate(m.id)}
        >
          Deactivate
        </Button>
      ),
    },
  ];

  return (
    <PageTransition>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">Organization Governance & Members</h1>
            <p className="page-subtitle">
              {activeMembership?.organizationName} ({activeMembership?.orgType})
            </p>
          </div>
          <Button onClick={() => setInviteOpen(true)}>+ Invite Member</Button>
        </div>

        {currentOrg && currentOrg.orgType === 'BUYER' ? (
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Procurement Governance Policy</h2>
            <RadioGroup
              legend="Award Approval Mode"
              name="awardApprovalMode"
              value={currentOrg.awardApprovalMode}
              onChange={(mode) => updatePolicy.mutate(mode as AwardApprovalMode)}
              options={[
                {
                  value: 'SINGLE_OFFICER',
                  label: 'Single Officer Approval',
                  description:
                    'Authorized Procurement Officer may recommend, approve, and publish.',
                },
                {
                  value: 'DUAL_APPROVAL',
                  label: 'Dual Approval (Two-Person Rule)',
                  description:
                    'Recommender cannot self-approve; distinct Org Admin/Officer sign-off required.',
                },
              ]}
            />
            <div style={{ maxWidth: 260 }}>
              <TextInput
                label="72h Amendment Extension Window (hours)"
                type="number"
                min={24}
                value={extHours}
                onChange={(e) => setExtHours(e.target.value)}
              />
            </div>
          </div>
        ) : null}

        <div className="card card-padded stack-md">
          <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Members & Role Assignments</h2>
          <DataTable columns={columns} rows={members} rowKey={(m) => m.id} loading={isLoading} />
        </div>

        <div className="card card-padded stack-md">
          <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Organization Audit History</h2>
          <Timeline
            entries={auditEvents.slice(0, 6).map((e) => ({
              id: e.id,
              timestampUtc: e.timestampUtc,
              title: e.summary,
              actor: `${e.actorName} (${e.actorRole})`,
              badge: e.action,
            }))}
          />
        </div>

        <Dialog
          open={inviteOpen}
          title="Invite Organization Member"
          onClose={() => setInviteOpen(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={!inviteEmail.trim() || !inviteName.trim()}
                loading={inviteMutation.isPending}
                onClick={() => inviteMutation.mutate()}
              >
                Send Invite
              </Button>
            </>
          }
        >
          <TextInput
            label="Full Name"
            required
            value={inviteName}
            onChange={(e) => setInviteName(e.target.value)}
          />
          <TextInput
            label="Work Email"
            type="email"
            required
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <Select
            label="Role"
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as RoleType)}
            options={roleOptions}
          />
        </Dialog>
      </div>
    </PageTransition>
  );
}

export function PlatformAdminConsolePage({
  section = 'overview',
}: {
  section?: 'overview' | 'orgs' | 'telemetry' | 'audit';
}) {
  const queryClient = useQueryClient();
  const { notify } = useAuth();
  const [statusFilter, setStatusFilter] = useState('ALL');

  const { data: orgsData } = useQuery({
    queryKey: ['admin-orgs', statusFilter],
    queryFn: () => apiClient.listOrganizations({ status: statusFilter }),
  });

  const { data: health } = useQuery({
    queryKey: ['admin-health'],
    queryFn: () => apiClient.getHealthReady(),
  });

  const { data: telemetry } = useQuery({
    queryKey: ['admin-ai-telemetry'],
    queryFn: () => apiClient.getAdminAiTelemetry(),
  });

  const { data: auditEvents = [] } = useQuery({
    queryKey: ['admin-security-audit'],
    queryFn: () => apiClient.listAuditEvents(),
  });

  const orgStatusMutation = useMutation({
    mutationFn: ({ orgId, status }: { orgId: string; status: Organization['status'] }) =>
      apiClient.updateOrganizationStatus(orgId, status),
    onSuccess: (updated) => {
      notify(`${updated.name} -> ${updated.status}`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['admin-orgs'] });
    },
  });

  const orgColumns: DataColumn<Organization>[] = [
    {
      key: 'name',
      header: 'Organization',
      render: (o) => <span style={{ fontWeight: 600 }}>{o.name}</span>,
    },
    { key: 'type', header: 'Type', render: (o) => <StatusBadge label={o.orgType} tone="info" /> },
    {
      key: 'reg',
      header: 'Registration ID',
      render: (o) => <span className="mono">{o.registrationNumber}</span>,
    },
    {
      key: 'created',
      header: 'Submitted UTC',
      render: (o) => <span className="mono">{formatUtcTimestamp(o.createdAt)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => (
        <StatusBadge
          label={o.status}
          tone={
            o.status === 'ACTIVE'
              ? 'success'
              : o.status === 'PENDING_VERIFICATION'
                ? 'warning'
                : 'error'
          }
        />
      ),
    },
    {
      key: 'actions',
      header: 'Governance Action',
      render: (o) => (
        <div className="row-wrap">
          {o.status !== 'ACTIVE' ? (
            <Button
              size="sm"
              onClick={() => orgStatusMutation.mutate({ orgId: o.id, status: 'ACTIVE' })}
            >
              Approve
            </Button>
          ) : null}
          {o.status === 'ACTIVE' ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => orgStatusMutation.mutate({ orgId: o.id, status: 'SUSPENDED' })}
            >
              Suspend
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <PageTransition>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">Platform Administration</h1>
            <p className="page-subtitle">
              Manage organizations, system health, and usage metrics.
            </p>
          </div>
          <span
            className="t-badge"
            style={{
              background: 'var(--color-error-bg)',
              color: 'var(--color-error)',
              borderColor: 'var(--color-error-border)',
            }}
          >
            <ShieldAlert size={14} aria-hidden="true" />
            <span>Privacy Mode Active</span>
          </span>
        </div>

        <InlineAlert tone="info" title="Admin Privacy Protection">
          Platform Administrators cannot view private tender drafts, vendor proposals, or
          confidential documents.
        </InlineAlert>

        {section === 'overview' ? (
          <StaggerContainer>
            <div className="grid-kpi">
              {[
                { label: 'PostgreSQL', value: health?.db ?? 'checking', tone: 'success' as const },
                { label: 'Private S3', value: health?.s3 ?? 'checking', tone: 'success' as const },
                {
                  label: 'Outbox Lag',
                  value: `${health?.outboxLagSec ?? 0}s`,
                  tone: 'info' as const,
                },
                {
                  label: 'Active Orgs',
                  value: health?.activeOrgs ?? 0,
                  tone: 'published' as const,
                },
                {
                  label: 'AI Spend (Aggregate)',
                  value: `$${telemetry?.totals.estimatedCostUsd ?? '0.00'}`,
                  tone: 'ai' as const,
                },
              ].map((m) => (
                <StaggerItem key={m.label}>
                  <div className="card card-padded stack-sm">
                    <span style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                      {m.label}
                    </span>
                    <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                      <span className="mono" style={{ fontWeight: 700, fontSize: '1.15rem' }}>
                        {m.value}
                      </span>
                      <StatusBadge label="OK" tone={m.tone} />
                    </div>
                  </div>
                </StaggerItem>
              ))}
            </div>
          </StaggerContainer>
        ) : null}

        {section === 'overview' || section === 'orgs' ? (
          <div className="card card-padded stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                Organization Onboarding & Verification Queue
              </h2>
              <div style={{ minWidth: 190 }}>
                <Select
                  label="Filter status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  options={[
                    { value: 'ALL', label: 'All Statuses' },
                    { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
                    { value: 'ACTIVE', label: 'Active' },
                    { value: 'SUSPENDED', label: 'Suspended' },
                  ]}
                />
              </div>
            </div>
            <DataTable columns={orgColumns} rows={orgsData?.data ?? []} rowKey={(o) => o.id} />
          </div>
        ) : null}

        {section === 'overview' || section === 'telemetry' ? (
          <div className="card card-padded stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                AI Job Telemetry (Metadata Only)
              </h2>
              <StatusBadge label="Zero Prompt or Result Content" tone="locked" />
            </div>
            <div className="t-table-wrap">
              <table className="t-table">
                <thead>
                  <tr>
                    <th scope="col">Job ID</th>
                    <th scope="col">Organization</th>
                    <th scope="col">Job Type</th>
                    <th scope="col">Model</th>
                    <th scope="col">Status</th>
                    <th scope="col">Tokens In / Out</th>
                    <th scope="col">Cost (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {(telemetry?.jobs ?? []).map((j) => (
                    <tr key={j.id}>
                      <td className="mono">{j.id}</td>
                      <td>{j.organizationName}</td>
                      <td className="mono">{j.jobType}</td>
                      <td className="mono">{j.modelName}</td>
                      <td>
                        <StatusBadge
                          label={j.status}
                          tone={
                            j.status === 'COMPLETED'
                              ? 'success'
                              : j.status === 'FAILED'
                                ? 'error'
                                : 'info'
                          }
                        />
                      </td>
                      <td className="mono">
                        {j.tokenInput.toLocaleString()} / {j.tokenOutput.toLocaleString()}
                      </td>
                      <td className="mono">${j.estimatedCostUsd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {section === 'audit' ? (
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
              Platform Security & Tenant Audit Events
            </h2>
            <Timeline
              entries={auditEvents.map((e) => ({
                id: e.id,
                timestampUtc: e.timestampUtc,
                title: e.summary,
                actor: `${e.actorName} (${e.actorRole})`,
                badge: e.action,
              }))}
            />
          </div>
        ) : null}
      </div>
    </PageTransition>
  );
}
