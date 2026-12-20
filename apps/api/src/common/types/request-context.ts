import { AsyncLocalStorage } from 'node:async_hooks';
import { OrgType, RoleType } from '@prisma/client';

export interface AuthenticatedPrincipal {
  userId: string;
  email: string;
  fullName: string;
  sessionId: string;
  activeMembershipId: string | null;
  activeOrgId: string | null;
  activeOrgType: OrgType | null;
  activeRole: RoleType | null;
  isCookieAuth: boolean;
}

export interface RequestContextStore {
  requestId: string;
  principal?: AuthenticatedPrincipal;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextStore>();

export function getRequestContext(): RequestContextStore | undefined {
  return requestContextStorage.getStore();
}
