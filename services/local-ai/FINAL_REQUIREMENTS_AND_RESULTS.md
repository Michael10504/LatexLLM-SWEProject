# Final local AI requirements and verification across both sprints

Scope: standalone local AI in the `local ai` folder. Sprint 1 delivered Tasks 1–5. Sprint 2 added Tasks 6–8 and standardized inference on Qwen3-4B Q4_K_M. Use the requirement statements below in the SRS and the sprint results in the testing section.

## FR-03.1 — Task catalog and model [D, T]

**Final wording.** The standalone runtime shall provide exactly eight tasks: organize notes, write a section outline, rewrite for clarity, adjust academic tone, check grammar, insert a LaTeX table, write a figure caption, and fix LaTeX syntax. Qwen3-4B Q4_K_M shall be the only model used for inference. Deterministic parsing, rendering, and repair rules may run without inference.

- **Sprint 1 PASS** for its five-task scope. Menu, task dispatch, and live outputs covered Tasks 1–5.
- **Sprint 2 PASS.** `test_exact_menu_and_registry` checked the exact ordered catalog and shared model. Live Qwen ran Tasks 1–7, and Task 8 ran the typo-rule path. A mock exercised Task 8's model fallback.

## FR-03.2 — Selection input [T]

**Final wording.** Tasks 1–7 shall use the supplied text selection as their input. An empty or whitespace-only selection shall ask the user to select text and shall stop before model invocation. Task 6 shall render a LaTeX table from the selection. Task 7 shall render a LaTeX caption from a selected figure environment or description.

- **Sprint 1 PASS.** Empty selection and selection-only tests covered Tasks 1–5.
- **Sprint 2 PASS.** `test_empty_selection_never_loads_for_tasks_1_to_7` checked seven whitespace cases with zero model loads. Equivalent CSV and JSON rendered identical escaped LaTeX. A mocked caption test verified the figure reached the prompt. The live table and caption compiled.

## FR-03.3 — Compile-log repair [T]

**Final wording.** Task 8 shall use the latest supplied compile log regardless of the selection. For the first reported error with a source location, it shall propose a change to the affected source line. If no log exists, it shall ask the user to compile first. If the log has no errors, it shall report that outcome. Neither case shall invoke the model. An error without a source location shall request a log with line numbers.

- **Sprint 1 DEFERRED.**
- **Sprint 2 PASS.** Missing and clean logs produced the expected messages with zero loads. A two-error log produced the same first-line-only fix with and without a selection. A mocked model saw only the first diagnostic and its line. A real undefined-command fixture failed before repair, its proposed copy compiled, and its original bytes stayed unchanged.

## FR-03.4 — Local execution [T, I]

**Final wording.** Local AI tasks shall execute on the user's device without sending their input or output to external destinations, regardless of Local Only mode. In-process inference from a local model file is allowed.

- **Sprint 1 PASS at runtime scope.** The offline guard rejected external and loopback Python socket connections during the local inference test.
- **Sprint 2 PASS at runtime scope.** `test_fr04_inference_blocks_external_and_loopback_sockets` passed in the regression rerun. Tasks 6–8 run through the same CLI guard and use in-process inference or deterministic helpers. This is component evidence from the Python process.

## FR-03.5 — Selection size [T]

**Final wording.** Tasks 1–7 shall reject selected input above 1,000 words, ask for a smaller selection, and stop before model invocation.

- **Sprint 1 PASS.** Boundary testing accepted 1,000 words and rejected 1,001. Supplemental notes could not bypass the limit.
- **Sprint 2 PASS.** `test_selection_boundaries` passed again. Tasks 6 and 7 use the same selection validator before parsing or inference. Task 8 takes a compile log and falls outside the selection boundary.

## FR-03.6 — Removed

Removed by request in Sprint 1. Remained removed in Sprint 2. Cancellation is outside acceptance for both sprints.

## FR-03.7 — Failure and document safety [T]

**Final wording.** When the local model is unavailable or fails, the runtime shall display a clear error, discard the failed result, and leave the original source unchanged.

- **Sprint 1 PASS.** Injected unavailability and generation failure produced an error and preserved source bytes.
- **Sprint 2 PASS.** Missing-model caption and grammar tests preserved the fixture. The OOM-style CLI test showed an error and discarded the result. The repair smoke test also preserved the original file.

## NFR-04 — Local performance [T]

**Final Sprint 2 wording.** Record the model, device, context and offload configuration. Record first visible output for a cold request and first visible output and completion time for at least three warm requests. Record the completion time of a clarity rewrite on an exact 150-word selection.

