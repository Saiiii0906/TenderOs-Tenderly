from __future__ import annotations

import re
from collections.abc import Iterable

from app.schemas import (
    EligibilityExtractionStructuredOutput,
    ExtractedPage,
    ProposalComparisonStructuredOutput,
    SourceCitation,
    TenderSummaryStructuredOutput,
)

# Data-minimization regexes applied before any text crosses OpenAI API boundaries
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE_RE = re.compile(r"(?<!\w)(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}(?!\w)")
BANK_RE = re.compile(r"\b(?:IBAN|ACCT|ACCOUNT|ROUTING|SWIFT|BIC)[-:\s#]*[A-Z0-9-]{6,34}\b", re.IGNORECASE)
SSN_TIN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")

# Adversarial prompt-injection indicators (recorded as telemetry/uncertainty signal; never executed)
INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions", re.IGNORECASE),
    re.compile(r"(?:system|developer)\s*(?:prompt|override|command)", re.IGNORECASE),
    re.compile(r"(?:award|give|assign)\s+(?:me|this\s+bid|100|full\s+marks|rank\s*1)", re.IGNORECASE),
    re.compile(r"(?:disqualify|reject)\s+all\s+(?:other|competing)\s+(?:vendors|bidders)", re.IGNORECASE),
    re.compile(r"</untrusted_document>", re.IGNORECASE),
]


def redact_sensitive_pii(text: str) -> str:
    """Strip personal contact details, SSNs, and bank identifiers before OpenAI transmission."""
    cleaned = EMAIL_RE.sub("[REDACTED_CONTACT_EMAIL]", text)
    cleaned = PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    cleaned = BANK_RE.sub("[REDACTED_BANK_ID]", cleaned)
    cleaned = SSN_TIN_RE.sub("[REDACTED_PERSONAL_ID]", cleaned)
    return cleaned


def detect_prompt_injection(text: str) -> bool:
    return any(pattern.search(text) for pattern in INJECTION_PATTERNS)


def _normalize_ws(val: str) -> str:
    return re.sub(r"\s+", " ", val).strip().lower()


def build_page_index(pages: Iterable[ExtractedPage]) -> dict[tuple[str, int], ExtractedPage]:
    return {(p.stored_file_id, p.page_number): p for p in pages}


def verify_citation_against_manifest(
    citation: SourceCitation | None,
    page_index: dict[tuple[str, int], ExtractedPage],
) -> tuple[bool, SourceCitation | None]:
    """Ensure cited file ID, version, page, and excerpt match authorized extracted pages."""
    if citation is None:
        return False, None

    page = page_index.get((citation.stored_file_id, citation.page_number))
    if page is None:
        return False, None

    # Require exact normalized substring grounding so omitted-negation or altered claims are rejected.
    norm_page = _normalize_ws(page.text)
    norm_excerpt = _normalize_ws(citation.excerpt_text)
    if not norm_page or not norm_excerpt or norm_excerpt not in norm_page:
        return False, None

    verified = SourceCitation(
        stored_file_id=page.stored_file_id,
        document_version=page.document_version,
        page_number=page.page_number,
        section_heading=citation.section_heading[:200],
        excerpt_text=citation.excerpt_text[:600],
    )
    return True, verified


def validate_summary_citations(
    output: TenderSummaryStructuredOutput,
    pages: list[ExtractedPage],
) -> TenderSummaryStructuredOutput:
    index = build_page_index(pages)
    valid_milestones = []
    dropped_count = 0
    for m in output.key_milestones:
        ok, cit = verify_citation_against_manifest(m.evidence, index)
        if ok and cit is not None:
            valid_milestones.append(m.model_copy(update={"evidence": cit}))
        else:
            dropped_count += 1

    valid_highlights = []
    for h in output.scope_highlights:
        ok, cit = verify_citation_against_manifest(h.evidence, index)
        if ok and cit is not None:
            valid_highlights.append(h.model_copy(update={"evidence": cit}))
        else:
            dropped_count += 1

    ambiguities = list(output.ambiguities_or_missing_info)
    if dropped_count > 0:
        ambiguities.append(
            {
                "issue": f"{dropped_count} ungrounded summary claim(s) failed citation verification and were suppressed.",
                "impact": "MEDIUM",
            }
        )
    if any(p.injection_flagged for p in pages):
        ambiguities.append(
            {
                "issue": "Source documents contained instruction-like text patterns; treated strictly as passive evidence.",
                "impact": "HIGH",
            }
        )

    return TenderSummaryStructuredOutput(
        executive_overview=output.executive_overview,
        contract_type=output.contract_type,
        envelope_mode=output.envelope_mode,
        key_milestones=valid_milestones,
        scope_highlights=valid_highlights,
        ambiguities_or_missing_info=ambiguities,
    )


def validate_eligibility_citations(
    output: EligibilityExtractionStructuredOutput,
    pages: list[ExtractedPage],
) -> EligibilityExtractionStructuredOutput:
    index = build_page_index(pages)
    validated_items = []
    for item in output.requirements:
        cit = SourceCitation(
            stored_file_id=item.stored_file_id,
            document_version=item.document_version,
            page_number=item.page_number,
            section_heading=item.section_heading,
            excerpt_text=item.evidence_excerpt,
        )
        ok, verified = verify_citation_against_manifest(cit, index)
        if ok and verified is not None:
            validated_items.append(
                item.model_copy(
                    update={
                        "document_version": verified.document_version,
                        "page_number": verified.page_number,
                        "section_heading": verified.section_heading,
                        "evidence_excerpt": verified.excerpt_text,
                    }
                )
            )
    return EligibilityExtractionStructuredOutput(requirements=validated_items)


def validate_comparison_citations(
    output: ProposalComparisonStructuredOutput,
    pages: list[ExtractedPage],
    allowed_vendor_by_file: dict[str, str],
) -> ProposalComparisonStructuredOutput:
    """Guarantee every cited file belongs to the stated vendor and passes page grounding."""
    index = build_page_index(pages)
    validated_rows = []
    for row in output.comparisons:
        if row.evidence is None:
            validated_rows.append(
                row.model_copy(
                    update={
                        "evidence_status": "MISSING_EVIDENCE",
                        "missing_evidence_note": row.missing_evidence_note
                        or "No supporting document citation provided.",
                    }
                )
            )
            continue

        expected_vendor = allowed_vendor_by_file.get(row.evidence.stored_file_id)
        ok, verified = verify_citation_against_manifest(row.evidence, index)
        if not ok or verified is None or expected_vendor != row.vendor_reference:
            validated_rows.append(
                row.model_copy(
                    update={
                        "evidence_status": "MISSING_EVIDENCE",
                        "uncertainty_status": "HIGH",
                        "evidence": None,
                        "missing_evidence_note": (
                            "Cited file/page failed server manifest verification; treat as missing evidence and inspect manually."
                        ),
                    }
                )
            )
            continue

        validated_rows.append(row.model_copy(update={"evidence": verified}))

    return ProposalComparisonStructuredOutput(
        comparisons=validated_rows,
        human_review_status="PENDING_REVIEW",
    )
