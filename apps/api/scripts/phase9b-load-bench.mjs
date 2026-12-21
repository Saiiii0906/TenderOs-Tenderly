#!/usr/bin/env node
/**
 * Phase 9B Synthetic Load & Latency Benchmark
 * Runs against local Docker stack (AI_MODE=mock) using synthetic accounts only.
 */
import assert from 'node:assert/strict';

const BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3000/api/v1';
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

function summarize(name, latenciesMs, totalMs, errors) {
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const mean = sorted.length
    ? Number((sorted.reduce((acc, v) => acc + v, 0) / sorted.length).toFixed(2))
    : 0;
  const rps = totalMs > 0 ? Number(((sorted.length / totalMs) * 1000).toFixed(2)) : 0;
  return {
    workload: name,
    requests: sorted.length,
    errors,
    totalMs: Number(totalMs.toFixed(1)),
    throughputRps: rps,
    minMs: sorted[0] ? Number(sorted[0].toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    meanMs: mean,
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
  };
}

function extractCookies(headers) {
  const setCookies = headers.getSetCookie ? headers.getSetCookie() : [];
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  const csrfPair = setCookies.find((c) => c.startsWith('tenderly_csrf='));
  const csrf = csrfPair ? csrfPair.split(';')[0].split('=')[1] : '';
  return { cookieHeader, csrf };
}

async function login(email) {
  const res = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: SEED_PASSWORD }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.status}`);
  const auth = extractCookies(res.headers);
  const body = await res.json();
  return { ...auth, body };
}

async function runPool(count, concurrency, fn) {
  const latencies = [];
  let errors = 0;
  let nextIdx = 0;
  const t0 = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= count) return;
      const start = performance.now();
      try {
        await fn(idx);
      } catch {
        errors += 1;
      } finally {
        latencies.push(performance.now() - start);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { latencies, errors, totalMs: performance.now() - t0 };
}

async function main() {
  // 1. Catalog Search Load Test (100 requests at concurrency 20, within 120/min IP throttler)
  const catStats = await runPool(100, 20, async (i) => {
    const q = i % 2 === 0 ? 'BESS' : 'Transit';
    const res = await fetch(`${BASE_URL}/tenders?q=${q}&status=PUBLISHED&page=1&limit=10`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();
  });

  // 2. Officer setup for Submission & AI Queue burst tests
  const officer = await login('officer@northstar.dev');
  const vendor = await login('vendor@apexcleangrid.dev');

  // Upload & scan 1 clean RFP + 1 clean Vendor Tech PDF
  async function uploadCleanPdf(auth, scope, name) {
    const pdf = Buffer.from(`%PDF-1.4\n% Benchmark ${name} ISO 27001 USD 5M turnover\n`, 'utf8');
    const reqUp = await fetch(`${BASE_URL}/documents/upload-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookieHeader,
        'X-CSRF-Token': auth.csrf,
      },
      body: JSON.stringify({
        originalFilename: name,
        declaredMime: 'application/pdf',
        byteSize: pdf.length,
        visibilityScope: scope,
      }),
    });
    assert.equal(reqUp.status, 201);
    const upJson = await reqUp.json();
    const putRes = await fetch(upJson.presignedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdf,
    });
    assert.equal(putRes.ok, true);
    const conf = await fetch(`${BASE_URL}/documents/${upJson.file.id}/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookieHeader,
        'X-CSRF-Token': auth.csrf,
      },
      body: '{}',
    });
    assert.equal(conf.status, 202);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const st = await fetch(`${BASE_URL}/documents/${upJson.file.id}/status`, {
        headers: { Cookie: auth.cookieHeader },
      });
      const stJson = await st.json();
      if (stJson.status === 'AVAILABLE') return upJson.file.id;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timed out scanning ${name}`);
  }

  const rfpId = await uploadCleanPdf(officer, 'PUBLIC_TENDER', 'bench-rfp.pdf');
  const techId = await uploadCleanPdf(vendor, 'PROPOSAL_COVER_1', 'bench-combined.pdf');

  // Create & publish 10 synthetic tenders for concurrent submission burst (1 per tender for same vendor)
  const now = Date.now();
  const tenderIds = [];
  for (let i = 0; i < 10; i += 1) {
    const createRes = await fetch(`${BASE_URL}/tenders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: officer.cookieHeader,
        'X-CSRF-Token': officer.csrf,
      },
      body: JSON.stringify({
        title: `Phase 9B Benchmark Tender ${i}-${now}`,
        category: 'IT & Cybersecurity',
        envelopeMode: 'SINGLE',
        awardMethod: 'L1',
        estimatedValue: '250000.00',
        currency: 'USD',
        scopeSummary: 'Synthetic load benchmark tender.',
        clarificationDeadlineUtc: new Date(now + 24 * 3600_000).toISOString(),
        submissionDeadlineUtc: new Date(now + 72 * 3600_000).toISOString(),
        openingScheduledUtc: new Date(now + 73 * 3600_000).toISOString(),
        requirements: [
          {
            code: 'REQ-1',
            category: 'CERTIFICATION',
            title: 'ISO 27001',
            mandatory: true,
            confirmationStatus: 'HUMAN_CONFIRMED',
          },
        ],
        criteria: [
          {
            code: 'FIN-1',
            category: 'FINANCIAL',
            title: 'Lowest Evaluated Cost',
            weight: '100',
            maxScore: '100',
          },
        ],
        documentIds: [rfpId],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const pub = await fetch(`${BASE_URL}/tenders/${created.id}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: officer.cookieHeader,
        'X-CSRF-Token': officer.csrf,
      },
      body: '{}',
    });
    assert.equal(pub.status, 200);
    tenderIds.push(created.id);
  }

  // 3. Proposal Draft + Binding Submission Load Test (10 concurrent vendor submissions across 10 tenders)
  const subStats = await runPool(tenderIds.length, 10, async (i) => {
    const tid = tenderIds[i];
    const draftRes = await fetch(`${BASE_URL}/tenders/${tid}/proposals`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: vendor.cookieHeader,
        'X-CSRF-Token': vendor.csrf,
      },
      body: JSON.stringify({ acknowledgedTenderVersion: 1 }),
    });
    if (draftRes.status !== 201) throw new Error(`Draft ${draftRes.status}`);
    const draft = await draftRes.json();

    const upd = await fetch(`${BASE_URL}/tenders/${tid}/proposals/${draft.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: vendor.cookieHeader,
        'X-CSRF-Token': vendor.csrf,
      },
      body: JSON.stringify({
        acknowledgedTenderVersion: 1,
        lockVersion: draft.lockVersion,
        cover1FileIds: [techId],
        cover2FileIds: [],
        financialTotal: '185000.00',
        currency: 'USD',
      }),
    });
    if (!upd.ok) throw new Error(`Update ${upd.status}`);
    await upd.json();

    const sub = await fetch(`${BASE_URL}/tenders/${tid}/proposals/${draft.id}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: vendor.cookieHeader,
        'X-CSRF-Token': vendor.csrf,
        'Idempotency-Key': `bench-sub-${tid}-${now}`,
      },
      body: JSON.stringify({
        acknowledgedTenderVersion: 1,
      }),
    });
    if (sub.status !== 201 && sub.status !== 200) throw new Error(`Submit ${sub.status}`);
  });

  // 4. AI Job Queue Burst (10 concurrent unique TENDER_SUMMARY requests + wait for live Python worker)
  const aiJobIds = [];
  const aiQueueStats = await runPool(tenderIds.length, 10, async (i) => {
    const tid = tenderIds[i];
    const res = await fetch(`${BASE_URL}/ai/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: officer.cookieHeader,
        'X-CSRF-Token': officer.csrf,
        'Idempotency-Key': `bench-ai-${tid}-${now}`,
      },
      body: JSON.stringify({
        jobType: 'TENDER_SUMMARY',
        tenderId: tid,
        tenderVersionNumber: 1,
      }),
    });
    if (res.status !== 202) throw new Error(`AI queue ${res.status}`);
    const job = await res.json();
    aiJobIds.push(job.id);
  });

  const drainStart = performance.now();
  const drainDeadline = drainStart + 30_000;
  const pending = new Set(aiJobIds);
  const failedJobs = [];
  while (pending.size > 0 && performance.now() < drainDeadline) {
    for (const jid of [...pending]) {
      const remainingMs = drainDeadline - performance.now();
      if (remainingMs <= 0) break;
      try {
        const r = await fetch(`${BASE_URL}/ai/jobs/${jid}`, {
          headers: { Cookie: officer.cookieHeader },
          signal: AbortSignal.timeout(Math.max(50, Math.floor(remainingMs))),
        });
        if (r.ok) {
          const j = await r.json();
          if (j.status === 'NEEDS_REVIEW' || j.status === 'COMPLETED') {
            pending.delete(jid);
          } else if (j.status === 'FAILED') {
            failedJobs.push(jid);
            pending.delete(jid);
          }
        }
      } catch {
        // Timed out or aborted at drain deadline; job remains in `pending`
      }
    }
    if (pending.size > 0 && performance.now() < drainDeadline) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  const drainMs = Number((performance.now() - drainStart).toFixed(1));

  console.log(
    JSON.stringify(
      {
        catalogSearch: summarize(
          'Catalog Search (GET /tenders)',
          catStats.latencies,
          catStats.totalMs,
          catStats.errors,
        ),
        proposalSubmitFlow: summarize(
          'Proposal Draft+Update+Submit',
          subStats.latencies,
          subStats.totalMs,
          subStats.errors,
        ),
        aiJobQueueEnqueue: summarize(
          'AI Job Enqueue (POST /ai/jobs)',
          aiQueueStats.latencies,
          aiQueueStats.totalMs,
          aiQueueStats.errors,
        ),
        aiWorkerDrain: {
          jobsQueued: aiJobIds.length,
          jobsDrained: aiJobIds.length - pending.size,
          failedJobs: failedJobs.length,
          totalDrainMs: drainMs,
        },
      },
      null,
      2,
    ),
  );
  assert.equal(catStats.errors, 0);
  assert.equal(subStats.errors, 0);
  assert.equal(aiQueueStats.errors, 0);
  assert.equal(pending.size, 0);
  assert.equal(failedJobs.length, 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
