# Sprint 2 formal testing report

Member 5 · 29 November 2026 · Desktop baseline 0f15aac · WS4 runtime 994d3a2

The desktop review flow preserved the source until acceptance. A single Ctrl+Z restored the original document after two changes of different lengths. The quality archive contains 240 local outputs. Independent human scoring, cloud-paper evidence and a live desktop shadow compile remain open.

## Execution record

| Requirement | Method and expected result | Observed result |
|---|---|---|
| FR-04.1–04.2 | Compare words with whitespace preserved. Stage changes at their original offsets, reject one hunk and accept the others in one transaction. | Component test passed using the production review controls, the editor hook and CodeMirror history. The unchanged middle hunk survived. Reject all preserved the original. |
| FR-04.3–04.4 | Change the document revision after staging and attempt acceptance. | Acceptance disabled and the panel requested a rerun. The apply path also checks SHA-256, project, file and role. |
| Historical comparison | Compare a saved milestone with unsaved text, close it and inspect the current buffer. | Native Electron test displayed both buffers using the Version History payload and verified single-step restore undo. |
| NFR-01 | Ten scripted desktop trials, two each for notes, outline, clarity, tone and grammar. Select text by dragging, press the task button, click Accept all, then undo. | All ten passed with the recorded-response worker. Three mouse actions per trial. These are automation results. Participant observations and click counts for Tasks 6–8 are outstanding. |
| FR-03 and NFR-04 UI | Exercise task selection, 1,000/1,001-word boundary, progress, cancellation, stale chunks, failure and retry. | Twelve panel tests passed. The ten desktop trials also verified that streaming left the buffer intact until acceptance. |
| Tasks 6–8 | Send a two-row CSV, temperature description and first-error repair through the actual Python worker. | Table preserved Alpha 12 and Beta 15. Local Qwen caption preserved the rise from 20 to 25 degrees. Repair changed the reported textbff typo to textbf. |
| TR-01.1 | Hold acceptance while validating the candidate. Change the accepted subset and refuse a failed partial compile. | Controlled validation test passed. Production uses the Docker compile service on a temporary project copy. Docker was unavailable on this host. Live full-project validation is pending. |
| Concurrent project access | Run the existing WS1 suite against its temporary database and HTTP service. | 22/22 passed, including competing pushes, conflict ordering, access revocation and interrupted upload. This verifies the repository-sync collaboration model in the SRS. |
| NFR-07 harness | Verify workbook creation, fixed case counts, export, incomplete reviews, failures and stub exclusion. | Eleven Python tests passed. The eight-task dry run produced eight labelled stub records. The archive import prepared 240 real historical records with empty reviewer columns and 20 paper slots. |

Environment was Windows, Node 26.13 and Python 3.14 for QA tooling. The real caption worker used the existing local model environment and Qwen3-4B Q4_K_M with 14 GPU layers. Its output is a smoke check. WS4's cold and warm timing measurements are recorded separately in its verification report.

## Local output quality

WS4's provisional AI-assisted review accepted 233 of 240 outputs unchanged. In task order, the counts were 30, 24, 29, 30, 30, 30, 30 and 30 out of 30. Each group reached the 24/30 development threshold. WS4 recorded successful controlled compiles for all 60 tables and captions and all 30 repaired copies. The repair cases cover three typo rules. These results come from the archived WS4 run. [Case archive](https://github.com/Michael10504/LatexLLM-SWEProject/blob/994d3a25d2b5041047b8875714e8878ad24b74f5/local%20ai/APPENDIX_A_240_CASES.jsonl) · [Evaluation method and measurements](https://github.com/Michael10504/LatexLLM-SWEProject/blob/994d3a25d2b5041047b8875714e8878ad24b74f5/local%20ai/FINAL_REQUIREMENTS_AND_RESULTS.md)

For formal dual review, record two independent decisions per case and reasons for needed edits. Count minor edits only when meaning is preserved and at most 10% of output words need editing. A group passes with at least 24/30 local outputs or 16/20 summaries rated usable by both reviewers. The paper manifest still needs the selected PDFs, permissions, expected points, actual summaries and reviewer decisions.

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

Use a fresh output directory for each run. For the outstanding Docker gate, open a project with the sandbox running, generate a table and caption in valid insertion contexts, then compile a file containing a known typo and request its repair. Record the validator verdict, applied hunk set, resulting build, and the original buffer after one undo. Repeat with a deliberately invalid candidate and confirm that acceptance stays disabled.
