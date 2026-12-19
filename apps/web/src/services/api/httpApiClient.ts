import type { ApiErrorPayload } from '../../types/domain';
import type { TenderlyApiClient } from './tenderlyApi';

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly requestId: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.statusCode = payload.statusCode;
    this.errorCode = payload.errorCode;
    this.requestId = payload.requestId;
  }
}

/**
 * Phase 5 HTTP adapter blueprint targeting /api/v1 endpoints defined in docs/architecture/API_CONTRACT.md.
 * In Phase 4 (VITE_API_MODE=mock), the application uses mockApiClient instead.
 */
export function createHttpApiClient(baseUrl = '/api/v1'): Partial<TenderlyApiClient> & {
  request<T>(path: string, init?: RequestInit): Promise<T>;
} {
  return {
    isMockMode: false,
    async request<T>(path: string, init?: RequestInit): Promise<T> {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': crypto.randomUUID(),
          ...(init?.headers ?? {}),
        },
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({
          statusCode: response.status,
          errorCode: 'HTTP_ERROR',
          message: response.statusText || 'Request failed',
          requestId: 'unknown',
          timestamp: new Date().toISOString(),
        }))) as ApiErrorPayload;
        throw new ApiClientError(body);
      }
      if (response.status === 204) {
        return undefined as T;
      }
      return (await response.json()) as T;
    },
  };
}