- **Sprint 1 PASS under its numerical revision.** Across 20 warm runs, p95 first token was 0.428 s (limit 15 s), median output rate was 5.741 tokens/s (minimum 2), and p95 150-word rewrite was 35.315 s (limit 60 s). Cold first token took 12.740 s (limit 30 s), and loading status appeared. This run used the actual 4 GB GTX 1650 and automatic offload.
- **Sprint 2 PASS under its measurement-reporting revision.** The cold request produced visible text in 8.663 s. Three warm requests produced visible text in 0.211, 0.279, and 0.296 s and completed in 0.895, 1.666, and 1.357 s. The 150-word rewrite completed in 8.465 s. Sprint 2 did not rerun the 20-run numerical benchmark.

## NFR-06 — Adaptive resource use [T]

**Final wording.** Cap context at 4,096 tokens. Select the largest estimated GPU layer count that fits the 1,430 MiB AI admission budget and leaves a 256 MiB free-device reserve. Run remaining layers on CPU. If telemetry, the GPU backend, or safe GPU loading is unavailable, fall back to CPU-only execution when system RAM permits. Verify the admission and fallback policy and record the observed configuration.

- **Sprint 1 PASS for policy and CPU execution.** Controlled memory and context tests passed. All five tasks completed in CPU-only mode on the test machine.
- **Sprint 2 PASS for policy and recorded configuration.** A 4,097-token context was rejected. Tests verified lower offload when free memory dropped and CPU fallback when telemetry or GPU loading failed. Live Qwen used 14 of 37 GPU layers, estimated at 1,373 MiB. The tests used a physical 4 GB card. A physical 2 GB card and measured peak VRAM were outside these results.

## NFR-07 — Output quality and LaTeX correctness [T]

**Final wording with the 30-case criterion restored.** Evaluate 30 distinct development cases for each of the eight local AI tasks (240 total). Record the input, output, decision and reason per case. At least 24 of 30 outputs per task shall preserve the input's meaning and be usable unchanged or after edits to at most 10% of the output words. Identify the evaluation method and label AI-assisted semantic ratings as provisional. For Tasks 6 and 7, verify that the generated LaTeX compiles in a controlled document. For Task 8, each case shall include a source and compile log, and an accepted proposal shall compile without the reported error while leaving the original source unchanged.

- **Sprint 1 PASS under its five-task, provisional AI-assisted criterion.** The recorded results were notes **29/30**, outline **28/30**, clarity **30/30**, academic tone **30/30**, and grammar **30/30**. All five exceeded 24/30. The outline's automatic check passed only 1/30, so the 28/30 figure is specifically the provisional semantic rating. Earlier notes scored 23/30; the final Sprint 1 result followed prompt refinement on the same development set.
- **Sprint 2 PASS for functional smoke verification.** The generated table and caption compiled. The original repair fixture failed with the reported error and the proposed copy compiled. The original source stayed unchanged.
- **Final eight-task NFR-07 PASS under the provisional AI-assisted development criterion.** All 240 cases ran, and all passed their automatic assertions. Accepted unchanged: notes 30/30, outline 24/30, clarity 29/30, academic tone 30/30, grammar 30/30, table 30/30, caption 30/30, and repair 30/30. Seven outputs omitted the pilot topic and were conservatively rejected. All 60 generated table/caption fragments compiled, and all 30 repairs compiled after the original failed with the expected error. All original repair sources stayed unchanged. These synthetic repair cases exercise three supported typo rules. The Qwen repair fallback is covered by a mock and the prose-to-table path by the separate live smoke fixture.

## Test code and evidence

- Sprint 1: `test_requirements.py`, `test_cases/`, and `requirements_report.txt` (historical numerical benchmark, CPU-only runs, and per-case quality evidence).
- Sprint 2: `verify_sprint2.py`, `SPRINT2_VERIFICATION.md`, and `sprint2_live_results.json` (acceptance tests, live timings and compiler evidence).
- From the local AI folder, run `python -m unittest discover -p test_requirements.py` and `python verify_sprint2.py`. Run `python verify_sprint2.py --live` with the local Qwen model and pdflatex for fresh Sprint 2 smoke evidence.

## Appendices

- [Appendix A — 240 prompts, responses, checks and review decisions](APPENDIX_A_240_CASES.md) · [Raw records and compiler logs](APPENDIX_A_240_CASES.jsonl)
- [Appendix B — Verification evidence by requirement](APPENDIX_B_VERIFICATION.md)
