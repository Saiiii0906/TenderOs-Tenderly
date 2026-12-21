import { expect, test } from '@playwright/test';

function execShell(cmd: string, encoding?: 'utf8'): string {
  const proc = (
    globalThis as unknown as {
      process?: {
        getBuiltinModule?: (id: string) => { execSync: (c: string, o?: unknown) => string };
      };
    }
  ).process;
  const cp = proc?.getBuiltinModule?.('node:child_process');
  if (!cp) throw new Error('node:child_process unavailable in test runner');
  return cp.execSync(cmd, encoding ? { encoding } : { stdio: 'pipe' });
}

const procEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const LIVE_URL = procEnv.PLAYWRIGHT_LIVE_URL;
const SEED_PASSWORD = procEnv.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

function nodePdfBuffer(
  text = 'Bidders must hold ISO 27001 certification and USD 5 million turnover.',
): never {
  const g = globalThis as unknown as {
    Buffer: { from: (data: string, encoding: string) => { length: number; concat?: unknown } };
  };
  const safeText = text.replace(/[()\\]/g, ' ');
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${safeText}) Tj\nET\n`;
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const o of objs) {
    offsets.push(pdf.length);
    pdf += o;
  }
  const xrefPos = pdf.length;
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return g.Buffer.from(`${pdf}${xref}${trailer}`, 'latin1') as never;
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

  test('executes complete Phase 7 workflow: Two-Envelope vendor submission -> receipt -> deadline auto-close -> Cover 1 open -> COI & score -> Cover 2 unlock -> DUAL_APPROVAL award -> public notice', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ts = Date.now();
    const tenderTitle = `Phase 7 Sealed Bid Live ${ts}`;
    const rfpFile = `phase7-rfp-${ts}.pdf`;
    const c1File = `phase7-cover1-tech-${ts}.pdf`;
    const c2File = `phase7-cover2-boq-${ts}.pdf`;

    const buyerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const buyerPage = await buyerContext.newPage();

    // 1. Buyer Officer creates & publishes Two-Envelope QCBS tender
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

    await buyerPage.getByLabel(/Tender Title/i).fill(tenderTitle);
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();
    await buyerPage
      .getByLabel(/Scope of Work & Deliverables Summary/i)
      .fill('Turnkey high-voltage substation telemetry & battery microgrid control.');
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();

    await buyerPage.locator('input[type="file"]').setInputFiles({
      name: rfpFile,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });
    await expect(buyerPage.getByText(/Available/i).first()).toBeVisible({ timeout: 15000 });
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();

    const isoMinute = (hoursFromNow: number) =>
      new Date(Date.now() + hoursFromNow * 3_600_000).toISOString().slice(0, 16);
    await buyerPage.getByLabel(/Clarification Cutoff/i).fill(isoMinute(12));
    await buyerPage.getByLabel(/Submission Deadline/i).fill(isoMinute(48));
    await buyerPage.getByLabel(/Scheduled Bid Opening/i).fill(isoMinute(72));
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();

    await buyerPage.getByRole('button', { name: /^Publish Tender$/i }).click();
    await buyerPage.getByRole('button', { name: /Publish Tender v1/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/, { timeout: 10000 });

    // Resolve published tender ID from Buyer Dashboard row link
    const buyerRow = buyerPage.locator('tr', { hasText: tenderTitle }).first();
    await expect(buyerRow).toBeVisible({ timeout: 10000 });
    const rowHref = await buyerRow.locator('a[href*="/tenders/"]').first().getAttribute('href');
    const tenderIdMatch = rowHref?.match(/([0-9a-f]{8}-[0-9a-f-]{27})/i);
    expect(tenderIdMatch).toBeTruthy();
    const tenderId = tenderIdMatch![1];

    // 2. Vendor uploads Cover 1 & Cover 2 documents to MinIO & submits binding proposal + receives Receipt
    const vendorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vendorPage = await vendorContext.newPage();
    await vendorPage.goto(`${LIVE_URL}/login`);
    await vendorPage.getByLabel(/Email/i).fill('vendor@apexcleangrid.dev');
    await vendorPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await vendorPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(vendorPage).toHaveURL(/\/vendor\/dashboard/);

    await vendorPage.goto(`${LIVE_URL}/vendor/tenders/${tenderId}/proposal`);
    await vendorPage.getByRole('button', { name: /Initialize Proposal Draft/i }).click();
    await expect(vendorPage.getByText(/Cover 1 — Technical & Eligibility Envelope/i)).toBeVisible({
      timeout: 10000,
    });

    await vendorPage
      .getByLabel(/Technical Proposal Narrative/i)
      .fill('IEC 61850 compliant substation automation with redundant fiber ring.');
    await vendorPage.getByLabel(/Total Financial Quote/i).fill('1850000.00');

    const fileInputs = vendorPage.locator('input[type="file"]');
    await fileInputs.nth(0).setInputFiles({
      name: c1File,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });
    await fileInputs.nth(1).setInputFiles({
      name: c2File,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });

    await expect(vendorPage.getByText(c1File, { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(vendorPage.getByText(c2File, { exact: true })).toBeVisible({ timeout: 10000 });
    // Wait until both scans finish cleanly (2 Available badges)
    await expect(vendorPage.locator('.t-badge', { hasText: /^Available$/i })).toHaveCount(2, {
      timeout: 15000,
    });

    await vendorPage.getByRole('button', { name: /Submit Binding Proposal/i }).click();
    await vendorPage.getByRole('button', { name: /Submit Proposal Now/i }).click();
    await expect(vendorPage.getByText(/Immutable Submission Receipt/i)).toBeVisible({
      timeout: 10000,
    });
    await expect(vendorPage.getByText(/RCPT-/).first()).toBeVisible();
    await vendorContext.close();

    // 3. Advance DB deadlines into the past -> verify live Docker OutboxWorker closes PUBLISHED -> SUBMISSION_CLOSED
    execShell(
      `docker compose exec -T postgres psql -U postgres -d tenderly -c "UPDATE tenders SET clarification_deadline_utc = NOW() - INTERVAL '20 seconds', submission_deadline_utc = NOW() - INTERVAL '10 seconds', opening_scheduled_utc = NOW() - INTERVAL '5 seconds' WHERE id = '${tenderId}'::uuid;"`,
    );

    await expect
      .poll(
        async () => {
          const out = execShell(
            `docker compose exec -T postgres psql -U postgres -d tenderly -tAc "SELECT status::text FROM tenders WHERE id = '${tenderId}'::uuid;"`,
            'utf8',
          ).trim();
          return out;
        },
        { timeout: 10000 },
      )
      .toBe('SUBMISSION_CLOSED');

    // 4. Buyer Officer opens Cover 1 Technical Envelopes & assigns Dr. Marcus Chen
    await buyerPage.goto(`${LIVE_URL}/evaluations/${tenderId}`);
    await buyerPage.getByRole('button', { name: /Open Cover 1 Technical Envelopes/i }).click();
    await expect(
      buyerPage.getByText(/Cover 2 \(Financial Envelope\) Sealed & Locked/i),
    ).toBeVisible({
      timeout: 10000,
    });
    await buyerPage.getByRole('button', { name: /Assign Evaluator/i }).click();
    await expect(buyerPage.getByText(/Dr\. Marcus Chen \(ASSIGNED\)/i)).toBeVisible({
      timeout: 10000,
    });

    // 5. Evaluator hits COI Gate, clears COI, views Cover 1, and submits scores
    const evalContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const evalPage = await evalContext.newPage();
    await evalPage.goto(`${LIVE_URL}/login`);
    await evalPage.getByRole('button', { name: /Evaluator \(Dr\. Marcus Chen\)/i }).click();
    await evalPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await evalPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(evalPage).toHaveURL(/\/evaluations/);

    await evalPage.goto(`${LIVE_URL}/evaluations/${tenderId}`);
    await expect(evalPage.getByRole('heading', { name: /Conflict of Interest/i })).toBeVisible({
      timeout: 10000,
    });
    await evalPage.getByRole('button', { name: /Submit Binding Declaration/i }).click();
    await expect(evalPage.getByText(/COI Cleared/i).first()).toBeVisible({ timeout: 10000 });
    await expect(evalPage.getByText(c1File, { exact: true })).toBeVisible({ timeout: 10000 });

    await evalPage.getByRole('button', { name: /Submit Final Scores/i }).click();
    await expect(evalPage.getByText(/Final evaluation scores submitted/i)).toBeVisible({
      timeout: 10000,
    });
    await evalContext.close();

    // 6. Buyer Officer locks Technical Qualification, unlocks Cover 2, & recommends Award
    await buyerPage.reload();
    await buyerPage.getByRole('tab', { name: /Qualification & Cover 2 Unlock/i }).click();
    await buyerPage.getByRole('button', { name: /Lock Technical Qualification/i }).click();
    await expect(
      buyerPage.getByRole('button', { name: /Open Cover 2 Financial Envelopes/i }),
    ).toBeVisible({
      timeout: 10000,
    });
    await buyerPage.getByRole('button', { name: /Open Cover 2 Financial Envelopes/i }).click();
    await expect(buyerPage.getByText(/1,850,000\.00/).first()).toBeVisible({ timeout: 10000 });

    await buyerPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/award`);
    await buyerPage
      .getByLabel(/Binding Award Rationale/i)
      .fill(
        'Recommended Apex CleanGrid after full Cover 1 technical clearance and Cover 2 BOQ verification.',
      );
    await buyerPage
      .getByLabel(/Mandatory Single-Bidder Justification/i)
      .fill(
        'Sole compliant submission received; engineering estimate confirmed competitiveness within budget.',
      );
    await buyerPage.getByRole('button', { name: /Submit Award Recommendation/i }).click();
    // Self-approval blocked cleanly by DUAL_APPROVAL SoD banner
    await expect(
      buyerPage.getByText(/Second Approver Required \(Separation of Duties\)/i),
    ).toBeVisible({ timeout: 10000 });

    // 7. Distinct Buyer Org Admin approves Award
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    await adminPage.goto(`${LIVE_URL}/login`);
    await adminPage.getByLabel(/Email/i).fill('org.admin@northstar.dev');
    await adminPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await adminPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(adminPage).toHaveURL(/\/buyer\/dashboard/);

    await adminPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/award`);
    await adminPage.getByRole('button', { name: /^Approve Award$/i }).click();
    await expect(adminPage.getByText(/APPROVED by/i)).toBeVisible({ timeout: 10000 });
    await adminContext.close();

    // 8. Buyer Officer publishes Award & Anonymous Public Catalog displays Award Notice
    await buyerPage.reload();
    await buyerPage
      .getByLabel(/Public Award Notice Summary/i)
      .fill('Public Contract Award Notice issued to Apex CleanGrid Systems.');
    await buyerPage.getByRole('button', { name: /Publish Public Award Notice/i }).click();
    await buyerPage.getByRole('button', { name: /^Publish Award Notice$/i }).click();
    await expect(buyerPage.getByText(/Award: PUBLISHED/i).first()).toBeVisible({ timeout: 10000 });

    const pubContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pubPage = await pubContext.newPage();
    await pubPage.goto(`${LIVE_URL}/tenders/${tenderId}`);
    await pubPage.getByRole('tab', { name: /Award Notice/i }).click();
    await expect(pubPage.getByText(/Apex CleanGrid Systems/).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(pubPage.getByText(/Public Contract Award Notice issued/i)).toBeVisible();
    await pubContext.close();

    await buyerContext.close();
  });

  test('executes full Phase 8 AI workflow with live Python AI worker: wizard eligibility extraction -> import -> tender summary approval -> public AI card & Platform Admin telemetry', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ts = Date.now();
    const tenderTitle = `Phase 8 AI Intelligence Live ${ts}`;
    const rfpFile = `phase8-ai-rfp-${ts}.pdf`;

    const buyerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const buyerPage = await buyerContext.newPage();

    await buyerPage.goto(`${LIVE_URL}/login`);
    await buyerPage.getByRole('button', { name: /Procurement Officer \(Elena Vance\)/i }).click();
    await buyerPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await buyerPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/);

    // 1. Upload real PDF inside Create Tender Wizard -> Step 6 -> navigate back to Step 3 Eligibility
    await buyerPage
      .getByRole('button', { name: /Create Tender/i })
      .first()
      .click();
    await buyerPage.getByLabel(/Tender Title/i).fill(tenderTitle);
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 2
    await buyerPage
      .getByLabel(/Scope of Work & Deliverables Summary/i)
      .fill('Supply ISO 27001 compliant BESS hardware with minimum USD 5M annual turnover.');
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 3
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 4
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 5
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 6 Documents

    await buyerPage.locator('input[type="file"]').setInputFiles({
      name: rfpFile,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });
    await expect(buyerPage.getByText(/Available/i).first()).toBeVisible({ timeout: 15000 });

    // Jump back to Step 3 Eligibility & trigger AI Extract Criteria (processed by live Docker ai-worker)
    await buyerPage
      .getByRole('button', { name: /Eligibility/i })
      .first()
      .click();
    await buyerPage.getByRole('button', { name: /AI Extract Criteria/i }).click();
    await expect(
      buyerPage.getByRole('button', { name: /Confirm & Import Extracted Requirements/i }),
    ).toBeVisible({ timeout: 20000 });
    await buyerPage
      .getByRole('button', { name: /Confirm & Import Extracted Requirements/i })
      .click();
    await expect(buyerPage.getByText(/ELIG-AI-01/i).first()).toBeVisible({ timeout: 10000 });

    // Jump to Step 7 Deadlines & publish tender
    await buyerPage
      .getByRole('button', { name: /Deadlines/i })
      .first()
      .click();
    const isoMinute = (hoursFromNow: number) =>
      new Date(Date.now() + hoursFromNow * 3_600_000).toISOString().slice(0, 16);
    await buyerPage.getByLabel(/Clarification Cutoff/i).fill(isoMinute(12));
    await buyerPage.getByLabel(/Submission Deadline/i).fill(isoMinute(48));
    await buyerPage.getByLabel(/Scheduled Bid Opening/i).fill(isoMinute(72));
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 8 Review

    await buyerPage.getByRole('button', { name: /^Publish Tender$/i }).click();
    await buyerPage.getByRole('button', { name: /Publish Tender v1/i }).click();
    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/, { timeout: 10000 });

    const buyerRow = buyerPage.locator('tr', { hasText: tenderTitle }).first();
    const rowHref = await buyerRow.locator('a[href*="/tenders/"]').first().getAttribute('href');
    const tenderId = rowHref!.match(/([0-9a-f]{8}-[0-9a-f-]{27})/i)![1];

    // 2. Officer generates AI Tender Summary & approves it for Public Catalog
    await buyerPage.goto(`${LIVE_URL}/tenders/${tenderId}`);
    await buyerPage.getByRole('button', { name: /Generate AI Summary/i }).click();
    await expect(buyerPage.getByRole('button', { name: /Approve AI Findings/i })).toBeVisible({
      timeout: 20000,
    });
    await buyerPage.getByRole('button', { name: /Approve AI Findings/i }).click();
    await expect(buyerPage.getByText(/AI-Generated Tender Summary \(Advisory\)/i)).toBeVisible({
      timeout: 10000,
    });

    // 3. Public anonymous visitor sees Approved AI Summary on Tender Detail
    const pubContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pubPage = await pubContext.newPage();
    await pubPage.goto(`${LIVE_URL}/tenders/${tenderId}`);
    await expect(pubPage.getByText(/AI-Generated Tender Summary \(Advisory\)/i)).toBeVisible({
      timeout: 10000,
    });
    await pubContext.close();

    // 4. Platform Admin sees live AI job telemetry without private content
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    await adminPage.goto(`${LIVE_URL}/login`);
    await adminPage.getByRole('button', { name: /Platform Admin \[Blind\]/i }).click();
    await adminPage.getByLabel(/^Password/i).fill(SEED_PASSWORD);
    await adminPage.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(adminPage).toHaveURL(/\/admin/);
    await expect(adminPage.getByText(/ELIGIBILITY_EXTRACTION|TENDER_SUMMARY/i).first()).toBeVisible(
      {
        timeout: 10000,
      },
    );
    await adminContext.close();

    await buyerContext.close();
  });
});
