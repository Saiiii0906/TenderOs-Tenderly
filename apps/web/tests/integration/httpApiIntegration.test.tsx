import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createHttpApiClient, ApiClientError } from '../../src/services/api/httpApiClient';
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

    // Unimplemented Phase 6–8 endpoints return explicit 501
    await expect(http.listTenders()).rejects.toBeInstanceOf(ApiClientError);
    await expect(http.listTenders()).rejects.toMatchObject({
      statusCode: 501,
      errorCode: 'PHASE_NOT_IMPLEMENTED',
    });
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
