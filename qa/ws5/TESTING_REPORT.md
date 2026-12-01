# Sprint 2 formal testing report

Member 5 · 29 November 2026 · Desktop baseline 0f15aac · WS4 runtime 994d3a2

The desktop review flow preserved the source until acceptance. A single Ctrl+Z restored the original document after two changes of different lengths. The quality archive contains 240 local outputs. Live desktop shadow compiles passed for Tasks 6–8. The AI-assisted review of the original 240 local outputs is complete. Cloud-paper evidence remains open.

## Execution record

| Requirement | Method and expected result | Observed result |
|---|---|---|
| FR-04.1–04.2 | Compare words with whitespace preserved. Stage changes at their original offsets, reject one hunk and accept the others in one transaction. | Component test passed using the production review controls, the editor hook and CodeMirror history. The unchanged middle hunk survived. Reject all preserved the original. |
| FR-04.3–04.4 | Change the document revision after staging and attempt acceptance. | Acceptance disabled and the panel requested a rerun. The apply path also checks SHA-256, project, file and role. |
| Historical comparison | Compare a saved milestone with unsaved text, close it and inspect the current buffer. | Native Electron test displayed both buffers using the Version History payload and verified single-step restore undo. |
| NFR-01 | Ten scripted desktop trials, two each for notes, outline, clarity, tone and grammar. Select text by dragging, press the task button, click Accept all, then undo. | All ten passed with the recorded-response worker. Three mouse actions per trial. These are automation results. Live desktop trials for Tasks 6–8 also passed. Table and caption each used a mouse selection gesture, the task button and Accept all. Repair used the task button and Accept all after an initial compile. These are scripted trials. |
| FR-03 and NFR-04 UI | Exercise task selection, 1,000/1,001-word boundary, progress, cancellation, stale chunks, failure and retry. | Twelve panel tests passed. The ten desktop trials also verified that streaming left the buffer intact until acceptance. |
| Tasks 6–8 | Send a two-row CSV, temperature description and first-error repair through the actual Python worker. | Table preserved Alpha 12 and Beta 15. Local Qwen caption preserved the rise from 20 to 25 degrees. Repair changed the reported textbff typo to textbf. |
| TR-01.1 | Hold acceptance while validating the candidate. Change the accepted subset and refuse a failed partial compile. | Controlled partial-batch validation passed. In live Electron with Docker Desktop, all three valid proposals compiled on temporary project copies before acceptance. The buffer and original file still matched the source at that point. After acceptance, each project built and one Ctrl+Z restored the original buffer. A caption outside a figure failed with a compiler diagnostic and kept Accept disabled. |
| Concurrent project access | Run the existing WS1 suite against its temporary database and HTTP service. | 22/22 passed, including competing pushes, conflict ordering, access revocation and interrupted upload. This verifies the repository-sync collaboration model in the SRS. |
| NFR-07 harness | Verify workbook creation, fixed case counts, export, incomplete reviews, failures and stub exclusion. | Eleven Python tests passed. The eight-task dry run produced eight labelled stub records. The archive import prepared 240 real historical records with empty reviewer columns and 20 paper slots. |

Environment was Windows, Node 26.13 and Python 3.14 for QA tooling. The real caption worker used the existing local model environment and Qwen3-4B Q4_K_M with 14 GPU layers. Its output is a smoke check. WS4's cold and warm timing measurements are recorded separately in its verification report. The local Docker Engine was 29.9.3 with the project's pinned TeX Live image. All ten compiler smoke checks passed, covering PDF generation, error location, timeout cleanup, cancellation and retention of the last successful PDF.

## Local output quality

WS4's provisional AI-assisted review accepted 233 of 240 outputs unchanged. In task order, the counts were 30, 24, 29, 30, 30, 30, 30 and 30 out of 30. Each group reached the 24/30 development threshold. WS4 recorded successful controlled compiles for all 60 tables and captions and all 30 repaired copies. The repair cases cover three typo rules. These results come from the archived WS4 run. [Case archive](https://github.com/Michael10504/LatexLLM-SWEProject/blob/994d3a25d2b5041047b8875714e8878ad24b74f5/local%20ai/APPENDIX_A_240_CASES.jsonl) · [Evaluation method and measurements](https://github.com/Michael10504/LatexLLM-SWEProject/blob/994d3a25d2b5041047b8875714e8878ad24b74f5/local%20ai/FINAL_REQUIREMENTS_AND_RESULTS.md)

Under the updated AI-review requirement reported by Mariam, Codex reviewed all 240 original saved outputs. Dollar signs were ignored for semantic scoring. The review found 233 usable outputs, with all eight groups meeting 24 out of 30. This review uses the archived Docker verdicts and retains the original cases and outputs. The paper manifest still needs the selected PDFs and actual summaries for AI-assisted evaluation. [Review summary](evidence/member4-ai-review.md) · [Per-case decisions](evidence/member4-ai-review.csv)

## Reproduction

From the workspace root, install the locked dependencies and build the desktop app with its workspace dependencies. Run the checks below. The Electron test requires its native SQLite binary. The live compile gate requires the team's Docker image. The real model can be located through LOCAL_AI_MODEL_DIR.

~~~text
npm run build
npm run test -w @latexllm/ai-panel
node --test apps/desktop/tests/diff-review.test.cjs
node --test tests/desktop/version-history.test.cjs
npm run test -w @latexllm/server -- sprint2.collaboration.test.ts
python -B -m unittest discover -s qa/ws5
python qa/ws5/run_evaluation.py --output .cache/ws5/new-run
python qa/ws5/import_appendix.py PATH_TO_APPENDIX_JSONL .cache/ws5/new-review
python qa/ws5/evaluate.py summary .cache/ws5/new-review/reviews.csv
~~~

Use a fresh output directory for each run.

### Local AI regression verification

On 1 December 2026, the regression script passed all 47 checks after it was synced with Member 4's eight-task runtime. The additional Sprint 2 verifier passed all nine acceptance checks. The live desktop test passed for table, caption and syntax repair. The live Qwen fixture run produced 22 passing responses and nine expected boundary outcomes. Its remaining case, `tone-formal-baseline`, triggered the GPU memory guard and passed on a CPU retry. The archived 240-case review remains the record of that earlier run.

From the repository root, run these commands in PowerShell. The first command that runs tests should end with `Ran 56 tests` and `OK`. The direct script should print `Unit checks: 47; success=True`.

~~~powershell
cd services/local-ai
python -B -m unittest -v test_requirements verify_sprint2
python -B test_requirements.py --report verified_requirements.txt
~~~

### Live Docker acceptance check

Run from the workspace root with Docker Desktop running. Point LOCAL_AI_MODEL_DIR at the Qwen model folder and set LTX_PYTHON if using a separate model environment. The test launches a temporary Electron profile.

~~~text
docker build -t ltx-sandbox:1 packages/compile-service/docker
npm run smoke:compile -w @latexllm/compile-service
node --test qa/ws5/live-latex.test.cjs
~~~
