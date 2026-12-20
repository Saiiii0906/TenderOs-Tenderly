import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient, ApiClientError } from '../services/apiClient';
import type { Membership, MockScenarioMode, RoleType, User } from '../types/domain';
import { ToastRegion, type ToastItem } from '../components/feedback';

interface AuthContextValue {
  user: User | null;
  memberships: Membership[];
  activeMembership: Membership | null;
  activeRole: RoleType | null;
  isRestoringSession: boolean;
  sessionExpired: boolean;
  isSwitchingOrg: boolean;
  scenarioMode: MockScenarioMode;
  setScenarioMode: (mode: MockScenarioMode) => void;
  login: (input: {
    email: string;
    password: string;
    totpCode?: string;
  }) => Promise<Membership | null>;
  switchOrganization: (membershipId: string) => Promise<Membership | null>;
  logout: () => Promise<void>;
  markSessionExpired: () => void;
  notify: (message: string, tone?: ToastItem['tone']) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeMembership, setActiveMembership] = useState<Membership | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(
    () => !apiClient.isMockMode,
  );
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isSwitchingOrg, setIsSwitchingOrg] = useState(false);
  const [scenarioMode, setScenarioState] = useState<MockScenarioMode>('SUCCESS');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const authEpochRef = useRef(0);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const setScenarioMode = useCallback((mode: MockScenarioMode) => {
    setScenarioState(mode);
    apiClient.setDevScenario?.(mode);
  }, []);

  const login = useCallback(
    async (input: { email: string; password: string; totpCode?: string }) => {
      const epoch = ++authEpochRef.current;
      const payload = await apiClient.login(input);
      if (epoch !== authEpochRef.current) return null;
      queryClient.clear();
      setUser(payload.user);
      setMemberships(payload.memberships);
      setActiveMembership(payload.activeMembership);
      setSessionExpired(false);
      setIsRestoringSession(false);
      notify(`Signed in as ${payload.user.fullName}`, 'success');
      return payload.activeMembership;
    },
    [notify, queryClient],
  );

  const switchOrganization = useCallback(
    async (membershipId: string) => {
      const epoch = ++authEpochRef.current;
      setIsSwitchingOrg(true);
      try {
        const payload = await apiClient.refresh({ activeMembershipId: membershipId });
        if (epoch !== authEpochRef.current) return null;
        // Critical: Clear TanStack Query cache so zero stale tenant data remains
        queryClient.clear();
        setUser(payload.user);
        setMemberships(payload.memberships);
        setActiveMembership(payload.activeMembership);
        notify(
          `Switched organization to ${payload.activeMembership?.organizationName ?? ''}`,
          'info',
        );
        return payload.activeMembership;
      } finally {
        if (epoch === authEpochRef.current) {
          setIsSwitchingOrg(false);
        }
      }
    },
    [notify, queryClient],
  );

  const logout = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    try {
      await apiClient.logout();
    } catch {
      // Clear local session state even if network/session already expired
    } finally {
      if (epoch === authEpochRef.current) {
        queryClient.clear();
        setUser(null);
        setMemberships([]);
        setActiveMembership(null);
        setSessionExpired(false);
      }
    }
  }, [queryClient]);

  const markSessionExpired = useCallback(() => {
    setSessionExpired(true);
  }, []);

  // Restore authenticated browser session from HttpOnly cookie in real HTTP mode
  useEffect(() => {
    if (apiClient.isMockMode) return;
    let active = true;
    const epoch = authEpochRef.current;

    apiClient
      .getMe()
      .then((payload) => {
        if (!active || epoch !== authEpochRef.current) return;
        setUser(payload.user);
        setMemberships(payload.memberships);
        setActiveMembership(payload.activeMembership);
        setSessionExpired(false);
      })
      .catch(() => {
        // Unauthenticated visitor or expired cookie; remain signed out cleanly
      })
      .finally(() => {
        if (active) setIsRestoringSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Listen globally for 401 session-revoked errors in query cache
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    return cache.subscribe((event) => {
      if (event.type === 'updated' && event.query.state.status === 'error') {
        const err = event.query.state.error;
        if (err instanceof ApiClientError && err.statusCode === 401 && user) {
          setSessionExpired(true);
        }
      }
    });
  }, [queryClient, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        memberships,
        activeMembership,
        activeRole: activeMembership?.role ?? null,
        isRestoringSession,
        sessionExpired,
        isSwitchingOrg,
        scenarioMode,
        setScenarioMode,
        login,
        switchOrganization,
        logout,
        markSessionExpired,
        notify,
      }}
    >
      {children}
      <ToastRegion
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
