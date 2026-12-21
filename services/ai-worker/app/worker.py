from __future__ import annotations

import logging
import threading
import uuid
from typing import Any

import boto3
import psycopg
from botocore.config import Config as BotoConfig
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import Settings
from app.extractor import extract_document_pages
from app.openai_client import AiModelClient, PermanentAiError, TransientAiError
from app.schemas import (
    EligibilityExtractionStructuredOutput,
    ExtractedPage,
    ProposalComparisonStructuredOutput,
    TenderSummaryStructuredOutput,
)
from app.security import (
    validate_comparison_citations,
    validate_eligibility_citations,
    validate_summary_citations,
)

logger = logging.getLogger("tenderly.ai_worker")

RETRY_BACKOFF_SECONDS = (30, 120, 300)


class AiWorkerService:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.worker_id = f"py-ai-{uuid.uuid4().hex[:8]}"
        self.ai_client = AiModelClient(settings)
        self._s3 = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint or None,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key_id or None,
            aws_secret_access_key=settings.s3_secret_access_key or None,
            config=BotoConfig(
                s3={"addressing_style": "path" if settings.s3_force_path_style else "virtual"}
            ),
        )

    def _connect(self) -> psycopg.Connection[dict[str, Any]]:
        return psycopg.connect(self.settings.psycopg_dsn, row_factory=dict_row)

    def check_readiness(self) -> dict[str, str]:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
        self._s3.head_bucket(Bucket=self.settings.s3_bucket)
        return {"db": "up", "s3": "up"}

    def get_metrics(self) -> dict[str, Any]:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT status::text AS status, COUNT(*)::int AS count
                    FROM ai_jobs
                    GROUP BY status
                    """
                )
                rows = cur.fetchall()
        counts = {r["status"]: r["count"] for r in rows}
        return {"workerId": self.worker_id, "aiMode": self.settings.ai_mode, "jobsByStatus": counts}

    def _download_s3_object(self, bucket: str, key: str, version_id: str | None) -> bytes:
        params: dict[str, Any] = {"Bucket": bucket, "Key": key}
        if version_id:
            params["VersionId"] = version_id
        obj = self._s3.get_object(**params)
        return obj["Body"].read()

    def process_next_batch(self, batch_size: int = 3) -> int:
        claimed_jobs: list[tuple[str, str]] = []
        with self._connect() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT id
                        FROM ai_jobs
                        WHERE (status = 'QUEUED' AND next_retry_at <= clock_timestamp())
                           OR (status = 'PROCESSING' AND locked_until < clock_timestamp())
                        ORDER BY created_at ASC
                        LIMIT %s
                        FOR UPDATE SKIP LOCKED
                        """,
                        (batch_size,),
                    )
                    rows = cur.fetchall()
                    for row in rows:
                        job_id = str(row["id"])
                        claim_token = f"{self.worker_id}:{uuid.uuid4().hex[:12]}"
                        cur.execute(
                            """
                            UPDATE ai_jobs
                            SET status = 'PROCESSING',
                                locked_by = %s,
                                locked_until = clock_timestamp() + make_interval(secs => %s),
                                attempts = attempts + 1
                            WHERE id = %s
                            """,
                            (claim_token, self.settings.worker_lease_seconds, job_id),
                        )
                        claimed_jobs.append((job_id, claim_token))

        processed = 0
        for job_id, claim_token in claimed_jobs:
            self._process_single_job(job_id, claim_token)
            processed += 1
        return processed

    def _renew_lease(self, job_id: str, claim_token: str) -> bool:
        try:
            with self._connect() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            UPDATE ai_jobs
                            SET locked_until = clock_timestamp() + make_interval(secs => %s)
                            WHERE id = %s
                              AND status = 'PROCESSING'
                              AND locked_by = %s
                            """,
                            (self.settings.worker_lease_seconds, job_id, claim_token),
                        )
                        return cur.rowcount == 1
        except Exception:
            logger.warning("Lease renewal failed for AI job %s", job_id)
            return False

    def _lease_heartbeat_loop(
        self,
        stop_event: threading.Event,
        job_id: str,
        claim_token: str,
        interval_sec: float,
    ) -> None:
        while not stop_event.wait(interval_sec):
            if not self._renew_lease(job_id, claim_token):
                logger.warning("Lost active lease for AI job %s; stopping heartbeat.", job_id)
                return

    def _process_single_job(self, job_id: str, claim_token: str) -> None:
        stop_heartbeat = threading.Event()
        renew_interval = max(5.0, float(self.settings.worker_lease_seconds) / 3.0)
        heartbeat_thread = threading.Thread(
            target=self._lease_heartbeat_loop,
            args=(stop_heartbeat, job_id, claim_token, renew_interval),
            daemon=True,
        )
        heartbeat_thread.start()
        try:
            with self._connect() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT * FROM ai_jobs WHERE id = %s", (job_id,))
                    job = cur.fetchone()
                    if not job or str(job["status"]) != "PROCESSING" or job["locked_by"] != claim_token:
                        logger.warning("Skipping AI job %s because claim lease is no longer held.", job_id)
                        return
                    context = self._authorize_and_gather_inputs(cur, job)

            pages: list[ExtractedPage] = []
            warnings: list[str] = []
            file_meta_by_id: dict[str, dict[str, Any]] = {}
            allowed_vendor_by_file: dict[str, str] = {}

            for f in context["files"]:
                fid = str(f["stored_file_id"])
                file_meta_by_id[fid] = f
                if f.get("vendor_ref"):
                    allowed_vendor_by_file[fid] = str(f["vendor_ref"])
                raw_bytes = self._download_s3_object(
                    str(f["s3_bucket"]),
                    str(f["s3_key"]),
                    f.get("s3_version_id"),
                )
                outcome = extract_document_pages(
                    stored_file_id=fid,
                    filename=str(f["original_filename"]),
                    document_version=int(f["document_version"]),
                    raw_bytes=raw_bytes,
                    vendor_ref=f.get("vendor_ref"),
                )
                pages.extend(outcome.pages)
                warnings.extend(outcome.warnings)

            ai_res = self.ai_client.run_structured(
                job_type=str(job["job_type"]),
                tender_meta=context["tender_meta"],
                pages=pages,
                criteria=context.get("criteria"),
                warnings=warnings,
            )

            structured_payload, evidences = self._validate_and_format_result(
                job_type=str(job["job_type"]),
                output=ai_res.output,
                pages=pages,
                file_meta_by_id=file_meta_by_id,
                allowed_vendor_by_file=allowed_vendor_by_file,
                tender_meta=context["tender_meta"],
            )

            self._persist_success(
                job=job,
                claim_token=claim_token,
                ai_res=ai_res,
                structured_payload=structured_payload,
                evidences=evidences,
            )
        except TransientAiError as exc:
            self._handle_failure(job_id, claim_token, exc.code, str(exc), retryable=True)
        except PermanentAiError as exc:
            self._handle_failure(job_id, claim_token, exc.code, str(exc), retryable=False)
        except Exception as exc:
            logger.exception("Unexpected AI worker error processing job %s", job_id)
            self._handle_failure(
                job_id,
                claim_token,
                "WORKER_INTERNAL_ERROR",
                f"Processing error: {type(exc).__name__}",
                retryable=True,
            )
        finally:
            stop_heartbeat.set()
            heartbeat_thread.join(timeout=1.0)

    def _authorize_and_gather_inputs(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        job: dict[str, Any],
    ) -> dict[str, Any]:
        job_type = str(job["job_type"])
        org_id = str(job["organization_id"])
        tender_id = str(job["tender_id"])
        tender_version_id = str(job["tender_version_id"])
        user_id = str(job["requested_by_user_id"])

        cur.execute(
            """
            SELECT m.id AS membership_id, m.status::text AS mem_status, o.org_type::text AS org_type,
                   o.status::text AS org_status, ra.role::text AS active_role
            FROM memberships m
            JOIN organizations o ON o.id = m.organization_id
            JOIN role_assignments ra ON ra.membership_id = m.id AND ra.active = true
            WHERE m.user_id = %s AND m.organization_id = %s
            LIMIT 1
            """,
            (user_id, org_id),
        )
        mem = cur.fetchone()
        if not mem or mem["mem_status"] != "ACTIVE" or mem["org_status"] != "ACTIVE":
            raise PermanentAiError("AI_AUTHZ_REVOKED", "Requester membership is no longer active.")
        active_role = str(mem["active_role"])
        if active_role == "PLATFORM_ADMIN":
            raise PermanentAiError(
                "PLATFORM_ADMIN_BLINDNESS",
                "Platform Administrators are blocked from private procurement AI processing.",
            )

        cur.execute(
            """
            SELECT t.id, t.buyer_org_id, t.reference_code, t.title, t.status::text AS status,
                   t.envelope_mode::text AS envelope_mode, t.award_method::text AS award_method,
                   t.clarification_deadline_utc, t.submission_deadline_utc, t.opening_scheduled_utc,
                   tv.version_number, tv.scope_summary
            FROM tenders t
            JOIN tender_versions tv ON tv.tender_id = t.id AND tv.id = %s
            WHERE t.id = %s AND t.deleted_at IS NULL
            """,
            (tender_version_id, tender_id),
        )
        tender = cur.fetchone()
        if not tender:
            raise PermanentAiError("TENDER_NOT_FOUND", "Tender or version could not be resolved.")

        tender_status = str(tender["status"])
        buyer_org_id = str(tender["buyer_org_id"])

        if job_type == "TENDER_SUMMARY":
            if tender_status == "DRAFT":
                if buyer_org_id != org_id or active_role not in {"PROCUREMENT_OFFICER", "ORG_ADMIN"}:
                    raise PermanentAiError("AI_AUTHZ_REVOKED", "Draft summary restricted to Buyer Officer/Admin.")
            elif tender_status not in {"PUBLISHED", "SUBMISSION_CLOSED", "EVALUATION", "AWARDED"}:
                raise PermanentAiError("INVALID_TENDER_STATE", f"Tender summary unavailable in {tender_status}.")

            cur.execute(
                """
                SELECT td.stored_file_id, sf.s3_bucket, sf.s3_key, sf.s3_version_id, sf.original_filename
                FROM tender_documents td
                JOIN stored_files sf ON sf.id = td.stored_file_id
                WHERE td.tender_version_id = %s
                  AND sf.status = 'AVAILABLE'
                  AND (%s = 'DRAFT' OR td.is_public = true)
                ORDER BY td.display_order ASC
                """,
                (tender_version_id, tender_status),
            )
            doc_rows = cur.fetchall()
            files = [
                {**r, "document_version": int(tender["version_number"]), "vendor_ref": None}
                for r in doc_rows
            ]
            return {
                "tender_meta": {
                    "tender_id": tender_id,
                    "reference_code": tender["reference_code"],
                    "title": tender["title"],
                    "status": tender_status,
                    "envelope_mode": tender["envelope_mode"],
                    "submission_deadline_utc": (
                        tender["submission_deadline_utc"].isoformat()
                        if tender["submission_deadline_utc"]
                        else None
                    ),
                    "scope_summary": tender["scope_summary"],
                },
                "files": files,
                "criteria": [],
            }

        if job_type == "ELIGIBILITY_EXTRACTION":
            if buyer_org_id != org_id or active_role != "PROCUREMENT_OFFICER":
                raise PermanentAiError("AI_AUTHZ_REVOKED", "Eligibility extraction requires owning Procurement Officer.")
            cur.execute(
                """
                SELECT td.stored_file_id, sf.s3_bucket, sf.s3_key, sf.s3_version_id, sf.original_filename
                FROM tender_documents td
                JOIN stored_files sf ON sf.id = td.stored_file_id
                WHERE td.tender_version_id = %s
                  AND sf.status = 'AVAILABLE'
                ORDER BY td.display_order ASC
                """,
                (tender_version_id,),
            )
            doc_rows = cur.fetchall()
            files = [
                {**r, "document_version": int(tender["version_number"]), "vendor_ref": None}
                for r in doc_rows
            ]
            return {
                "tender_meta": {
                    "tender_id": tender_id,
                    "reference_code": tender["reference_code"],
                    "title": tender["title"],
                    "status": tender_status,
                    "envelope_mode": tender["envelope_mode"],
                    "submission_deadline_utc": (
                        tender["submission_deadline_utc"].isoformat()
                        if tender["submission_deadline_utc"]
                        else None
                    ),
                    "scope_summary": tender["scope_summary"],
                },
                "files": files,
                "criteria": [],
            }

        if job_type == "PROPOSAL_COMPARISON":
            if buyer_org_id != org_id or active_role not in {"PROCUREMENT_OFFICER", "EVALUATOR"}:
                raise PermanentAiError("AI_AUTHZ_REVOKED", "Only Buyer Officers or cleared Evaluators may compare bids.")
            if tender_status not in {"EVALUATION", "AWARDED"}:
                raise PermanentAiError("AI_CONFIDENTIALITY_BLOCKED", f"Comparison blocked in tender status {tender_status}.")

            if active_role == "EVALUATOR":
                cur.execute(
                    """
                    SELECT status::text AS status
                    FROM evaluator_assignments
                    WHERE tender_id = %s AND membership_id = %s
                    """,
                    (tender_id, mem["membership_id"]),
                )
                assign = cur.fetchone()
                if not assign or assign["status"] != "COI_CLEARED":
                    raise PermanentAiError("AI_COI_REQUIRED", "Evaluator COI must remain COI_CLEARED.")

            cur.execute(
                "SELECT envelope_type::text AS envelope_type FROM envelope_opening_events WHERE tender_id = %s",
                (tender_id,),
            )
            opened_types = {r["envelope_type"] for r in cur.fetchall()}
            env_mode = str(tender["envelope_mode"])
            if env_mode == "SINGLE" and "COMBINED" not in opened_types:
                raise PermanentAiError("AI_ENVELOPE_LOCKED", "Combined envelope opening required before comparison.")
            if env_mode == "TWO_ENVELOPE" and "COVER_1_TECHNICAL" not in opened_types:
                raise PermanentAiError("AI_ENVELOPE_LOCKED", "Cover 1 Technical opening required before comparison.")

            cur.execute(
                """
                SELECT id, code, category, title, weight::text AS weight, max_score::text AS max_score
                FROM evaluation_criteria
                WHERE tender_version_id = %s
                ORDER BY display_order ASC
                """,
                (tender_version_id,),
            )
            criteria = [
                {
                    "id": str(c["id"]),
                    "code": c["code"],
                    "category": c["category"],
                    "title": c["title"],
                    "weight": c["weight"],
                    "max_score": c["max_score"],
                }
                for c in cur.fetchall()
            ]

            # Gather proposals deterministically & map anonymized vendor_ref (`PROPOSAL_A`, `PROPOSAL_B`...)
            cur.execute(
                """
                SELECT p.id AS proposal_id, COALESCE(er.tech_status, 'PENDING') AS tech_status
                FROM proposals p
                LEFT JOIN evaluation_results er ON er.proposal_id = p.id
                WHERE p.tender_id = %s
                  AND p.deleted_at IS NULL
                  AND p.status IN ('UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL')
                ORDER BY p.created_at ASC, p.id ASC
                """,
                (tender_id,),
            )
            prop_rows = cur.fetchall()
            prop_ref_by_id = {
                str(r["proposal_id"]): (f"PROPOSAL_{chr(65 + idx)}", str(r["tech_status"]))
                for idx, r in enumerate(prop_rows)
            }

            # STRICT COVER 2 EXCLUSION IN SQL & MEMORY:
            # Cover 2 documents are NEVER queried or fetched unless COVER_2_FINANCIAL was formally opened
            # AND the proposal holds tech_status == 'TECH_QUALIFIED' AND seal_state == 'OPENED_FINANCIAL'.
            cover2_globally_opened = env_mode == "TWO_ENVELOPE" and "COVER_2_FINANCIAL" in opened_types
            allowed_files: list[dict[str, Any]] = []

            for pid, (vref, tech_status) in prop_ref_by_id.items():
                allowed_seal_pairs: list[tuple[str, str]] = []
                if env_mode == "SINGLE":
                    allowed_seal_pairs.append(("COMBINED", "OPENED_COMBINED"))
                else:
                    allowed_seal_pairs.append(("COVER_1_TECHNICAL", "OPENED_TECHNICAL"))
                    if cover2_globally_opened and tech_status == "TECH_QUALIFIED":
                        allowed_seal_pairs.append(("COVER_2_FINANCIAL", "OPENED_FINANCIAL"))

                for env_type, req_seal in allowed_seal_pairs:
                    cur.execute(
                        """
                        SELECT pd.stored_file_id, sf.s3_bucket, sf.s3_key, sf.s3_version_id,
                               sf.original_filename, pv.version_number AS proposal_version
                        FROM proposal_versions pv
                        JOIN proposal_envelopes pe ON pe.proposal_version_id = pv.id
                        JOIN proposal_documents pd ON pd.proposal_envelope_id = pe.id
                        JOIN stored_files sf ON sf.id = pd.stored_file_id
                        WHERE pv.proposal_id = %s
                          AND pv.is_immutable = true
                          AND pv.id = (
                            SELECT pv2.id
                            FROM proposal_versions pv2
                            WHERE pv2.proposal_id = %s
                              AND pv2.is_immutable = true
                            ORDER BY pv2.version_number DESC
                            LIMIT 1
                          )
                          AND pe.envelope_type::text = %s
                          AND pe.seal_state::text = %s
                          AND sf.status = 'AVAILABLE'
                        ORDER BY pd.attached_at ASC
                        """,
                        (pid, pid, env_type, req_seal),
                    )
                    for row in cur.fetchall():
                        allowed_files.append(
                            {
                                "stored_file_id": str(row["stored_file_id"]),
                                "s3_bucket": row["s3_bucket"],
                                "s3_key": row["s3_key"],
                                "s3_version_id": row["s3_version_id"],
                                "original_filename": row["original_filename"],
                                "document_version": int(row["proposal_version"]),
                                "vendor_ref": vref,
                            }
                        )

            return {
                "tender_meta": {
                    "tender_id": tender_id,
                    "reference_code": tender["reference_code"],
                    "title": tender["title"],
                    "status": tender_status,
                    "envelope_mode": env_mode,
                    "submission_deadline_utc": tender["submission_deadline_utc"].isoformat(),
                    "scope_summary": tender["scope_summary"],
                    "vendor_refs": [v for v, _ in prop_ref_by_id.values()],
                    "cover2_included": cover2_globally_opened,
                },
                "files": allowed_files,
                "criteria": criteria,
            }

        raise PermanentAiError("UNSUPPORTED_JOB_TYPE", f"Unsupported AI job_type: {job_type}")

    def _validate_and_format_result(
        self,
        *,
        job_type: str,
        output: Any,
        pages: list[ExtractedPage],
        file_meta_by_id: dict[str, dict[str, Any]],
        allowed_vendor_by_file: dict[str, str],
        tender_meta: dict[str, object],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        evidences: list[dict[str, Any]] = []

        if job_type == "TENDER_SUMMARY":
            assert isinstance(output, TenderSummaryStructuredOutput)
            clean = validate_summary_citations(output, pages)
            highlights = [f"{h.topic}: {h.summary}" for h in clean.scope_highlights]
            if not highlights:
                highlights = [str(tender_meta.get("scope_summary", ""))]
            deadlines = [
                {"label": m.label, "value": m.value} for m in clean.key_milestones
            ] or [{"label": "Submission Deadline", "value": str(tender_meta.get("submission_deadline_utc", ""))}]

            for idx, m in enumerate(clean.key_milestones):
                ev_id = str(uuid.uuid4())
                fmeta = file_meta_by_id.get(m.evidence.stored_file_id, {})
                evidences.append(
                    {
                        "id": ev_id,
                        "stored_file_id": m.evidence.stored_file_id,
                        "file_name": str(fmeta.get("original_filename", "document.pdf")),
                        "claim_path": f"summary.milestones[{idx}]",
                        "document_version": m.evidence.document_version,
                        "page_number": m.evidence.page_number,
                        "section_heading": m.evidence.section_heading,
                        "excerpt_text": m.evidence.excerpt_text,
                        "evidence_status": "FOUND",
                    }
                )
            for idx, h in enumerate(clean.scope_highlights):
                ev_id = str(uuid.uuid4())
                fmeta = file_meta_by_id.get(h.evidence.stored_file_id, {})
                evidences.append(
                    {
                        "id": ev_id,
                        "stored_file_id": h.evidence.stored_file_id,
                        "file_name": str(fmeta.get("original_filename", "document.pdf")),
                        "claim_path": f"summary.highlights[{idx}]",
                        "document_version": h.evidence.document_version,
                        "page_number": h.evidence.page_number,
                        "section_heading": h.evidence.section_heading,
                        "excerpt_text": h.evidence.excerpt_text,
                        "evidence_status": "FOUND",
                    }
                )

            payload = {
                "summaryPayload": {
                    "executiveOverview": clean.executive_overview,
                    "scopeHighlights": highlights,
                    "keyDeadlines": deadlines,
                    "ambiguities": [a.issue for a in clean.ambiguities_or_missing_info],
                }
            }
            return payload, evidences

        if job_type == "ELIGIBILITY_EXTRACTION":
            assert isinstance(output, EligibilityExtractionStructuredOutput)
            clean_elig = validate_eligibility_citations(output, pages)
            reqs_out = []
            for idx, item in enumerate(clean_elig.requirements):
                req_uuid = str(uuid.uuid4())
                fmeta = file_meta_by_id.get(item.stored_file_id, {})
                ev_id = str(uuid.uuid4())
                evidences.append(
                    {
                        "id": ev_id,
                        "stored_file_id": item.stored_file_id,
                        "file_name": str(fmeta.get("original_filename", "document.pdf")),
                        "claim_path": f"eligibility.requirements[{idx}]",
                        "document_version": item.document_version,
                        "page_number": item.page_number,
                        "section_heading": item.section_heading,
                        "excerpt_text": item.evidence_excerpt,
                        "evidence_status": "FOUND" if item.uncertainty_status == "CERTAIN" else "PARTIAL",
                    }
                )
                reqs_out.append(
                    {
                        "id": req_uuid,
                        "code": item.code,
                        "category": item.category,
                        "title": item.title,
                        "mandatory": item.mandatory_status == "MANDATORY",
                        "mandatoryStatus": item.mandatory_status,
                        "thresholdText": item.threshold_text,
                        "requiredEvidence": item.required_evidence,
                        "confirmationStatus": "DRAFT_AI",
                        "documentVersion": item.document_version,
                        "pageNumber": item.page_number,
                        "sectionHeading": item.section_heading,
                        "evidenceExcerpt": item.evidence_excerpt,
                        "uncertaintyStatus": item.uncertainty_status,
                    }
                )
            return {"extractedRequirements": reqs_out}, evidences

        if job_type == "PROPOSAL_COMPARISON":
            assert isinstance(output, ProposalComparisonStructuredOutput)
            clean_comp = validate_comparison_citations(output, pages, allowed_vendor_by_file)
            rows_out = []
            for idx, row in enumerate(clean_comp.comparisons):
                ev_payload = None
                if row.evidence is not None:
                    ev_id = str(uuid.uuid4())
                    fmeta = file_meta_by_id.get(row.evidence.stored_file_id, {})
                    fname = str(fmeta.get("original_filename", "proposal.pdf"))
                    ev_obj = {
                        "id": ev_id,
                        "storedFileId": row.evidence.stored_file_id,
                        "fileName": fname,
                        "documentVersion": row.evidence.document_version,
                        "pageNumber": row.evidence.page_number,
                        "sectionHeading": row.evidence.section_heading,
                        "excerptText": row.evidence.excerpt_text,
                        "evidenceStatus": row.evidence_status,
                    }
                    ev_payload = ev_obj
                    evidences.append(
                        {
                            "id": ev_id,
                            "stored_file_id": row.evidence.stored_file_id,
                            "file_name": fname,
                            "claim_path": f"comparison.rows[{idx}]",
                            "document_version": row.evidence.document_version,
                            "page_number": row.evidence.page_number,
                            "section_heading": row.evidence.section_heading,
                            "excerpt_text": row.evidence.excerpt_text,
                            "evidence_status": row.evidence_status,
                        }
                    )

                rows_out.append(
                    {
                        "criterionId": row.criterion_id,
                        "criterionTitle": row.criterion_title,
                        "vendorReference": row.vendor_reference,
                        "evidenceStatus": row.evidence_status,
                        "uncertaintyStatus": row.uncertainty_status,
                        "observation": row.observation,
                        **(
                            {"missingEvidenceNote": row.missing_evidence_note}
                            if row.missing_evidence_note
                            else {}
                        ),
                        **({"evidence": ev_payload} if ev_payload else {}),
                    }
                )
            return {"comparisonRows": rows_out}, evidences

        raise PermanentAiError("UNSUPPORTED_JOB_TYPE", f"Unsupported AI job_type: {job_type}")

    def _persist_success(
        self,
        *,
        job: dict[str, Any],
        claim_token: str,
        ai_res: Any,
        structured_payload: dict[str, Any],
        evidences: list[dict[str, Any]],
    ) -> None:
        job_id = str(job["id"])
        org_id = str(job["organization_id"])
        user_id = str(job["requested_by_user_id"])
        tender_id = str(job["tender_id"])

        with self._connect() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT id, status::text AS status, locked_by FROM ai_jobs WHERE id = %s FOR UPDATE",
                        (job_id,),
                    )
                    locked_job = cur.fetchone()
                    if (
                        not locked_job
                        or locked_job["status"] != "PROCESSING"
                        or locked_job["locked_by"] != claim_token
                    ):
                        logger.warning(
                            "Rejecting stale success write for AI job %s (claim token mismatch or reclaimed).",
                            job_id,
                        )
                        return

                    result_id = str(uuid.uuid4())
                    cur.execute(
                        """
                        INSERT INTO ai_results (id, ai_job_id, structured_payload, review_status)
                        VALUES (%s, %s, %s, 'PENDING_REVIEW')
                        """,
                        (result_id, job_id, Jsonb(structured_payload)),
                    )
                    for ev in evidences:
                        cur.execute(
                            """
                            INSERT INTO ai_evidences (
                              id, ai_result_id, stored_file_id, claim_path,
                              document_version, page_number, section_heading,
                              excerpt_text, evidence_status
                            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            (
                                ev["id"],
                                result_id,
                                ev["stored_file_id"],
                                ev["claim_path"],
                                ev["document_version"],
                                ev["page_number"],
                                ev["section_heading"],
                                ev["excerpt_text"],
                                ev["evidence_status"],
                            ),
                        )

                    cur.execute(
                        """
                        UPDATE ai_jobs
                        SET status = 'NEEDS_REVIEW',
                            prompt_version = %s,
                            model_name = %s,
                            token_input = %s,
                            token_output = %s,
                            estimated_cost_usd = %s,
                            error_code = NULL,
                            error_message = NULL,
                            locked_by = NULL,
                            locked_until = NULL,
                            completed_at = clock_timestamp()
                        WHERE id = %s
                        """,
                        (
                            ai_res.prompt_version,
                            ai_res.model_name,
                            ai_res.token_input,
                            ai_res.token_output,
                            ai_res.estimated_cost_usd,
                            job_id,
                        ),
                    )

                    cur.execute(
                        """
                        INSERT INTO audit_events (
                          id, timestamp_utc, actor_user_id, actor_role, organization_id,
                          action, resource_type, resource_id, request_id, metadata_json
                        ) VALUES (
                          %s, clock_timestamp(), %s, 'SYSTEM', %s,
                          'AI_JOB_COMPLETED', 'AiJob', %s, %s, %s
                        )
                        """,
                        (
                            str(uuid.uuid4()),
                            user_id,
                            org_id,
                            job_id,
                            f"worker-{job_id[:8]}",
                            Jsonb(
                                {
                                    "tenderId": tender_id,
                                    "jobType": str(job["job_type"]),
                                    "modelName": ai_res.model_name,
                                    "promptVersion": ai_res.prompt_version,
                                    "tokenInput": ai_res.token_input,
                                    "tokenOutput": ai_res.token_output,
                                    "evidenceCount": len(evidences),
                                    "summary": f"Completed {job['job_type']} (awaiting mandatory human review).",
                                }
                            ),
                        ),
                    )

                    cur.execute(
                        """
                        INSERT INTO outbox_events (id, organization_id, topic, payload_json)
                        VALUES (%s, %s, 'ai.job.completed', %s)
                        """,
                        (
                            str(uuid.uuid4()),
                            org_id,
                            Jsonb(
                                {
                                    "aiJobId": job_id,
                                    "tenderId": tender_id,
                                    "jobType": str(job["job_type"]),
                                    "requestedByUserId": user_id,
                                }
                            ),
                        ),
                    )

    def _handle_failure(
        self,
        job_id: str,
        claim_token: str,
        error_code: str,
        error_message: str,
        *,
        retryable: bool,
    ) -> None:
        safe_msg = error_message[:400]
        with self._connect() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT id, organization_id, tender_id, requested_by_user_id,
                               job_type, status::text AS status, locked_by, attempts, max_attempts
                        FROM ai_jobs WHERE id = %s FOR UPDATE
                        """,
                        (job_id,),
                    )
                    job = cur.fetchone()
                    if not job or job["status"] != "PROCESSING" or job["locked_by"] != claim_token:
                        logger.warning(
                            "Rejecting stale failure write for AI job %s (claim token mismatch or reclaimed).",
                            job_id,
                        )
                        return

                    attempts = int(job["attempts"])
                    max_attempts = int(job["max_attempts"])
                    if retryable and attempts < max_attempts:
                        idx = min(max(0, attempts - 1), len(RETRY_BACKOFF_SECONDS) - 1)
                        backoff_sec = RETRY_BACKOFF_SECONDS[idx]
                        cur.execute(
                            """
                            UPDATE ai_jobs
                            SET status = 'QUEUED',
                                error_code = %s,
                                error_message = %s,
                                locked_by = NULL,
                                locked_until = NULL,
                                next_retry_at = clock_timestamp() + make_interval(secs => %s)
                            WHERE id = %s
                            """,
                            (error_code[:64], safe_msg, backoff_sec, job_id),
                        )
                        return

                    cur.execute(
                        """
                        UPDATE ai_jobs
                        SET status = 'FAILED',
                            error_code = %s,
                            error_message = %s,
                            locked_by = NULL,
                            locked_until = NULL,
                            completed_at = clock_timestamp()
                        WHERE id = %s
                        """,
                        (error_code[:64], safe_msg, job_id),
                    )

                    cur.execute(
                        """
                        INSERT INTO audit_events (
                          id, timestamp_utc, actor_user_id, actor_role, organization_id,
                          action, resource_type, resource_id, request_id, metadata_json
                        ) VALUES (
                          %s, clock_timestamp(), %s, 'SYSTEM', %s,
                          'AI_JOB_FAILED', 'AiJob', %s, %s, %s
                        )
                        """,
                        (
                            str(uuid.uuid4()),
                            str(job["requested_by_user_id"]),
                            str(job["organization_id"]),
                            job_id,
                            f"worker-{job_id[:8]}",
                            Jsonb(
                                {
                                    "tenderId": str(job["tender_id"]),
                                    "jobType": str(job["job_type"]),
                                    "errorCode": error_code[:64],
                                    "summary": f"AI job {job['job_type']} failed ({error_code[:64]}).",
                                }
                            ),
                        ),
                    )
