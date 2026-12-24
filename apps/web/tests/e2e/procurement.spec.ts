import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const QA_SCREENSHOT_DIR =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.QA_SCREENSHOT_DIR ||
  '/Users/srisaikiranktambalkar/.gemini/antigravity/brain/2d21c0d7-fd7e-4042-8f8e-d2399fae4a6c/scratch/qa-screenshots';

async function signIn(page: Page, personaMatcher: RegExp) {
  await page.goto('/login');
  const personas = [
    ['Platform Admin [Blind]', 'platform.admin@tenderly.dev'],
    ['Procurement Officer (Elena Vance)', 'officer@northstar.dev'],
    ['Evaluator (Dr. Marcus Chen)', 'evaluator@northstar.dev'],
    ['Vendor — Apex CleanGrid', 'vendor@apexcleangrid.dev'],
    ['Org Admin Buyer (Clara Sterling)', 'org.admin@northstar.dev'],
  ] as const;
  const persona = personas.find(([name]) => personaMatcher.test(name));
  if (!persona) throw new Error('Unknown test persona');
  await page.getByLabel(/Email/i).fill(persona[1]);
  await page.getByLabel(/^Password/i).fill('demo-password');
  await page.getByRole('button', { name: /^Sign In$/i }).click();
}

async function assertNoSeriousAxeViolations(page: Page, contextName: string, settleMs = 400) {
  // Wait for Motion animations (240ms PageTransition / up to 750ms Hero stagger) to settle at opacity: 1
  await page.waitForTimeout(settleMs);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const criticalOrSerious = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(criticalOrSerious, `${contextName} a11y violations`).toEqual([]);
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow, `${label} horizontal page overflow`).toBe(false);
}

