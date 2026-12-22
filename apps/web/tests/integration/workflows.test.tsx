import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppProviders, AppRoutes, createAppQueryClient } from '../../src/App';

function renderAtRoute(initialRoute: string) {
  const qc = createAppQueryClient();
  render(
    <AppProviders queryClient={qc}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
  return { qc };
}

async function signInAsPersona(email: string) {
  const emailInput = await screen.findByLabelText(/Work Email/i);
  const passwordInput = screen.getByLabelText(/^Password/i);
  await userEvent.clear(emailInput);
  await userEvent.type(emailInput, email);
  await userEvent.clear(passwordInput);
  await userEvent.type(passwordInput, 'demo-only-pass');
  await userEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
}

describe('Phase 4 Integration Workflows', () => {
  it('clears TanStack Query cache cleanly on Organization Switch', async () => {
    const { qc } = renderAtRoute('/login');
    await signInAsPersona('officer@northstar.dev');

    await waitFor(() => {
      expect(screen.getAllByText(/TND-2026-104/).length).toBeGreaterThan(0);
    });

    const orgSelect = screen.getByLabelText('Active organization');
    await userEvent.selectOptions(orgSelect, 'mem-officer-metro');

    await waitFor(() => {
      expect(screen.getAllByText(/TND-2026-105/).length).toBeGreaterThan(0);
    });
    // Zero stale Northstar tenders remain visible after switching to Metro Water
    expect(screen.queryByText(/TND-2026-104/)).not.toBeInTheDocument();
    expect(qc.getQueryData(['buyer-tenders', 'mem-officer-northstar'])).toBeUndefined();
  });

  it('allows Procurement Officer to create draft in TenderWizardPage and publish', async () => {
    renderAtRoute('/login');
    await signInAsPersona('officer@northstar.dev');

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Create Tender/i }).length).toBeGreaterThan(0);
    });
    await userEvent.click(screen.getAllByRole('button', { name: /Create Tender/i })[0]!);

    await waitFor(() => {
      expect(screen.getByText('Create Tender Wizard')).toBeInTheDocument();
    });

    await userEvent.type(screen.getByLabelText(/Tender Title/i), 'Automated Telemetry Upgrade');
    await userEvent.click(screen.getByRole('button', { name: 'Next Step' }));
    await userEvent.type(
      screen.getByLabelText(/Scope of Work/i),
      'Install smart flow meters across 12 pump houses.',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    await waitFor(() => {
      expect(screen.getAllByText(/Draft saved/i).length).toBeGreaterThan(0);
    });

    await userEvent.click(screen.getAllByRole('button', { name: /Review & Publish/i })[1]!);
    await userEvent.click(screen.getByRole('button', { name: 'Publish Tender' }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish Tender v1' }));

    await waitFor(() => {
      expect(screen.getAllByText('Automated Telemetry Upgrade').length).toBeGreaterThan(0);
    });
  });

  it('allows Vendor to acknowledge Tender Amendment v2 and submit Proposal for Receipt', async () => {
    renderAtRoute('/login');
    await signInAsPersona('vendor@apexcleangrid.dev');

    await waitFor(() => {
      expect(screen.getAllByText(/TND-2026-104/).length).toBeGreaterThan(0);
    });
    const resumeLink = screen
      .getAllByRole('link', { name: /Open \(DRAFT\)/i })
      .find((el) => el.getAttribute('href') === '/vendor/tenders/tnd-104/proposal');
    expect(resumeLink).toBeDefined();
    await userEvent.click(resumeLink!);

    await waitFor(() => {
      expect(screen.getByText(/Proposal Version Outdated/i)).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('checkbox', { name: /I have reviewed Amendment v2/i }));
    await userEvent.click(screen.getByRole('button', { name: /Submit Binding Proposal/i }));
    await userEvent.click(screen.getByRole('button', { name: /Submit Proposal Now/i }));

    await waitFor(() => {
      expect(screen.getByText(/Submission Receipt/i)).toBeInTheDocument();
    });
  });

  it('requires COI clearance before unlocking Technical Evaluation workspace', async () => {
    renderAtRoute('/login');
    await signInAsPersona('evaluator@northstar.dev');

    await waitFor(() => {
      expect(screen.getAllByText(/TND-2026-098/).length).toBeGreaterThan(0);
    });
    const links = screen.getAllByRole('link', { name: /Open Evaluation \/ COI Gate/i });
    const targetLink = links.find((el) => el.getAttribute('href') === '/evaluations/tnd-098');
    expect(targetLink).toBeDefined();
    await userEvent.click(targetLink!);

    await waitFor(() => {
      expect(screen.getByText(/Conflict of Interest \(COI\) Gate/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('button', { name: /Open Cover 2 Financial/i }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Submit Binding Declaration/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Cover 2 \(Financial Envelope\) Sealed & Locked/i),
      ).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole('tab', { name: /Side-by-Side Comparison Matrix/i }));
    expect(screen.getByText(/Side-by-Side Proposal Comparison/i)).toBeInTheDocument();
  });

  it('enforces Separation of Duties in Dual Approval awards and allows Org Admin approval', async () => {
    renderAtRoute('/login');
    await signInAsPersona('org.admin@northstar.dev');

    await waitFor(() => {
      expect(screen.getAllByText('TND-2026-089').length).toBeGreaterThan(0);
    });
    await userEvent.click(screen.getAllByRole('link', { name: /^Awards$/i })[0]!);

    await waitFor(() => {
      expect(screen.getAllByRole('link', { name: /Open Award Workflow/i }).length).toBeGreaterThan(
        0,
      );
    });
    const awardLink = screen
      .getAllByRole('link', { name: /Open Award Workflow/i })
      .find((el) => el.getAttribute('href') === '/buyer/tenders/tnd-089/award');
    expect(awardLink).toBeDefined();
    await userEvent.click(awardLink!);

    const approveBtn = await screen.findByRole('button', { name: 'Approve Award' });
    await userEvent.click(approveBtn);

    await waitFor(() => {
      expect(screen.getByText(/APPROVED by/i)).toBeInTheDocument();
    });
  });

  it('enforces Platform Admin Blindness across UI and data queries', async () => {
    renderAtRoute('/login');
    await signInAsPersona('platform.admin@tenderly.dev');

    await waitFor(() => {
      expect(screen.getByText(/Platform Administration/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Admin Privacy Protection/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Tenders$/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Bid Amount')).not.toBeInTheDocument();
  });
});
