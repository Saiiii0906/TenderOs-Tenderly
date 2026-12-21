from __future__ import annotations

import csv
import io
from dataclasses import dataclass

from docx import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
from openpyxl import load_workbook
from pypdf import PdfReader

from app.schemas import ExtractedPage
from app.security import detect_prompt_injection, redact_sensitive_pii

MAX_TEXT_PER_FILE_CHARS = 80_000


@dataclass
class ExtractionOutcome:
    pages: list[ExtractedPage]
    warnings: list[str]


def extract_document_pages(
    *,
    stored_file_id: str,
    filename: str,
    document_version: int,
    raw_bytes: bytes,
    vendor_ref: str | None = None,
) -> ExtractionOutcome:
    """Safely extract text per page/section from PDF, DOCX, XLSX, or CSV objects."""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    warnings: list[str] = []
    pages: list[ExtractedPage] = []
    total_chars = 0

    def append_page(page_num: int, section: str, raw_text: str) -> None:
        nonlocal total_chars
        normalized = raw_text.strip()
        if not normalized:
            return
        remaining = MAX_TEXT_PER_FILE_CHARS - total_chars
        if remaining <= 0:
            return
        clipped = normalized[:remaining]
        total_chars += len(clipped)
        flagged = detect_prompt_injection(clipped)
        redacted = redact_sensitive_pii(clipped)
        pages.append(
            ExtractedPage(
                stored_file_id=stored_file_id,
                filename=filename,
                document_version=document_version,
                page_number=page_num,
                section_heading=section[:160],
                text=redacted,
                vendor_ref=vendor_ref,
                injection_flagged=flagged,
            )
        )

    try:
        if ext == "pdf":
            reader = PdfReader(io.BytesIO(raw_bytes))
            if reader.is_encrypted:
                warnings.append(f"{filename}: encrypted PDF cannot be read cleanly.")
                return ExtractionOutcome(pages=[], warnings=warnings)
            for idx, page in enumerate(reader.pages, start=1):
                if total_chars >= MAX_TEXT_PER_FILE_CHARS:
                    warnings.append(f"{filename}: truncated extraction at {MAX_TEXT_PER_FILE_CHARS} characters.")
                    break
                txt = page.extract_text() or ""
                append_page(idx, f"Page {idx}", txt)
            if not pages:
                warnings.append(
                    f"{filename}: PDF contains no extractable text (possibly scanned image-only PDF)."
                )
        elif ext == "docx":
            doc = DocxDocument(io.BytesIO(raw_bytes))
            blocks: list[str] = []
            buffered_chars = 0
            for child in doc.element.body.iterchildren():
                if buffered_chars >= MAX_TEXT_PER_FILE_CHARS:
                    warnings.append(f"{filename}: truncated extraction at {MAX_TEXT_PER_FILE_CHARS} characters.")
                    break
                if isinstance(child, CT_P):
                    text = Paragraph(child, doc).text.strip()
                    if text:
                        blocks.append(text)
                        buffered_chars += len(text) + 1
                elif isinstance(child, CT_Tbl):
                    table = Table(child, doc)
                    for row in table.rows:
                        cells = [c.text.strip() for c in row.cells if c.text.strip()]
                        if cells:
                            line = " | ".join(cells)
                            blocks.append(line)
                            buffered_chars += len(line) + 1
                            if buffered_chars >= MAX_TEXT_PER_FILE_CHARS:
                                break
            joined = "\n".join(blocks)
            if not joined:
                warnings.append(f"{filename}: DOCX contains no extractable text.")
            else:
                chunk_size = 3500
                for idx in range(0, len(joined), chunk_size):
                    if total_chars >= MAX_TEXT_PER_FILE_CHARS:
                        break
                    page_num = (idx // chunk_size) + 1
                    append_page(page_num, f"Section {page_num}", joined[idx : idx + chunk_size])
        elif ext == "csv":
            decoded = raw_bytes.decode("utf-8", errors="replace")
            rows: list[str] = []
            buffered_chars = 0
            for r in csv.reader(io.StringIO(decoded)):
                if not any(r):
                    continue
                line = " | ".join(r)
                rows.append(line)
                buffered_chars += len(line) + 1
                if buffered_chars >= MAX_TEXT_PER_FILE_CHARS:
                    warnings.append(f"{filename}: truncated extraction at {MAX_TEXT_PER_FILE_CHARS} characters.")
                    break
            joined = "\n".join(rows)
            if joined:
                append_page(1, "CSV Table", joined)
            else:
                warnings.append(f"{filename}: CSV file is empty.")
        elif ext == "xlsx":
            wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
            for idx, sheet_name in enumerate(wb.sheetnames, start=1):
                if total_chars >= MAX_TEXT_PER_FILE_CHARS:
                    warnings.append(f"{filename}: truncated extraction at {MAX_TEXT_PER_FILE_CHARS} characters.")
                    break
                ws = wb[sheet_name]
                lines: list[str] = []
                sheet_chars = 0
                remaining = MAX_TEXT_PER_FILE_CHARS - total_chars
                for row in ws.iter_rows(values_only=True):
                    vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                    if vals:
                        line = " | ".join(vals)
                        lines.append(line)
                        sheet_chars += len(line) + 1
                        if sheet_chars >= remaining:
                            warnings.append(
                                f"{filename}: truncated extraction at {MAX_TEXT_PER_FILE_CHARS} characters."
                            )
                            break
                if lines:
                    append_page(idx, f"Sheet: {sheet_name}", "\n".join(lines))
            if not pages:
                warnings.append(f"{filename}: XLSX workbook has no extractable cell text.")
        else:
            warnings.append(f"{filename}: unsupported extraction extension '{ext}'.")
    except Exception as exc:
        warnings.append(f"{filename}: malformed file skipped ({type(exc).__name__}).")
        return ExtractionOutcome(pages=[], warnings=warnings)

    return ExtractionOutcome(pages=pages, warnings=warnings)
