import { expect, test } from '@playwright/test';

const procEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const LIVE_URL = procEnv.PLAYWRIGHT_LIVE_URL;
const SEED_PASSWORD = procEnv.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

test.describe('Phase 5 Live Docker Full-Stack Browser Integration (http://127.0.0.1:8081)', () => {
  test.skip(!LIVE_URL, 'Set PLAYWRIGHT_LIVE_URL to run live backend Playwright verification');

  test('authenticates against NestJS+Postgres, restores HttpOnly session across reload, switches orgs with CSRF, and signs out', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${LIVE_URL}/login`);

    // 1. Real login as Platform Admin (blind) against PostgreSQL
    await page.getByRole('button', { name: /Platform Admin \[Blind\]/i }).click();
    await page.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await page.getByRole('button', { name: /^Sign In$/i }).click();

    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByText(/LIVE BACKEND CONNECTED \(\/api\/v1\)/i)).toBeVisible();
    await expect(page.getByText('Helios Civil Works Ltd.')).toBeVisible();

    // 2. Reload page -> verifies HttpOnly session persists via /api/v1/auth/me before ProtectedRoute redirects
    await page.reload();
    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByText('Helios Civil Works Ltd.')).toBeVisible();

    // 3. Sign out revokes session cookie cleanly
    await page.getByRole('button', { name: /Jordan Hayes/i }).click();
    await page.getByRole('menuitem', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    // 4. Sign in as dual-org Officer Elena Vance & switch org with CSRF rotation
    await page.getByRole('button', { name: /Procurement Officer \(Elena Vance\)/i }).click();
    await page.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await page.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await expect(
      page.getByText(/Tender workflows unavailable on Phase 5 backend/i).first(),
    ).toBeVisible();

    // Switch org from Northstar to Metro Water & Power Utility via real /api/v1/auth/refresh + X-CSRF-Token
    const orgSelect = page.getByLabel('Active organization');
    const metroOption = await orgSelect
      .locator('option', { hasText: 'Metro Water & Power Utility' })
      .getAttribute('value');
    expect(metroOption).toBeTruthy();
    await orgSelect.selectOption(metroOption!);

    await expect(orgSelect).toHaveValue(metroOption!);
    await page.reload();
    await expect(page.getByLabel('Active organization')).toHaveValue(metroOption!);

    // 5. Sign out and sign in as Vendor (Priya Nair) to verify MinIO presigned upload -> confirm -> SCANNING
    await page.getByRole('button', { name: /Elena Vance/i }).click();
    await page.getByRole('menuitem', { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel(/Email/i).fill('vendor@apexcleangrid.dev');
    await page.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await page.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(/\/vendor\/dashboard/);

    await page.goto(`${LIVE_URL}/vendor/vault`);
    await expect(
      page.getByRole('heading', { name: /Compliance Document Vault/i, level: 1 }),
    ).toBeVisible();
    const fileInput = page.locator('input[type="file"]');
    const uploadName = `live-minio-${Date.now()}.pdf`;
    await fileInput.setInputFiles({
      name: uploadName,
      mimeType: 'application/pdf',
      buffer: (
        globalThis as unknown as {
          Buffer: { from: (data: string, encoding: string) => never };
        }
      ).Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'utf8'),
    });

    await expect(page.getByText(uploadName, { exact: true }).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText(/Scanning/i).first()).toBeVisible({ timeout: 10000 });
  });
});
