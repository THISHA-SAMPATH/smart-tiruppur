# AICCoNS 2027 manuscript and verification package

The manuscript is an implementation-level case study pinned to repository commit `b1764c0d680f56d9a1d815a773fbb5c7d9e17084`. The separate technical audit is at `../aiccons-2027-technical-verification-audit.md`.

## Deliverables

- `AICCoNS2027_manuscript.pdf` — compiled 10-page CCIS/LLNCS paper.
- `AICCoNS2027_manuscript.docx` — editable Word version based on the official Springer CCIS Word template styles and page geometry. It is generated from the same content, but equation typography and pagination need final human review in Word.
- `paper.tex`, `references.bib`, `llncs.cls`, and `splncs04.bst` — complete LaTeX source and required class/bibliography style.
- `groundwater-registry-reconciliation.csv` and `reconcile_cgwb_registry.py` — supplementary comparison of all 33 embedded FIRKA rows with official CGWB Annexure I records.
- `technical-corrections.md`, `unresolved-issues.md`, and `submission-checklist.md` — revision record and remaining author actions.
- `AICCoNS2027_LaTeX_source.zip` — portable source bundle containing the source, class/style, references, and supplementary reconciliation files.

The official template archives are preserved separately in `springer-ccis-latex-template.zip` and `springer-ccis-word-template.zip`; extracted reference files are in `latex-template/` and `word-template/`. No application source, database, migrations, dependencies, or Git history were changed. The Word template archive supplied a macro-enabled `.docm`; the generated manuscript `.docx` removes macro and ribbon components.

## Registry corrected after the audited commit

The mismatch reported in the paper is a finding about commit `b1764c0d`. `lib/groundwater/firka-registry.ts` was later corrected to the Annexure I values. `groundwater-registry-reconciliation.csv` is the evidence for the audited commit, so do not regenerate it from a newer checkout. `reconcile_cgwb_registry.py` refuses to overwrite it unless given `--overwrite`.

## Build

Compile `paper.tex` with the included `llncs.cls` and `splncs04.bst`, run BibTeX using `references.bib`, then run LaTeX twice. This package was compiled with the locally available MiKTeX tools; no package installation was performed. It produced a 10-page PDF with no undefined citations. Some overfull-box warnings remain in the TeX log, primarily from long table entries and identifiers; inspect table fit in the final submission PDF.

Author and affiliation placeholders remain. Fill them in and recheck page count, all tables/equations, declarations, conference requirements, and the unresolved issues before submission.
