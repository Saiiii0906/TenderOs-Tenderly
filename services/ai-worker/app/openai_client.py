from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import TypeVar

from openai import APIConnectionError, APITimeoutError, InternalServerError, OpenAI, RateLimitError

from app.config import Settings
from app.prompts import build_user_prompt, get_prompt_spec
from app.schemas import (
    ComparisonVendorAssessment,
    EligibilityExtractionStructuredOutput,
    ExtractedPage,
    ExtractedRequirementItem,
    ProposalComparisonStructuredOutput,
    SourceCitation,
    StrictModel,
    SummaryAmbiguity,
    SummaryHighlight,
    SummaryMilestone,
    TenderSummaryStructuredOutput,
)

TModel = TypeVar("TModel", bound=StrictModel)


def _scrub_secret_tokens(msg: str) -> str:
    return re.sub(r"sk-[A-Za-z0-9_-]{12,}", "[REDACTED_API_KEY]", msg)[:300]


class TransientAiError(Exception):
    """Retryable upstream failure (rate limit, timeout, 5xx, connection)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class PermanentAiError(Exception):
    """Non-retryable failure (authorization revoked, confidentiality blocked, bad schema)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass
class AiExecutionOutcome:
    output: StrictModel
    prompt_version: str
    model_name: str
    token_input: int
    token_output: int
    estimated_cost_usd: Decimal


MODEL_PRICING_PER_MILLION: dict[str, tuple[Decimal, Decimal]] = {
    "gpt-4o-2024-08-06": (Decimal("2.50"), Decimal("10.00")),
    "gpt-4o-mini-2024-07-18": (Decimal("0.15"), Decimal("0.60")),
}


def compute_cost_usd(model: str, token_input: int, token_output: int) -> Decimal:
    in_rate, out_rate = MODEL_PRICING_PER_MILLION.get(model, (Decimal("2.50"), Decimal("10.00")))
    raw = (
        (Decimal(token_input) * in_rate / Decimal(1_000_000))
        + (Decimal(token_output) * out_rate / Decimal(1_000_000))
    )
    return raw.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)


