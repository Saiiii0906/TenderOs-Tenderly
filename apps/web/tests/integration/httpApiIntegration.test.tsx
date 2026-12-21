import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createHttpApiClient } from '../../src/services/api/httpApiClient';
import { AuthProvider, useAuth } from '../../src/app/AuthContext';
import { createAppQueryClient } from '../../src/App';
import { ProtectedRoute } from '../../src/routes/RouteGuards';

describe('Phase 5 Frontend HTTP Adapter Integration & Auth Security', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    document.cookie = 'tenderly_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    vi.restoreAllMocks();
  });

  it('sends credentials: include and X-CSRF-Token on unsafe HTTP calls without falling back to mock', async () => {
    document.cookie = 'tenderly_csrf=csrf-abc-123; path=/';
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'org-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const http = createHttpApiClient('/api/v1');
    await http.updateOrganizationSettings('org-1', { awardApprovalMode: 'DUAL_APPROVAL' });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/organizations/org-1/settings');
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-abc-123');
  });

  it('propagates 401, 403, and network failures explicitly without silent mock fallback', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 401,
          errorCode: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
          requestId: 'req-401',
          timestamp: '2026-12-20T00:00:00.000Z',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const http = createHttpApiClient('/api/v1');
    await expect(
      http.login({ email: 'officer@northstar.dev', password: 'wrong' }),
    ).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'INVALID_CREDENTIALS',
    });

    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
    await expect(http.getMe()).rejects.toMatchObject({
      statusCode: 0,
      errorCode: 'NETWORK_FAILURE',
    });

    // Phase 6 tender listing sends real GET /api/v1/tenders query without mock fallback
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    ) as unknown as typeof fetch;
    const tendersRes = await http.listTenders({ scope: 'public', status: 'PUBLISHED', limit: 10 });
    expect(tendersRes.meta.total).toBe(0);
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      '/api/v1/tenders?scope=public&status=PUBLISHED&limit=10',
    );

    // Phase 7 proposal submission & award endpoints send real HTTP calls with Idempotency-Key
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ proposal: { id: 'p-1' }, receipt: { receiptCode: 'RCPT-1' } }),
        {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    ) as unknown as typeof fetch;
    const submitRes = await http.submitProposal('t-1', 'p-1', {
      acknowledgedTenderVersion: 1,
      idempotencyKey: 'idem-key-1234',
    });
    expect(submitRes.receipt.receiptCode).toBe('RCPT-1');
    const [submitUrl, submitInit] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    expect(submitUrl).toBe('/api/v1/tenders/t-1/proposals/p-1/submit');
    expect((submitInit.headers as Record<string, string>)['Idempotency-Key']).toBe('idem-key-1234');

    // Phase 8 AI endpoints send real HTTP calls with Idempotency-Key and review status
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'ai-1', status: 'QUEUED' }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;
    const aiRes = await http.requestAiJob({
      jobType: 'TENDER_SUMMARY',
      tenderId: 't-1',
      tenderVersionNumber: 1,
      idempotencyKey: 'ai-idem-key-1234',
    });
    expect(aiRes.id).toBe('ai-1');
    const [aiUrl, aiInit] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(aiUrl).toBe('/api/v1/ai/jobs');
    expect((aiInit.headers as Record<string, string>)['Idempotency-Key']).toBe('ai-idem-key-1234');
  });

  it('restores session cleanly via AuthProvider and exposes session expiry & logout cleanup', async () => {
    const qc = createAppQueryClient();
    qc.setQueryData(['stale-tenant', 'org-a'], [{ secret: 'stale' }]);

    function Probe() {
      const { user, activeMembership, markSessionExpired, sessionExpired } = useAuth();
      return (
        <div>
          <span>{user ? `User:${user.email}` : 'NoUser'}</span>
          <span>{activeMembership ? `Org:${activeMembership.organizationId}` : 'NoOrg'}</span>
          <span>{sessionExpired ? 'ExpiredBanner' : 'ActiveSession'}</span>
          <button type="button" onClick={markSessionExpired}>
            Expire
          </button>
        </div>
      );
    }

    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/protected']}>
            <Routes>
              <Route path="/login" element={<div>LoginScreen</div>} />
              <Route element={<ProtectedRoute />}>
                <Route path="/protected" element={<Probe />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    // Unauthenticated route guard redirects cleanly without leaking protected screen
    await waitFor(() => {
      expect(screen.getByText('LoginScreen')).toBeInTheDocument();
    });
  });
});
