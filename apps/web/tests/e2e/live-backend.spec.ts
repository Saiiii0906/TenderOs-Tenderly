import { expect, test } from '@playwright/test';

const procEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const LIVE_URL = procEnv.PLAYWRIGHT_LIVE_URL;
const SEED_PASSWORD = procEnv.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

function nodePdfBuffer(): never {
  return (
    globalThis as unknown as {
      Buffer: { from: (data: string, encoding: string) => never };
    }
  ).Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'utf8');
}

test.describe('Phase 5 & 6 Live Docker Full-Stack Browser Integration (http://127.0.0.1:8081)', () => {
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

    // 5. Sign out and sign in as Vendor (Priya Nair) to verify MinIO presigned upload -> scan -> AVAILABLE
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
      buffer: nodePdfBuffer(),
    });

    const uploadedCard = page.locator('li, div').filter({ hasText: uploadName }).first();
    await expect(uploadedCard).toBeVisible({ timeout: 10000 });
    await expect(uploadedCard.getByText(/Available/i).first()).toBeVisible({ timeout: 12000 });
  });

  test('executes full Phase 6 journey: buyer draft -> upload/scan -> publish -> public discovery -> clarification -> 72h amendment', async ({
    browser,
  }) => {
    const ts = Date.now();
    const tenderTitle = `Phase 6 Live Microgrid ${ts}`;
    const rfpFile = `phase6-rfp-${ts}.pdf`;

    const buyerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const buyerPage = await buyerContext.newPage();

    // 1. Buyer Officer signs in & opens Create Tender Wizard
    await buyerPage.goto(`${LIVE_URL}/login`);
    await buyerPage.getByRole('button', { name: /Procurement Officer \(Elena Vance\)/i }).click();
    await buyerPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await buyerPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/);

    await buyerPage
      .getByRole('button', { name: /Create Tender/i })
      .first()
      .click();
    await expect(buyerPage).toHaveURL(/\/buyer\/tenders\/new/);

    // Step 1 -> 2 -> 3 -> 4 -> 5 -> 6 Documents
    await buyerPage.getByLabel(/Tender Title/i).fill(tenderTitle);
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();

    await buyerPage
      .getByLabel(/Scope of Work & Deliverables Summary/i)
      .fill('Turnkey 10MW solar battery storage and smart inverter grid package.');
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 3 Eligibility
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 4 Criteria
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 5 Mode
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 6 Documents

    await buyerPage.locator('input[type="file"]').setInputFiles({
      name: rfpFile,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });
    await expect(buyerPage.getByText(rfpFile, { exact: true }).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(buyerPage.getByText(/Available/i).first()).toBeVisible({ timeout: 15000 });
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 7 Deadlines

    // Set submission deadline +36h (inside 72h rule window) so Step 5 Amendment tests BD-04 extension
    const isoMinute = (hoursFromNow: number) =>
      new Date(Date.now() + hoursFromNow * 3_600_000).toISOString().slice(0, 16);
    await buyerPage.getByLabel(/Clarification Cutoff/i).fill(isoMinute(12));
    await buyerPage.getByLabel(/Submission Deadline/i).fill(isoMinute(36));
    await buyerPage.getByLabel(/Scheduled Bid Opening/i).fill(isoMinute(48));
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // -> Step 8 Review

    await buyerPage.getByRole('button', { name: /^Publish Tender$/i }).click();
    await buyerPage.getByRole('button', { name: /Publish Tender v1/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/, { timeout: 10000 });
    await expect(buyerPage.getByText(tenderTitle).first()).toBeVisible({ timeout: 10000 });

    // 2. Public Anonymous Discovery in Catalog + Public Document Inspection
    const publicContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const publicPage = await publicContext.newPage();
    await publicPage.goto(`${LIVE_URL}/tenders`);
    await publicPage.getByLabel(/Search tenders/i).fill(tenderTitle);
    await expect(publicPage.getByText(tenderTitle).first()).toBeVisible({ timeout: 10000 });

    const tenderRow = publicPage.locator('tr', { hasText: tenderTitle }).first();
    const tenderHref = await tenderRow.locator('a').first().getAttribute('href');
    expect(tenderHref).toMatch(/^\/tenders\//);
    await publicPage.goto(`${LIVE_URL}${tenderHref}`);
    await expect(publicPage.getByRole('heading', { name: tenderTitle })).toBeVisible();
    await publicPage.getByRole('tab', { name: /Public Documents/i }).click();
    await expect(publicPage.getByText(rfpFile).first()).toBeVisible();
    await publicContext.close();

    // 3. Vendor submits pre-bid clarification question (anonymized publicly as Vendor Query #1)
    const vendorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vendorPage = await vendorContext.newPage();
    await vendorPage.goto(`${LIVE_URL}/login`);
    await vendorPage.getByLabel(/Email/i).fill('vendor@apexcleangrid.dev');
    await vendorPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await vendorPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(vendorPage).toHaveURL(/\/vendor\/dashboard/);

    await vendorPage.goto(`${LIVE_URL}${tenderHref}`);
    await vendorPage.getByRole('tab', { name: /Clarifications Q&A/i }).click();
    await vendorPage
      .getByLabel(/Submit Pre-Bid Clarification Question/i)
      .fill('Is UL 9540A thermal runaway certification required for battery enclosures?');
    await vendorPage.getByRole('button', { name: /Submit Clarification Query/i }).click();
    await expect(vendorPage.getByText('Vendor Query #1').first()).toBeVisible({ timeout: 10000 });
    await vendorContext.close();

    // 4. Buyer Officer publishes Official Answer & issues Amendment v2 under 72h rule
    const tenderId = tenderHref!.replace('/tenders/', '');
    await buyerPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/clarifications`);
    await expect(buyerPage.getByText('Vendor Query #1').first()).toBeVisible({ timeout: 10000 });
    await buyerPage
      .getByLabel(/Official Public Answer/i)
      .fill('Yes, UL 9540A unit-level test summary must be attached in Cover 1.');
    await buyerPage.getByRole('button', { name: /Publish Official Answer/i }).click();
    await expect(buyerPage.getByText(/Published Answer/i).first()).toBeVisible({ timeout: 10000 });

    await buyerPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/amend`);
    await expect(
      buyerPage.getByText(/72-Hour Amendment Protection Rule Active \[BD-04 Assumption\]/i),
    ).toBeVisible();
    await buyerPage
      .getByLabel(/Amendment Summary/i)
      .fill('Added UL 9540A requirement and applied mandatory 72h extension');
    await buyerPage
      .getByLabel(/Formal Reason/i)
      .fill('Vendor clarification confirmed UL 9540A documentation update under BD-04.');
    await buyerPage.getByRole('button', { name: /Publish Amendment v2/i }).click();
    await buyerPage.getByRole('button', { name: /Confirm & Notify Vendors/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/, { timeout: 10000 });

    // 5. Public Tender Detail shows v2 Amendment & Answered Clarification
    await buyerPage.goto(`${LIVE_URL}${tenderHref}`);
    await expect(buyerPage.getByText(/Amendment v2 Published/i).first()).toBeVisible({
      timeout: 10000,
    });
    await buyerPage.getByRole('tab', { name: /Clarifications Q&A/i }).click();
    await expect(buyerPage.getByText(/UL 9540A unit-level test summary/i)).toBeVisible();
    await expect(buyerPage.getByText(/Apex CleanGrid/i)).toHaveCount(0);

    await buyerContext.close();
  });
});