class AiModelClient:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._client: OpenAI | None = None
        if settings.ai_mode == "openai":
            self._client = OpenAI(
                api_key=settings.openai_api_key,
                organization=settings.openai_org_id or None,
                project=settings.openai_project_id or None,
                timeout=settings.openai_timeout_seconds,
            )
        elif settings.ai_mode == "ollama":
            self._client = OpenAI(
                api_key="ollama",
                base_url=settings.ollama_base_url,
                timeout=settings.openai_timeout_seconds,
            )

    def run_structured(
        self,
        *,
        job_type: str,
        tender_meta: dict[str, object],
        pages: list[ExtractedPage],
        criteria: list[dict[str, object]] | None = None,
        warnings: list[str] | None = None,
    ) -> AiExecutionOutcome:
        spec = get_prompt_spec(job_type)
        user_msg = build_user_prompt(job_type, tender_meta, pages, criteria)

        if self.settings.ai_mode == "mock":
            return self._run_mock(
                job_type=job_type,
                prompt_version=spec.version,
                tender_meta=tender_meta,
                pages=pages,
                criteria=criteria or [],
                warnings=warnings or [],
                user_prompt_chars=len(user_msg),
            )

        schema_cls: type[StrictModel]
        if job_type == "TENDER_SUMMARY":
            schema_cls = TenderSummaryStructuredOutput
        elif job_type == "ELIGIBILITY_EXTRACTION":
            schema_cls = EligibilityExtractionStructuredOutput
        elif job_type == "PROPOSAL_COMPARISON":
            schema_cls = ProposalComparisonStructuredOutput
        else:
            raise PermanentAiError("UNSUPPORTED_JOB_TYPE", f"Unknown job type {job_type}")

        assert self._client is not None
        if self.settings.ai_mode == "ollama":
            return self._run_ollama(
                system_prompt=spec.system_prompt,
                user_msg=user_msg,
                prompt_version=spec.version,
                schema_cls=schema_cls,
            )

        try:
            response = self._client.responses.parse(
                model=self.settings.openai_model,
                input=[
                    {"role": "system", "content": spec.system_prompt},
                    {"role": "user", "content": user_msg},
                ],
                text_format=schema_cls,
            )
            parsed = getattr(response, "output_parsed", None)
            if parsed is None:
                raise PermanentAiError(
                    "EMPTY_STRUCTURED_OUTPUT",
                    "OpenAI Responses API did not return a parsed structured payload.",
                )
            usage = getattr(response, "usage", None)
            tok_in = int(getattr(usage, "input_tokens", 0) or 0)
            tok_out = int(getattr(usage, "output_tokens", 0) or 0)
            return AiExecutionOutcome(
                output=parsed,
                prompt_version=spec.version,
                model_name=self.settings.openai_model,
                token_input=tok_in,
                token_output=tok_out,
                estimated_cost_usd=compute_cost_usd(self.settings.openai_model, tok_in, tok_out),
            )
        except (RateLimitError, APITimeoutError, APIConnectionError, InternalServerError) as exc:
            raise TransientAiError("OPENAI_TRANSIENT_ERROR", _scrub_secret_tokens(str(exc))) from exc
        except (TransientAiError, PermanentAiError):
            raise
        except Exception as exc:
            raise PermanentAiError("OPENAI_PERMANENT_ERROR", _scrub_secret_tokens(str(exc))) from exc

    def _run_ollama(
        self,
        *,
        system_prompt: str,
        user_msg: str,
        prompt_version: str,
        schema_cls: type[TModel],
    ) -> AiExecutionOutcome:
        assert self._client is not None
        try:
            response = self._client.chat.completions.create(
                model=self.settings.ollama_model,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            f"{system_prompt}\n"
                            "Return ONLY valid JSON conforming strictly to the provided JSON Schema."
                        ),
                    },
                    {"role": "user", "content": user_msg},
                ],
                response_format={
                    "type": "json_schema",
                    "json_schema": {
                        "name": schema_cls.__name__,
                        "schema": schema_cls.model_json_schema(),
                        "strict": True,
                    },
                },
                temperature=0.1,
            )
            content = response.choices[0].message.content if response.choices else None
            if not content:
                raise PermanentAiError(
                    "EMPTY_STRUCTURED_OUTPUT",
                    "Ollama did not return a JSON payload.",
                )
            parsed = schema_cls.model_validate_json(content)
            usage = getattr(response, "usage", None)
            tok_in = int(getattr(usage, "prompt_tokens", 0) or 0)
            tok_out = int(getattr(usage, "completion_tokens", 0) or 0)
            return AiExecutionOutcome(
                output=parsed,
                prompt_version=prompt_version,
                model_name=f"ollama:{self.settings.ollama_model}",
                token_input=tok_in,
                token_output=tok_out,
                estimated_cost_usd=Decimal("0.000000"),
            )
        except (RateLimitError, APITimeoutError, APIConnectionError, InternalServerError) as exc:
            raise TransientAiError("OLLAMA_TRANSIENT_ERROR", _scrub_secret_tokens(str(exc))) from exc
        except (TransientAiError, PermanentAiError):
            raise
        except Exception as exc:
            raise PermanentAiError("OLLAMA_PERMANENT_ERROR", _scrub_secret_tokens(str(exc))) from exc

    def _run_mock(
        self,
        *,
        job_type: str,
        prompt_version: str,
        tender_meta: dict[str, object],
        pages: list[ExtractedPage],
        criteria: list[dict[str, object]],
        warnings: list[str],
        user_prompt_chars: int,
    ) -> AiExecutionOutcome:
        tok_in = max(250, user_prompt_chars // 4)
        first_page = pages[0] if pages else None

        if job_type == "TENDER_SUMMARY":
            milestones: list[SummaryMilestone] = []
            highlights: list[SummaryHighlight] = []
            ambiguities = [SummaryAmbiguity(issue=w, impact="MEDIUM") for w in warnings]

            if first_page is not None:
                excerpt = first_page.text[:220].strip()
                cit = SourceCitation(
                    stored_file_id=first_page.stored_file_id,
                    document_version=first_page.document_version,
                    page_number=first_page.page_number,
                    section_heading=first_page.section_heading,
                    excerpt_text=excerpt,
                )
                milestones.append(
                    SummaryMilestone(
                        label="Submission Deadline (UTC)",
                        value=str(tender_meta.get("submission_deadline_utc", "See RFP")),
                        evidence=cit,
                    )
                )
                highlights.append(
                    SummaryHighlight(
                        topic="Scope & Source Pack Summary",
                        summary=f"Extracted from {first_page.filename}: {excerpt[:180]}",
                        evidence=cit,
                    )
                )
            else:
                ambiguities.append(
                    SummaryAmbiguity(
                        issue="No extractable text found in tender attachments; summary generated from metadata only.",
                        impact="HIGH",
                    )
                )

            out = TenderSummaryStructuredOutput(
                executive_overview=(
                    f"Advisory summary for {tender_meta.get('reference_code')}: "
                    f"{tender_meta.get('title')}. Scope: {str(tender_meta.get('scope_summary', ''))[:320]}"
                ),
                contract_type="SERVICES",
                envelope_mode="SINGLE"
                if tender_meta.get("envelope_mode") == "SINGLE"
                else "TWO_ENVELOPE",
                key_milestones=milestones,
                scope_highlights=highlights,
                ambiguities_or_missing_info=ambiguities,
            )
            tok_out = 420
            return AiExecutionOutcome(
                output=out,
                prompt_version=prompt_version,
                model_name=self.settings.openai_model,
                token_input=tok_in,
                token_output=tok_out,
                estimated_cost_usd=compute_cost_usd(self.settings.openai_model, tok_in, tok_out),
            )

        if job_type == "ELIGIBILITY_EXTRACTION":
            items: list[ExtractedRequirementItem] = []
            patterns = [
                ("ELIG-AI-01", "CERTIFICATION", r"\biso\s*\d+|certification|ul\s*\d+|soc\s*2\b"),
                ("ELIG-AI-02", "FINANCIAL", r"\bturnover|revenue|audited|usd|million\b"),
                ("ELIG-AI-03", "EXPERIENCE", r"\bexperience|projects|deployments|years\b"),
                ("ELIG-AI-04", "LEGAL", r"\blicense|registration|tax|incorporation|debar"),
            ]
            for page in pages:
                for code, cat, pat in patterns:
                    match = re.search(pat, page.text, re.IGNORECASE)
                    if match and not any(x.code == code for x in items):
                        start = max(0, match.start() - 40)
                        excerpt = page.text[start : start + 220].strip()
                        items.append(
                            ExtractedRequirementItem(
                                code=code,
                                category=cat,  # type: ignore[arg-type]
                                title=f"Verify {cat.title()} requirement referenced in {page.filename}",
                                mandatory_status="MANDATORY",
                                threshold_text="As cited in source tender excerpt",
                                required_evidence="Upload official certificate/statement to Vault",
                                stored_file_id=page.stored_file_id,
                                document_version=page.document_version,
                                page_number=page.page_number,
                                section_heading=page.section_heading,
                                evidence_excerpt=excerpt,
                                uncertainty_status="AMBIGUOUS" if page.injection_flagged else "CERTAIN",
                            )
                        )
            if not items and first_page is not None:
                excerpt = first_page.text[:200].strip()
                items.append(
                    ExtractedRequirementItem(
                        code="ELIG-AI-01",
                        category="COMMERCIAL",
                        title="General Eligibility Confirmation (Requires Officer Threshold Review)",
                        mandatory_status="UNKNOWN",
                        stored_file_id=first_page.stored_file_id,
                        document_version=first_page.document_version,
                        page_number=first_page.page_number,
                        section_heading=first_page.section_heading,
                        evidence_excerpt=excerpt,
                        uncertainty_status="AMBIGUOUS",
                    )
                )
            out_elig = EligibilityExtractionStructuredOutput(requirements=items)
            tok_out = 380
            return AiExecutionOutcome(
                output=out_elig,
                prompt_version=prompt_version,
                model_name=self.settings.openai_model,
                token_input=tok_in,
                token_output=tok_out,
                estimated_cost_usd=compute_cost_usd(self.settings.openai_model, tok_in, tok_out),
            )

        # PROPOSAL_COMPARISON
        assessments: list[ComparisonVendorAssessment] = []
        meta_refs = (
            [str(v) for v in tender_meta["vendor_refs"]]
            if isinstance(tender_meta.get("vendor_refs"), list)
            else []
        )
        page_refs = [p.vendor_ref for p in pages if p.vendor_ref]
        vendor_refs = sorted(set(meta_refs) | set(page_refs))

        for crit in criteria:
            c_id = str(crit.get("id", uuid.uuid4()))
            c_title = str(crit.get("title", "Criterion"))
            keywords = [t for t in re.findall(r"[a-zA-Z0-9]{4,}", c_title.lower())]
            for vref in vendor_refs:
                v_pages = [p for p in pages if p.vendor_ref == vref]
                matched_page: ExtractedPage | None = None
                for vp in v_pages:
                    low = vp.text.lower()
                    if any(kw in low for kw in keywords) or len(vp.text) >= 20:
                        matched_page = vp
                        break

                if matched_page is None:
                    assessments.append(
                        ComparisonVendorAssessment(
                            criterion_id=c_id,
                            criterion_title=c_title,
                            vendor_reference=vref,
                            evidence_status="MISSING_EVIDENCE",
                            uncertainty_status="HIGH",
                            observation="No supporting extractable evidence found in unlocked proposal envelopes.",
                            missing_evidence_note=(
                                f"Evaluator must inspect {vref} files manually for '{c_title}'."
                                + (f" Extraction warnings: {'; '.join(warnings[:2])}" if warnings else "")
                            ),
                            evidence=None,
                        )
                    )
                else:
                    excerpt = matched_page.text[:220].strip()
                    assessments.append(
                        ComparisonVendorAssessment(
                            criterion_id=c_id,
                            criterion_title=c_title,
                            vendor_reference=vref,
                            evidence_status="PARTIAL" if matched_page.injection_flagged else "FOUND",
                            uncertainty_status="HIGH" if matched_page.injection_flagged else "LOW",
                            observation=(
                                f"Reviewed unlocked document {matched_page.filename}; human scoring required."
                            ),
                            missing_evidence_note=(
                                "Instruction-like text detected and ignored during passive evidence extraction."
                                if matched_page.injection_flagged
                                else None
                            ),
                            evidence=SourceCitation(
                                stored_file_id=matched_page.stored_file_id,
                                document_version=matched_page.document_version,
                                page_number=matched_page.page_number,
                                section_heading=matched_page.section_heading,
                                excerpt_text=excerpt,
                            ),
                        )
                    )

        out_comp = ProposalComparisonStructuredOutput(
            comparisons=assessments,
            human_review_status="PENDING_REVIEW",
        )
        tok_out = 510
        return AiExecutionOutcome(
            output=out_comp,
            prompt_version=prompt_version,
            model_name=self.settings.openai_model,
            token_input=tok_in,
            token_output=tok_out,
            estimated_cost_usd=compute_cost_usd(self.settings.openai_model, tok_in, tok_out),
        )
