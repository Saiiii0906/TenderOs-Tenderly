from __future__ import annotations

import hashlib
import io
import os
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import psycopg
from psycopg.rows import dict_row
from pypdf import PdfReader

from app.config import Settings
from app.openai_client import TransientAiError
from app.worker import AiWorkerService

TEST_DB_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public",
)


def make_text_pdf(text: str) -> bytes:
    stream = f"BT\n/F1 12 Tf\n72 720 Td\n({text}) Tj\nET\n".encode("latin1")
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("latin1") + stream + b"endstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    pdf = b"%PDF-1.4\n"
    offsets: list[int] = []
    for o in objs:
        offsets.append(len(pdf))
        pdf += o
    xref_pos = len(pdf)
    xref = f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("latin1")
    for off in offsets:
        xref += f"{off:010d} 00000 n \n".encode("latin1")
    trailer = f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF".encode("latin1")
    data = pdf + xref + trailer
    assert text[:12] in (PdfReader(io.BytesIO(data)).pages[0].extract_text() or "")
    return data


def test_postgres_worker_lease_recovery_retries_and_s3_execution() -> None:
    settings = Settings(
        ENV="test",
        DATABASE_URL=TEST_DB_URL,
        S3_ENDPOINT="http://127.0.0.1:9000",
        S3_BUCKET="tenderly-documents",
        S3_ACCESS_KEY_ID="minioadmin",
        S3_SECRET_ACCESS_KEY="minioadmin123",
        AI_MODE="mock",
        WORKER_ENABLED=False,
    )
    worker = AiWorkerService(settings)

    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    mem_id = str(uuid.uuid4())
    tender_id = str(uuid.uuid4())
    ver_id = str(uuid.uuid4())
    file_id = str(uuid.uuid4())
    job_id = str(uuid.uuid4())
    s3_key = f"clean/{org_id}/{file_id}/rfp-test.pdf"
    pdf_bytes = make_text_pdf("Bidders must hold ISO 27001 certification and USD 5 million turnover.")

    try:
        worker._s3.head_bucket(Bucket=settings.s3_bucket)
    except Exception:
        worker._s3.create_bucket(Bucket=settings.s3_bucket)
    worker._s3.put_object(Bucket=settings.s3_bucket, Key=s3_key, Body=pdf_bytes, ContentType="application/pdf")

    with psycopg.connect(settings.psycopg_dsn, row_factory=dict_row) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """
                    TRUNCATE TABLE
                      ai_evidences, ai_results, ai_jobs,
                      tender_documents, tender_versions, tenders,
                      stored_files, role_assignments, memberships, organizations, users
                    RESTART IDENTITY CASCADE
                    """
                )
                cur.execute(
                    """
                    INSERT INTO organizations (id, name, org_type, status, registration_number, country_code, updated_at)
                    VALUES (%s, 'Test Buyer AI Org', 'BUYER', 'ACTIVE', %s, 'US', now())
                    """,
                    (org_id, f"REG-{uuid.uuid4().hex[:8]}"),
                )
                cur.execute(
                    """
                    INSERT INTO users (id, email, full_name, password_hash, status, updated_at)
                    VALUES (%s, %s, 'Officer AI', 'hash', 'ACTIVE', now())
                    """,
                    (user_id, f"ai-{uuid.uuid4().hex[:8]}@test.dev"),
                )
                cur.execute(
                    "INSERT INTO memberships (id, user_id, organization_id, status) VALUES (%s, %s, %s, 'ACTIVE')",
                    (mem_id, user_id, org_id),
                )
                cur.execute(
                    """
                    INSERT INTO role_assignments (id, membership_id, role, active, assigned_by_user_id)
                    VALUES (%s, %s, 'PROCUREMENT_OFFICER', true, %s)
                    """,
                    (str(uuid.uuid4()), mem_id, user_id),
                )
                now = datetime.now(UTC)
                cur.execute(
                    """
                    INSERT INTO tenders (
                      id, buyer_org_id, created_by_user_id, reference_code, title, category,
                      status, envelope_mode, award_method, current_version,
                      clarification_deadline_utc, submission_deadline_utc, opening_scheduled_utc, updated_at
                    ) VALUES (
                      %s, %s, %s, %s, 'AI Integration Test Tender', 'IT & Cybersecurity',
                      'DRAFT', 'TWO_ENVELOPE', 'QCBS', 0, %s, %s, %s, now()
                    )
                    """,
                    (
                        tender_id,
                        org_id,
                        user_id,
                        f"TND-AI-{uuid.uuid4().hex[:6]}",
                        now + timedelta(hours=12),
                        now + timedelta(hours=24),
                        now + timedelta(hours=25),
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO tender_versions (
                      id, tender_id, version_number, title, scope_summary,
                      clarification_deadline_utc, submission_deadline_utc, opening_scheduled_utc,
                      snapshot_hash, published_by_user_id
                    ) VALUES (%s, %s, 0, 'AI Integration Test Tender', 'Scope summary', %s, %s, %s, %s, %s)
                    """,
                    (
                        ver_id,
                        tender_id,
                        now + timedelta(hours=12),
                        now + timedelta(hours=24),
                        now + timedelta(hours=25),
                        hashlib.sha256(ver_id.encode()).hexdigest(),
                        user_id,
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO stored_files (
                      id, organization_id, uploaded_by_user_id, s3_bucket, s3_key,
                      original_filename, declared_mime, detected_mime, byte_size, status, visibility_scope, sha256_checksum
                    ) VALUES (
                      %s, %s, %s, %s, %s,
                      'rfp-test.pdf', 'application/pdf', 'application/pdf', %s, 'AVAILABLE', 'PUBLIC_TENDER', %s
                    )
                    """,
                    (
                        file_id,
                        org_id,
                        user_id,
                        settings.s3_bucket,
                        s3_key,
                        len(pdf_bytes),
                        hashlib.sha256(pdf_bytes).hexdigest(),
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO tender_documents (id, tender_version_id, stored_file_id, doc_role, display_order, is_public)
                    VALUES (%s, %s, %s, 'MAIN_RFP', 0, true)
                    """,
                    (str(uuid.uuid4()), ver_id, file_id),
                )
                # Simulate an expired crashed worker lease (status=PROCESSING, locked_until in past)
                cur.execute(
                    """
                    INSERT INTO ai_jobs (
                      id, organization_id, tender_id, tender_version_id, requested_by_user_id,
                      job_type, status, prompt_version, model_name, idempotency_key,
                      attempts, max_attempts, locked_by, locked_until
                    ) VALUES (
                      %s, %s, %s, %s, %s,
                      'ELIGIBILITY_EXTRACTION', 'PROCESSING', 'eligibility-v1', 'gpt-4o-2024-08-06', 'db-int-key-1',
                      0, 2, 'dead-worker', now() - interval '10 minutes'
                    )
                    """,
                    (job_id, org_id, tender_id, ver_id, user_id),
                )

    # 1. Transient failure reschedules with backoff (`status = QUEUED`, `attempts = 1`, `next_retry_at > now`)
    with patch.object(
        worker.ai_client,
        "run_structured",
        side_effect=TransientAiError("RATE_LIMIT", "429 upstream"),
    ):
        assert worker.process_next_batch() == 1

    with psycopg.connect(settings.psycopg_dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT status::text, attempts, error_code, next_retry_at,
                       clock_timestamp() AS db_now, locked_by
                FROM ai_jobs WHERE id = %s
                """,
                (job_id,),
            )
            row = cur.fetchone()
            assert row is not None
            assert row["status"] == "QUEUED"
            assert row["attempts"] == 1
            assert row["error_code"] == "RATE_LIMIT"
            assert row["next_retry_at"] > row["db_now"]
            # Must NOT claim before backoff elapses
            assert worker.process_next_batch() == 0
            # Verify stale attempt claim_token cannot overwrite a reclaimed job
            worker._handle_failure(job_id, "stale-worker:token", "STALE", "should ignore", retryable=False)
            cur.execute("SELECT status::text FROM ai_jobs WHERE id = %s", (job_id,))
            after_stale = cur.fetchone()
            assert after_stale is not None
            assert after_stale["status"] == "QUEUED"
            # Bring next_retry_at to past so retry claim executes immediately
            cur.execute("UPDATE ai_jobs SET next_retry_at = now() - interval '1 second' WHERE id = %s", (job_id,))
            conn.commit()

    # 2. Retry succeeds with real MinIO PDF extraction -> NEEDS_REVIEW + persisted AiResult & AiEvidence
    assert worker.process_next_batch() == 1

    with psycopg.connect(settings.psycopg_dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT status::text, attempts, token_input, token_output FROM ai_jobs WHERE id = %s", (job_id,))
            job_row = cur.fetchone()
            assert job_row is not None
            assert job_row["status"] == "NEEDS_REVIEW"
            assert job_row["attempts"] == 2
            assert job_row["token_input"] > 0

            cur.execute("SELECT id, structured_payload FROM ai_results WHERE ai_job_id = %s", (job_id,))
            res_row = cur.fetchone()
            assert res_row is not None
            reqs = res_row["structured_payload"]["extractedRequirements"]
            assert len(reqs) >= 2
            assert any("ISO" in r["evidenceExcerpt"] or "ISO" in r["title"] for r in reqs)

            cur.execute("SELECT stored_file_id, page_number FROM ai_evidences WHERE ai_result_id = %s", (res_row["id"],))
            evs = cur.fetchall()
            assert len(evs) == len(reqs)
            assert all(str(ev["stored_file_id"]) == file_id and ev["page_number"] == 1 for ev in evs)
