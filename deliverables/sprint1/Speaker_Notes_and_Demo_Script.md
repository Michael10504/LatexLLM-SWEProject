# Speaker notes

Slides 5–7 form the compact local-AI section.

## Slide 1

This milestone covers backlog, implemented features/demo, architecture changes, formal testing, retrospective and tracked requirements/design revisions. Slides 5–7 are the three-slide Member 4 local-AI section. Recorded test evidence is from 30–31 October, not a fresh test run on the presentation date.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\README.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\VERIFICATION.md

## Slide 2

Selected sprint backlog: highest priority was runtime contract/spike, local adapter and offline development. High priority included input validation, five prompt templates and performance/resource evidence. Scope is the selected features, not the entire product backlog. Unit or fixture success does not prove live provider or Docker acceptance.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\INTEGRATION.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\VERIFICATION.md

## Slide 3

Sequence: snapshot selection; controller validation; main identity/project/role checks; worker validation; request-ID frames; read-only staged result. Python has no cloud fallback and blocks socket use. Cancel terminates the worker, forcing a cold load next time. The cloud path uses a separate native PDF picker and consent, per-account AES-GCM keys and a five-minute client/server timeout. The compiler keeps its separate 60-second limit. PDF.js legacy renderer/worker fixed the reproduced toHex incompatibility.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\apps\desktop\src\main\integration.ts
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\worker.py
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\INTEGRATION.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SDD_Local_AI_Design_Changes.md

## Slide 4

Demo: sign in with Local Only off, create a disposable project, paste valid.tex, compile with Docker sandbox label and show real source-derived PDF. Select prose and run grammar. Show original/proposal and unchanged source. Cancel a longer run. Reject an empty selection and exactly 1,001 words. Enable Local Only and show cloud blocked while local AI/compile work. With real Docker, paste error.tex, click an error log entry, then use cancel.tex and restore valid.tex. Save Gemini settings, choose a permitted PDF and obtain fresh consent. Do not present screenshot fixtures as model quality or sandbox evidence. Full walkthrough: docs/DEMO_GUIDE.md.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\DEMO_GUIDE.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\scripts\create_demo_fixtures.py
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\tests\desktop\application.test.cjs

## Slide 5

Local-AI slide 1 of 3. FR-03.1 five Sprint 1 tasks. FR-03.2 selected text only, empty input rejected without inference. FR-03.3 deferred. FR-03.4 local inference regardless of Local Only, private IPC allowed. FR-03.5 more than 1,000 words rejected. FR-03.6 removed as required acceptance but implemented optionally. FR-03.7 error/discard/preserve source. Shared model is Qwen3-4B Q4_K_M; optional private 1.7B outline specialist, shared-model fallback if absent. GPU budget is 1.5 GB, remaining layers/KV on CPU. Full old/new wording is in the SRS companion.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\local_ai.py
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\runtime\prompts.py
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\runtime\models.json
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SRS_Local_AI_Current_Requirements.md

## Slide 6

Local-AI slide 2 of 3. Formal test-design process: derive partitions, boundaries and states from requirements; define expected model-call and source-safety assertions; execute isolated fixtures; compare output; document failure/rerun. At 1,000 words only word validation passes; model context limits still apply. Decision table combines VIEWER/EDITOR/OWNER and empty/valid/oversized input. State transitions cover loading/generating/cancel/error/recovery. OOM is injected, not a physical GPU failure. Python socket tests are path evidence, not an OS firewall guarantee. Old loopback adapter fixtures are distinct from current Python IPC/Electron coverage.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\test_requirements.py
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\packages\ai-panel\tests\ws5-panel.test.cjs
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\Formal_Test_Cases_and_Results.csv

## Slide 7

Local-AI slide 3 of 3. NFR-04 numeric revision: warm first-token p95 <=15 s, median >=2 tokens/s, exact 150-word rewrite p95 <=60 s, cold first token <=30 s, >=20 measured warm runs excluding warmup and loading status. One cold observation was 31.0 s, exceeding the revised goal; warm first text was 1.0 s. Total durations were 32.886/3.808 s. Do not estimate true token rate from stream frames. NFR-06 admission is 1,430 MiB plus 256 MiB headroom, not a hard driver quota. Actual GPU had 4 GB; physical 2 GB coverage remains pending. NFR-07 original two-human acceptance is unestablished; the single AI-assisted revision is provisional. The historical report has conflicting pass labels and a notes 23/30 section; no quality pass is claimed. Next sprint: repeat benchmarks, peak VRAM logs, human review and Tasks 6–8.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\VERIFICATION.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\services\local-ai\requirements_report.txt
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SRS_Local_AI_Current_Requirements.md

## Slide 8

This is historical evidence, not a fresh all-green run. Total: 120+44+12+2+13+45+3+3+1=243. Source records preserve initial Windows sandbox temp/network failures and later 5-second project-hook timeouts. Commands: npm run build; npm test; npm run test:integration; npm run test:desktop; python -m unittest discover -s services/local-ai -p test_requirements.py; python -m unittest discover -s qa/ws5 -p test_evaluate.py. Use isolated DB/profiles. Recent targeted tests passed after five-minute cloud timeout change. No live Docker or successful Gemini paper summary acceptance is claimed.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\VERIFICATION.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\Testing_Execution_and_Results.md

## Slide 9

Evidence-based draft retrospective, not an invented team meeting. Shared workspace and explicit adapters enabled non-GPU development. The compile-IPC test passed while actual PDF rendering failed; a visible-canvas regression repaired that blind spot. Improve one revision register, acceptance scope and realistic startup/demo preparation. Proposed success criteria: Member 4 delivers >=20-run numeric benchmark and all-task memory logs; implement Tasks 6/7 selected-text contracts and Task 8 first-error compile-log fix; Member 5 and an independent reviewer supply quality ratings; integration covers missing/clean logs, sandbox test-compile and future diff accept/undo. Dates are intentionally not invented.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\VERIFICATION.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\qa\ws5\RETROSPECTIVE.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SDD_Local_AI_Design_Changes.md

## Slide 10

Deliverable tracking: SRS_Local_AI_Current_Requirements.md and SDD_Local_AI_Design_Changes.md are replacement sections preserving original IDs/documents. Speed numbers are warm first-token p95 / median token rate / 150-word rewrite p95 / cold first token. A conflicting historical measurement-only NFR-04 draft exists; this companion explicitly selects the later numeric summary. FR-03.6 was removed from required acceptance but remains optional implemented behavior. Original two-reviewer formal quality acceptance is not claimed. Institutional approval and sprint commitment are not invented.

Sources:
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SRS_Local_AI_Current_Requirements.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\deliverables\sprint1\SDD_Local_AI_Design_Changes.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\requirements\auth-and-server\Requirements_Specifications.md
D:\Fall 2026\software engineering\proj\LatexLLM-SWEProject\docs\requirements\auth-and-server\Design_Specification.md