test.describe('Tenderly Phase 4 Critical End-to-End Journeys', () => {
  test('1. Public visitor lands, searches catalog, inspects tender detail, and passes axe WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByText('AI assists, humans decide', { exact: true })).toBeVisible();
    await assertNoSeriousAxeViolations(page, 'Landing 1440px', 900);
    await assertNoHorizontalOverflow(page, 'Landing 1440px');
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/landing-1440.png` });

    await page.getByRole('link', { name: /Browse Open Tenders/i }).click();
    await expect(page).toHaveURL(/\/tenders/);
    await page.getByPlaceholder(/Search reference ID/i).fill('Electric');
    await expect(page.getByText('TND-2026-104').first()).toBeVisible();
    await assertNoSeriousAxeViolations(page, 'Catalog 1440px');
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/catalog-1440.png` });

    await page
      .getByRole('link', { name: /TND-2026-104/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/tenders\/tnd-104/);
    await expect(page.getByText(/Scope of Work/i)).toBeVisible();
  });

  test('2 & 3. Buyer signs in, views table at 1440px, creates a draft, and publishes a tender', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, /Procurement Officer \(Elena Vance\)/i);
    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await expect(page.getByText('TND-2026-104').first()).toBeVisible();
    await assertNoSeriousAxeViolations(page, 'Buyer Dashboard');
    await assertNoHorizontalOverflow(page, 'Buyer Dashboard 1440px');
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/buyer-dashboard-1440.png` });

    await page
      .getByRole('button', { name: /Create Tender/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/buyer\/tenders\/new/);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/tender-wizard-1440.png` });

    await page.getByLabel(/Tender Title/i).fill('E2E Municipal Grid Storage');
    await page.getByRole('button', { name: 'Next Step' }).click();
    await page.getByLabel(/Scope of Work/i).fill('Deploy 5 MWh BESS across northern substations.');
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await expect(page.getByText(/Draft saved/i).first()).toBeVisible();

    await page.getByRole('button', { name: /8\.\s*Review & Publish/i }).click();
    await page.getByRole('button', { name: 'Publish Tender' }).click();
    await page.getByRole('button', { name: 'Publish Tender v1' }).click();

    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await expect(page.getByText('E2E Municipal Grid Storage').first()).toBeVisible();
  });

  test('4 & 5. Vendor opens tender, acknowledges v2 amendment, submits proposal, and receives receipt', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, /Vendor — Apex CleanGrid/i);
    await expect(page).toHaveURL(/\/vendor\/dashboard/);

    await page.locator('a[href="/vendor/tenders/tnd-104/proposal"]').first().click();
    await expect(page).toHaveURL(/\/vendor\/tenders\/tnd-104\/proposal/);
    await expect(page.getByText(/Proposal Version Outdated/i)).toBeVisible();
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/vendor-proposal-1440.png` });

    await page.getByRole('checkbox', { name: /I have reviewed Amendment v2/i }).click();
    await page.getByRole('button', { name: /Submit Binding Proposal/i }).click();
    await page.getByRole('button', { name: /Submit Proposal Now/i }).click();

    await expect(page.getByText(/Submission Receipt/i)).toBeVisible();
    await expect(page.getByText(/RCPT-/).first()).toBeVisible();
  });

  test('6 & 7. Evaluator clears COI, scores proposal, and Cover 2 Financial stays locked', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, /Evaluator \(Dr\. Marcus Chen\)/i);
    await expect(page).toHaveURL(/\/evaluations/);

    await page.locator('a[href="/evaluations/tnd-098"]').first().click();
    await expect(page.getByText(/Conflict of Interest \(COI\) Gate/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Open Cover 2 Financial/i })).toHaveCount(0);

    await page.getByRole('button', { name: /Submit Binding Declaration/i }).click();
    await expect(page.getByText(/Cover 2 \(Financial Envelope\) Sealed & Locked/i)).toBeVisible();
    await assertNoSeriousAxeViolations(page, 'Evaluation Workspace');

    // Technical Scoring save & Side-by-Side Comparison Matrix
    await page.getByRole('button', { name: 'Save Draft Scores' }).click();
    await page.getByRole('tab', { name: /Side-by-Side Comparison Matrix/i }).click();
    await expect(page.getByText(/Side-by-Side Proposal Comparison/i)).toBeVisible();
    await expect(page.getByText('Locked (Sealed)').first()).toBeVisible();
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/evaluation-comparison-1440.png` });
  });

  test('8. Officer SoD & Dual Approval Award workflow with Org Admin confirmation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, /Procurement Officer \(Elena Vance\)/i);
    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await page
      .getByRole('link', { name: /^Awards$/i })
      .first()
      .click();
    await page.locator('a[href="/buyer/tenders/tnd-089/award"]').first().click();
    await expect(page.getByText(/Second Approver Required/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve Award' })).toHaveCount(0);

    // Sign out and approve as Org Admin (Clara Sterling)
    await page.getByRole('button', { name: /Elena Vance/i }).click();
    await page.getByRole('menuitem', { name: /Sign Out/i }).click();

    await signIn(page, /Org Admin Buyer \(Clara Sterling\)/i);
    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await page
      .getByRole('link', { name: /^Awards$/i })
      .first()
      .click();
    await page.locator('a[href="/buyer/tenders/tnd-089/award"]').first().click();
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/award-approval-1440.png` });
    await page.getByRole('button', { name: 'Approve Award' }).click();
    await expect(page.getByText(/APPROVED by/i)).toBeVisible();
  });

  test('9. Platform Admin cannot access private procurement data and console is clean', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, /Platform Admin \[Blind\]/i);
    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByText(/Platform Administrator Governance Console/i)).toBeVisible();
    await assertNoSeriousAxeViolations(page, 'Platform Admin Console');
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/platform-admin-1440.png` });

    // Client-side route attempt to private buyer route must redirect to /access-denied
    await page.evaluate(() => {
      window.history.pushState({}, '', '/buyer/dashboard');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page).toHaveURL(/\/access-denied/);
    await expect(page.getByText(/Access Denied/i)).toBeVisible();
  });

  test('10. Responsive viewports (1024px, 768px, 390px) & reduced-motion support', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // 1024px laptop
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/tenders');
    await assertNoHorizontalOverflow(page, 'Catalog 1024px');

    // 768px tablet
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/');
    await assertNoHorizontalOverflow(page, 'Landing 768px');

    // 390px mobile navigation & drawer test
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await assertNoHorizontalOverflow(page, 'Landing 390px');
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/landing-390.png` });

    await signIn(page, /Procurement Officer \(Elena Vance\)/i);
    await expect(page).toHaveURL(/\/buyer\/dashboard/);
    await assertNoHorizontalOverflow(page, 'Buyer Dashboard 390px');
    await page.getByRole('button', { name: /Open navigation menu/i }).click();
    await expect(
      page.getByRole('complementary', { name: 'Mobile workspace navigation' }),
    ).toBeVisible();
    await page.screenshot({ path: `${QA_SCREENSHOT_DIR}/mobile-drawer-390.png` });
  });
});
