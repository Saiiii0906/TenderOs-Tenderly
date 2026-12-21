from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    """Base model compatible with OpenAI Responses API strict JSON Schema."""

    model_config = ConfigDict(extra="forbid")


class SourceCitation(StrictModel):
    stored_file_id: str = Field(..., description="Exact UUID of the authorized input document")
    document_version: int = Field(..., ge=0)
    page_number: int = Field(..., ge=1)
    section_heading: str = Field(..., min_length=1, max_length=200)
    excerpt_text: str = Field(..., min_length=1, max_length=600)


class SummaryMilestone(StrictModel):
    label: str = Field(..., min_length=1, max_length=120)
    value: str = Field(..., min_length=1, max_length=200)
    evidence: SourceCitation


class SummaryHighlight(StrictModel):
    topic: str = Field(..., min_length=1, max_length=120)
    summary: str = Field(..., min_length=1, max_length=600)
    evidence: SourceCitation


class SummaryAmbiguity(StrictModel):
    issue: str = Field(..., min_length=1, max_length=400)
    impact: Literal["HIGH", "MEDIUM", "LOW"]


class TenderSummaryStructuredOutput(StrictModel):
    executive_overview: str = Field(..., min_length=10, max_length=2000)
    contract_type: Literal["GOODS", "WORKS", "SERVICES", "MIXED"]
    envelope_mode: Literal["SINGLE", "TWO_ENVELOPE"]
    key_milestones: list[SummaryMilestone] = Field(default_factory=list)
    scope_highlights: list[SummaryHighlight] = Field(default_factory=list)
    ambiguities_or_missing_info: list[SummaryAmbiguity] = Field(default_factory=list)


class ExtractedRequirementItem(StrictModel):
    code: str = Field(..., min_length=2, max_length=40)
    category: Literal["LEGAL", "FINANCIAL", "EXPERIENCE", "CERTIFICATION", "COMMERCIAL"]
    title: str = Field(..., min_length=3, max_length=300)
    mandatory_status: Literal["MANDATORY", "OPTIONAL", "UNKNOWN"]
    threshold_text: str | None = Field(default=None, max_length=240)
    required_evidence: str | None = Field(default=None, max_length=240)
    stored_file_id: str
    document_version: int = Field(..., ge=0)
    page_number: int = Field(..., ge=1)
    section_heading: str = Field(..., min_length=1, max_length=200)
    evidence_excerpt: str = Field(..., min_length=1, max_length=600)
    uncertainty_status: Literal["CERTAIN", "AMBIGUOUS", "INCOMPLETE"]


class EligibilityExtractionStructuredOutput(StrictModel):
    requirements: list[ExtractedRequirementItem] = Field(default_factory=list)


class ComparisonVendorAssessment(StrictModel):
    criterion_id: str
    criterion_title: str
    vendor_reference: str
    evidence_status: Literal["FOUND", "PARTIAL", "MISSING_EVIDENCE", "CONFLICT"]
    uncertainty_status: Literal["LOW", "MEDIUM", "HIGH"]
    observation: str = Field(..., min_length=3, max_length=800)
    missing_evidence_note: str | None = Field(default=None, max_length=500)
    evidence: SourceCitation | None = None


class ProposalComparisonStructuredOutput(StrictModel):
    comparisons: list[ComparisonVendorAssessment] = Field(default_factory=list)
    human_review_status: Literal["PENDING_REVIEW"]


class ExtractedPage(StrictModel):
    stored_file_id: str
    filename: str
    document_version: int
    page_number: int
    section_heading: str
    text: str
    vendor_ref: str | None = None
    injection_flagged: bool = False
