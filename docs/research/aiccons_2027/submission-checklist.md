# AICCoNS 2027 Submission Checklist

## Verified requirements

- AICCoNS 2027 call requests Springer CCIS format, English, 7–13 pages; the page count includes the complete formatted paper unless the conference states otherwise. Conference information: <https://aiccons.com/call-for-papers/> (accessed 13 December 2026).
- Springer proceedings instructions apply to CCIS and provide official LaTeX and Word templates: <https://link.springer.com/series/558/information-for-authors-and-editors>.
- The official Springer proceedings LaTeX ZIP is retained in this package. It includes `llncs.cls`, `splncs04.bst`, sample source, and `llncsdoc.pdf`. The official Word template ZIP is also retained; its supplied manuscript template is `.docm`.
- The template uses Springer’s `llncs` proceedings class, A4 page, one-column proceedings layout. The class controls text block and typography; do not set custom margins/fonts or add manual page dimensions. The associated AICCoNS page limit is distinct from Springer’s generic guidance.

## Before submission

- [ ] Replace author and affiliation placeholders; identify one corresponding author and provide the requested email.
- [ ] Confirm author order, consent, ORCIDs (if available), funding, acknowledgments, conflicts, and required ethics/data statements.
- [ ] Review `groundwater-registry-reconciliation.csv` (all 33 rows) and keep the registry mismatch prominent. Do not label the embedded registry as a verified CGWB transcription.
- [ ] Attach original validation result JSON, run report, and evidence captures if reporting the historical 27-case account. Keep it separate from 0/27 manual protocol status.
- [ ] Resolve or retain as explicit unresolved disclosures the 0.1 ham and 0.01 Mangalam discrepancies; never silently overwrite recorded results.
- [ ] Check all author-year/source details and citation ordering in the final generated PDF.
- [ ] Compile LaTeX from the included `.tex`, `.bib`, `.cls`, and `.bst`; ensure no missing references, overfull boxes, or substituted fonts.
- [ ] Confirm the final PDF is between 7 and 13 pages inclusive, including references, and that DOCX and PDF match in content.
- [ ] Inspect equations, tables, symbol encoding, page breaks, and contrast at normal zoom; verify the table captions/headings follow the class template.
- [ ] Run the conference similarity/originality check and confirm the earlier unpublished manuscript is not duplicated; retain a substantially original text and proper disclosure if required.
- [ ] Confirm current CMT submission details and deadlines on the official 2027 call page before upload; no submission, publication, or upload is performed by this package generation.

