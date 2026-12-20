import { createHttpApiClient, ApiClientError } from './api/httpApiClient';
import type { TenderlyApiClient } from './api/tenderlyApi';
import { mockApiClient } from './mock/mockApiClient';

const apiMode = import.meta.env.VITE_API_MODE === 'http' ? 'http' : 'mock';
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export const isHttpApiMode = (): boolean => apiMode === 'http';

/**
 * Environment-selected API client (`VITE_API_MODE=http` or `VITE_API_MODE=mock`).
 * Real HTTP failures never silently fall back to mock data.
 */
export const apiClient: TenderlyApiClient =
  apiMode === 'http' ? createHttpApiClient(apiBaseUrl) : mockApiClient;

export { ApiClientError };
