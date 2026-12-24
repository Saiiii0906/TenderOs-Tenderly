import { expect, test, type Page } from '@playwright/test';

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
const CONTEXT_OPTIONS = LIVE_URL?.includes('ngrok')
  ? {
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { 'ngrok-skip-browser-warning': 'true' },
    }
  : { viewport: { width: 1440, height: 900 } };

function nodePdfBuffer(
  text = 'Bidders must hold ISO 27001 certification and INR 50 Lakh minimum turnover.',
): never {
  const g = globalThis as unknown as {
    Buffer: { from: (data: string, encoding: string) => { length: number } };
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

function isoMinute(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3600_000).toISOString().slice(0, 16);
}

async function signIn(page: Page, email: string, expectedUrl: RegExp) {
  await page.goto(`${LIVE_URL}/login`);
  await page.getByLabel(/Email/i).fill(email);
  await page.getByLabel(/^Password/i).fill(SEED_PASSWORD);
  await page.getByRole('button', { name: /^Sign In$/i }).click();
  await expect(page).toHaveURL(expectedUrl, { timeout: 15_000 });
}

test.describe('Phase 10B.2 — Live Browser Verification (http://127.0.0.1:8081)', () => {
  test.skip(!LIVE_URL, 'Set PLAYWRIGHT_LIVE_URL=http://127.0.0.1:8081 to run live browser suite');

  test('executes full procurement lifecycle, AI review, persistence on reload, permissions, theme toggle, mobile layout, and logout', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const stamp = Date.now();
    const tenderTitle = `Phase 10B2 Live Tender ${stamp}`;
    const rfpFile = `10b2-rfp-${stamp}.pdf`;
    const c1File = `10b2-c1-${stamp}.pdf`;
    const c2File = `10b2-c2-${stamp}.pdf`;

    // 1. Buyer Officer signs in via UI, creates & publishes Two-Envelope QCBS tender
    const buyerContext = await browser.newContext(CONTEXT_OPTIONS);
    const buyerPage = await buyerContext.newPage();
    await signIn(buyerPage, 'officer@northstar.dev', /\/buyer\/dashboard/);

    // Verify theme toggle persists across page reload
    const initialTheme = await buyerPage.evaluate(
      () => document.documentElement.getAttribute('data-theme') ?? 'light',
    );
    await buyerPage.getByRole('button', { name: /Switch to (dark|light) theme/i }).click();
    const toggledTheme = await buyerPage.evaluate(() =>
      document.documentElement.getAttribute('data-theme'),
    );
    expect(toggledTheme).not.toBe(initialTheme);
    await buyerPage.reload();
    await expect
      .poll(() => buyerPage.evaluate(() => document.documentElement.getAttribute('data-theme')))
      .toBe(toggledTheme);
    // Restore original theme
    await buyerPage.getByRole('button', { name: /Switch to (dark|light) theme/i }).click();

    await buyerPage
      .getByRole('button', { name: /Create Tender/i })
      .first()
      .click();
    await expect(buyerPage).toHaveURL(/\/buyer\/tenders\/new/);

    await buyerPage.getByLabel(/Tender Title/i).fill(tenderTitle);
    await buyerPage.getByRole('button', { name: /Next Step/i }).click();
    await buyerPage
      .getByLabel(/Scope of Work & Deliverables Summary/i)
      .fill('Turnkey smart grid substation telemetry and protection relay modernization.');
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 3 Eligibility
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 4 Criteria
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 5 Mode
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 6 Documents

    await buyerPage.locator('input[type="file"]').setInputFiles({
      name: rfpFile,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer(),
    });
    await expect(buyerPage.getByText(rfpFile, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(buyerPage.locator('.t-badge', { hasText: /^Available$/i }).first()).toBeVisible({
      timeout: 15_000,
    });
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 7 Deadlines

    await buyerPage.getByLabel(/Clarification Cutoff/i).fill(isoMinute(12));
    await buyerPage.getByLabel(/Submission Deadline/i).fill(isoMinute(48));
    await buyerPage.getByLabel(/Scheduled Bid Opening/i).fill(isoMinute(72));
    await buyerPage.getByRole('button', { name: /Next Step/i }).click(); // Step 8 Review

    await buyerPage.getByRole('button', { name: /^Publish Tender$/i }).click();
    await buyerPage.getByRole('button', { name: /Publish Tender v1/i }).click();

    await expect(buyerPage).toHaveURL(/\/buyer\/dashboard/, { timeout: 15_000 });
    await buyerPage.getByPlaceholder(/Search reference or title/i).fill(tenderTitle);
    const tenderLink = buyerPage.locator('a[href^="/tenders/"]').first();
    await expect(tenderLink).toBeVisible({ timeout: 10_000 });
    const tenderHref = (await tenderLink.getAttribute('href'))!;
    const tenderId = tenderHref.split('/').pop()!;
    await tenderLink.click();
    await expect(buyerPage).toHaveURL(new RegExp(`/tenders/${tenderId}$`), { timeout: 10_000 });

    // Verify persistence after reload
    await buyerPage.reload();
    await expect(buyerPage.getByRole('heading', { name: tenderTitle })).toBeVisible({
      timeout: 10_000,
    });

    // 2. Trigger live Ollama AI Summary & approve human review in browser
    await buyerPage.getByRole('button', { name: /Generate AI Summary/i }).click();
    await expect(buyerPage.getByRole('button', { name: /Approve AI Findings/i })).toBeVisible({
      timeout: 45_000,
    });
    await buyerPage.getByRole('button', { name: /Approve AI Findings/i }).click();
    await expect(
      buyerPage.getByText(/AI-Generated Tender Summary \(Advisory\)/i).first(),
    ).toBeVisible({ timeout: 10_000 });
    await buyerPage.reload();
    await expect(
      buyerPage.getByText(/AI-Generated Tender Summary \(Advisory\)/i).first(),
    ).toBeVisible({ timeout: 10_000 });

    // 3. Vendor signs in, checks RBAC guard, uploads Cover 1 & Cover 2 PDFs, submits, reloads
    const vendorContext = await browser.newContext(CONTEXT_OPTIONS);
    const vendorPage = await vendorContext.newPage();
    await signIn(vendorPage, 'vendor@apexcleangrid.dev', /\/vendor\/dashboard/);

    // Permission check: Vendor cannot access buyer workspace
    await vendorPage.goto(`${LIVE_URL}/buyer/dashboard`);
    await expect(vendorPage).not.toHaveURL(/\/buyer\/dashboard/, { timeout: 10_000 });

    await vendorPage.goto(`${LIVE_URL}/vendor/tenders/${tenderId}/proposal`);
    await vendorPage.getByRole('button', { name: /Initialize Proposal Draft/i }).click();
    await expect(vendorPage.getByText(/Cover 1 — Technical & Eligibility Envelope/i)).toBeVisible({
      timeout: 10_000,
    });

    await vendorPage
      .getByLabel(/Technical Proposal Narrative/i)
      .fill('IEC 61850 Edition 2 substation telemetry architecture with redundant fiber ring.');
    await vendorPage.getByLabel(/Total Financial Quote/i).fill('1850000.00');

    const fileInputs = vendorPage.locator('input[type="file"]');
    await fileInputs.nth(0).setInputFiles({
      name: c1File,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer('Technical proposal with ISO 27001 certification.'),
    });
    await fileInputs.nth(1).setInputFiles({
      name: c2File,
      mimeType: 'application/pdf',
      buffer: nodePdfBuffer('Financial BOQ total INR 18,50,000.00.'),
    });

    await expect(vendorPage.getByText(c1File, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(vendorPage.getByText(c2File, { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(vendorPage.locator('.t-badge', { hasText: /^Available$/i })).toHaveCount(2, {
      timeout: 20_000,
    });

    await vendorPage.getByRole('button', { name: /Submit Binding Proposal/i }).click();
    await vendorPage.getByRole('button', { name: /Submit Proposal Now/i }).click();
    await expect(vendorPage.getByText(/Immutable Submission Receipt/i)).toBeVisible({
      timeout: 10_000,
    });
    await expect(vendorPage.getByText(/RCPT-/).first()).toBeVisible();

    // Persistence after reload
    await vendorPage.reload();
    await expect(vendorPage.getByText(/Immutable Submission Receipt/i)).toBeVisible({
      timeout: 10_000,
    });
    await vendorContext.close();

    // 4. Advance deadlines in Postgres and verify live OutboxWorker closes PUBLISHED -> SUBMISSION_CLOSED
    execShell(
      `docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' << 'SQL'\nUPDATE tenders SET clarification_deadline_utc = NOW() - INTERVAL '20 seconds', submission_deadline_utc = NOW() - INTERVAL '10 seconds', opening_scheduled_utc = NOW() - INTERVAL '5 seconds' WHERE id = '${tenderId}'::uuid;\nSQL`,
    );

    await expect
      .poll(
        () =>
          execShell(
            `docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT status::text FROM tenders WHERE id = '"'"'${tenderId}'"'"'::uuid;"'`,
            'utf8',
          ).trim(),
        { timeout: 15_000 },
      )
      .toBe('SUBMISSION_CLOSED');

    // 5. Buyer opens Cover 1 Technical Envelopes & assigns Dr. Marcus Chen
    await buyerPage.goto(`${LIVE_URL}/evaluations/${tenderId}`);
    await buyerPage.getByRole('button', { name: /Open Cover 1 Technical Envelopes/i }).click();
    await expect(
      buyerPage.getByText(/Cover 2 \(Financial Envelope\) Sealed & Locked/i),
    ).toBeVisible({ timeout: 10_000 });
    await buyerPage.getByRole('button', { name: /Assign Evaluator/i }).click();
    await expect(buyerPage.getByText(/Dr\. Marcus Chen \(ASSIGNED\)/i)).toBeVisible({
      timeout: 10_000,
    });

    // 6. Evaluator clears COI, scores Cover 1, waits for Cover 2 unlock, scores Cover 2, reloads
    const evalContext = await browser.newContext(CONTEXT_OPTIONS);
    const evalPage = await evalContext.newPage();
    await signIn(evalPage, 'evaluator@northstar.dev', /\/evaluations/);

    await evalPage.goto(`${LIVE_URL}/evaluations/${tenderId}`);
    await expect(evalPage.getByRole('heading', { name: /Conflict of Interest/i })).toBeVisible({
      timeout: 10_000,
    });
    await evalPage.getByRole('button', { name: /Submit Binding Declaration/i }).click();
    await expect(evalPage.getByText(/COI Cleared/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(evalPage.getByText(c1File, { exact: true })).toBeVisible({ timeout: 10_000 });

    await evalPage.getByRole('button', { name: /Submit Final Scores/i }).click();
    await expect(evalPage.getByText(/Final evaluation scores submitted/i)).toBeVisible({
      timeout: 10_000,
    });

    // 7. Buyer locks Technical Qualification & opens Cover 2 Financial Envelopes
    await buyerPage.reload();
    await buyerPage.getByRole('tab', { name: /Qualification & Cover 2 Unlock/i }).click();
    await buyerPage.getByRole('button', { name: /Lock Technical Qualification/i }).click();
    await expect(
      buyerPage.getByRole('button', { name: /Open Cover 2 Financial Envelopes/i }),
    ).toBeVisible({ timeout: 10_000 });
    await buyerPage.getByRole('button', { name: /Open Cover 2 Financial Envelopes/i }).click();
    await expect(buyerPage.getByText(/18,50,000\.00|1,850,000\.00/).first()).toBeVisible({
      timeout: 10_000,
    });

    // Evaluator reloads after Cover 2 unlock & verifies Cover 2 Financial quote in Comparison Matrix
    await evalPage.reload();
    await evalPage.getByRole('tab', { name: /Side-by-Side Comparison Matrix/i }).click();
    await expect(evalPage.getByText(/18,50,000\.00|1,850,000\.00/).first()).toBeVisible({
      timeout: 10_000,
    });
    await evalContext.close();

    // 8. Buyer Officer recommends Award -> SoD -> Org Admin approves -> Officer publishes
    await buyerPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/award`);
    await buyerPage
      .getByLabel(/Binding Award Rationale/i)
      .fill('Recommended Apex CleanGrid after Cover 1 technical clearance and Cover 2 BOQ review.');
    await buyerPage
      .getByLabel(/Mandatory Single-Bidder Justification/i)
      .fill('Sole compliant bid received; engineering estimate confirmed competitiveness.');
    await buyerPage.getByRole('button', { name: /Submit Award Recommendation/i }).click();
    await expect(
      buyerPage.getByText(/Second Approver Required \(Separation of Duties\)/i),
    ).toBeVisible({ timeout: 10_000 });

    const adminContext = await browser.newContext(CONTEXT_OPTIONS);
    const adminPage = await adminContext.newPage();
    await signIn(adminPage, 'org.admin@northstar.dev', /\/buyer\/dashboard/);
    await adminPage.goto(`${LIVE_URL}/buyer/tenders/${tenderId}/award`);
    await adminPage.getByRole('button', { name: /^Approve Award$/i }).click();
    await expect(adminPage.getByText(/APPROVED by/i)).toBeVisible({ timeout: 10_000 });
    await adminContext.close();

    await buyerPage.reload();
    await buyerPage
      .getByLabel(/Public Award Notice Summary/i)
      .fill('Public Contract Award Notice issued to Apex CleanGrid Systems.');
    await buyerPage.getByRole('button', { name: /Publish Public Award Notice/i }).click();
    await buyerPage.getByRole('button', { name: /^Publish Award Notice$/i }).click();
    await expect(buyerPage.getByText(/Award: PUBLISHED/i).first()).toBeVisible({ timeout: 10_000 });

    // Public Award Notice persists after reload
    const pubContext = await browser.newContext(CONTEXT_OPTIONS);
    const pubPage = await pubContext.newPage();
    await pubPage.goto(`${LIVE_URL}/tenders/${tenderId}`);
    await pubPage.getByRole('tab', { name: /Award Notice/i }).click();
    await expect(pubPage.getByText(/Apex CleanGrid Systems/).first()).toBeVisible({
      timeout: 10_000,
    });
    await pubPage.reload();
    await pubPage.getByRole('tab', { name: /Award Notice/i }).click();
    await expect(pubPage.getByText(/Public Contract Award Notice issued/i)).toBeVisible({
      timeout: 10_000,
    });

    // 9. Mobile layout responsiveness check (390x844) on public & buyer routes
    await pubPage.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/', '/tenders', '/login']) {
      await pubPage.goto(`${LIVE_URL}${path}`);
      const overflow = await pubPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(2);
    }
    await pubContext.close();

    await buyerPage.setViewportSize({ width: 390, height: 844 });
    await buyerPage.goto(`${LIVE_URL}/buyer/dashboard`);
    const buyerOverflow = await buyerPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(buyerOverflow).toBeLessThanOrEqual(2);

    // 10. Authenticated UI Sign Out invalidates session
    await buyerPage.setViewportSize({ width: 1440, height: 900 });
    await buyerPage.getByRole('button', { name: /Elena Vance/i }).click();
    await buyerPage.getByRole('menuitem', { name: /Sign Out/i }).click();
    await expect(buyerPage).toHaveURL(/\/login/, { timeout: 10_000 });
    await buyerPage.goto(`${LIVE_URL}/buyer/dashboard`);
    await expect(buyerPage).toHaveURL(/\/login/, { timeout: 10_000 });

    await buyerContext.close();
  });
});
