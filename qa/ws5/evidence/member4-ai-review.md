# AI-assisted review of the original 240 local AI cases

Review date: 30 November 2026

The review uses the team’s updated AI-review requirement as described by Mariam. Codex assessed the archived sources and outputs with task-specific criteria. Dollar signs were ignored for semantic scoring as requested. For table, caption and repair, the compiler verdicts come from the existing archive. The original tests and workbook are retained.

| Task | Usable | Unusable | 24/30 target |
| --- | ---: | ---: | --- |
| Notes | 30 | 0 | Met |
| Outline | 24 | 6 | Met |
| Clarity | 29 | 1 | Met |
| Tone | 30 | 0 | Met |
| Grammar | 30 | 0 | Met |
| Table | 30 | 0 | Met |
| Caption | 30 | 0 | Met |
| Latex | 30 | 0 | Met |

Usable overall: **233/240**.

Dropped pilot topics: outline-01, outline-04, outline-05, outline-08, outline-19, outline-26, clarity-19. A named pilot is part of the source meaning. The outputs still retain the sample count and caveat. The overall and per-task totals match the earlier provisional results.

Archive commit: `994d3a25d2b5041047b8875714e8878ad24b74f5`. SHA-256: `a87242ecb683e75658394eef7ada41e009c63cc453cdf8c25f7a388d9ad56e86`.

[Per-case decisions and reasons](member4-ai-review.csv)

The paths in the decision CSV point to the imported local case folder. To recreate that folder on another checkout, download the original JSONL archive and run `python qa/ws5/import_appendix.py PATH_TO_APPENDIX_JSONL .cache/ws5/sprint2-review`. [Original case archive](https://github.com/Michael10504/LatexLLM-SWEProject/blob/994d3a25d2b5041047b8875714e8878ad24b74f5/local%20ai/APPENDIX_A_240_CASES.jsonl)
