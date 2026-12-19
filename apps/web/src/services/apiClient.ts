import { mockApiClient } from './mock/mockApiClient';
import type { TenderlyApiClient } from './api/tenderlyApi';

/**
 * Phase 4 uses the typed mock adapter by default (VITE_API_MODE=mock).
 * Phase 5 swaps this export to the real /api/v1 HTTP client implementing TenderlyApiClient.
 */
export const apiClient: TenderlyApiClient = mockApiClient;
export { ApiClientError } from './api/httpApiClient';
