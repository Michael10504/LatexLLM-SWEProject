# Sprint 2 local AI verification

Executed 13 November 2026 in the standalone local ai runtime. Nine acceptance tests and 45 legacy regression tests passed. The live Qwen run and controlled compiler checks passed.

After the terminal input update, reran all nine acceptance tests and 30 targeted regression tests. Terminal smoke checks covered single-line JSON, multiline CSV, a missing compile log and interactive repair using file paths. The live GPU and compiler measurements below are from the original run.

## Revised requirements and results

### FR-03.1

The CLI shall expose exactly eight tasks: organize notes, section outline, clarity rewrite, academic tone, grammar, LaTeX table, figure caption and LaTeX syntax repair. Qwen3-4B Q4_K_M is the only permitted model in the runtime registry. Deterministic parsing and repairs may bypass inference.

**Tests and observations**

- `test_exact_menu_and_registry` compared the ordered task IDs with the required eight and checked that every task and registry entry resolved to the same Qwen3-4B Q4_K_M file.
- The live suite ran each of Tasks 1–7 with its own input. Task 8 used the typo rule. `test_repair_fallback_receives_first_error_and_only_its_line` exercised the model repair branch with a mock response.

**PASS.** All eight choices appeared. Every inference task resolved to Qwen3-4B Q4_K_M.

### FR-03.2

Tasks 1–7 shall consume only selected text, reject empty or whitespace-only selections and reject selections above 1,000 words before inference. Task 6 shall return a LaTeX tabular fragment. Task 7 shall return a LaTeX caption from a selected figure environment or description.

**Tests and observations**

- `test_empty_selection_never_loads_for_tasks_1_to_7` sent whitespace to each task and verified the select-text error and zero calls to the loader. `test_selection_boundaries` accepted exactly 1,000 words and rejected 1,001. `test_fr02_notes_cannot_replace_selected_text` checked that supplemental notes cannot replace the selection.
- `test_csv_and_json_render_the_same_escaped_table` supplied the same rows in both formats, including `A&B` and `12%`. Both produced identical escaped LaTeX without loading the model. The live prose case extracted Alpha = 12 and Beta = 15 using Qwen.
- `test_caption_consumes_selected_figure_and_escapes_text` checked the model prompt for the selected figure environment and expected `\caption{Accuracy reached 95\%.}`. The live description case returned a caption about temperature rising from 20 to 25 degrees.
- A terminal smoke test submitted one-line JSON by pressing Enter and the same rows as multiline CSV using `.end`. Both returned the same `tabular` result.

**PASS.** Invalid selections were rejected. The table preserved both scores. The caption described the selected temperature plot. Both compiled.

### FR-03.3

Task 8 shall use the latest supplied compile log regardless of selection and propose a change to the first reported error's source line. A missing log shall prompt compilation. A clean log shall report no errors. Neither path invokes the model. The user supplies the affected source file, and the runtime returns a proposal.

**Tests and observations**

- `test_missing_and_clean_log_never_load` expected “Compile first” for a missing log and “No errors” for a clean log. The mock loader received no calls. The interactive CLI also reported “Compile first” when Enter was pressed at the log prompt without a path.
- `test_first_error_only_with_and_without_selection` supplied a two-error log. Both runs fixed `\textbff` on the first line and left `\textitt` on the second line unchanged.
- `test_repair_fallback_receives_first_error_and_only_its_line` supplied a warning, a `Missing $ inserted` error and a later error. It checked that the mock model received the first error and its line, and that the proposal changed only that line to `$x_1$`.
- The live compiler fixture reported `Undefined control sequence` at line 3. The proposed source changed `\textbff` to `\textbf`, compiled with exit code 0 and preserved the original file hash.
- A terminal smoke test entered the paths to a log and a `.tex` file after selecting Task 8. It checked that the printed proposal contained `\textbf{Example}` and compared the original file byte for byte.

**PASS.** Missing and clean logs produced the required responses without loading the model. The first error line was repaired. The original failed with Undefined control sequence and the repaired copy compiled.

### FR-03.7

Runtime/model failure shall report an error and preserve source files. The runtime never writes a proposal into the source file.

**Tests and observations**

- `test_failure_reports_without_source_writes` injected `FileNotFoundError` for caption and grammar requests. Both surfaced model unavailability. The fixture's bytes remained identical.
- `test_fr07_cli_error_and_source_unchanged` injected an out-of-memory error during a clarity request and checked the printed error, discarded-result message and unchanged source. `test_generation_failure_returns_no_result` checked that a failing generation produced no final result.

**PASS.** Errors were surfaced and source bytes stayed identical.

### NFR-04

Record a cold first-text observation and at least three warm first-text and completion observations with the model and offload configuration identified. Record a timed 150-word clarity rewrite. This revision uses measured performance reporting as the acceptance criterion.

**Tests and observations**

- Started a fresh runner and timed its first grammar request from submission to first visible text and final result, including model loading. Repeated the grammar request three times on the same runner with the model already loaded.
- Sent a separate clarity rewrite with exactly 150 input words and measured both milestones. The cold, warm and rewrite measurements are in the table below. The JSON evidence records the model and GPU layers alongside the timings.

**PASS.** All required first-text and completion observations were recorded with the GPU plan.

### NFR-06

Limit context to 4,096 tokens and admit GPU layers only when their estimated use fits the 1,430 MiB budget and 256 MiB free-device reserve. Use CPU fallback for unavailable telemetry/backend or unsafe GPU loading. Verify the admission and fallback policy with controlled cases and report the real run's selected configuration.

**Tests and observations**

- `test_context_and_gpu_admission_policy` rejected a 4,097-token context. With simulated 2,048 MiB free and known tensor sizes it selected GPU layers within the budget. When telemetry returned no reading it selected zero GPU layers.
- `test_less_free_memory_reduces_gpu_layers` checked that less free memory reduces the layer count. `test_gpu_load_failure_retries_on_cpu` and `test_vram_changes_during_load_retry_cpu` checked CPU retry on GPU load failure and insufficient free VRAM during load.
- The live run used a 4,096-token context, recorded 3,935 MiB free at admission and selected 14 of 37 layers. Its estimated usage was 1,373 MiB. This is admission evidence. Peak VRAM was not measured for this report.

**PASS.** Admission and CPU fallback checks passed. The live plan selected 14 of 37 layers with a 1,373 MiB estimate.

### NFR-07

Verify output structure and source safety with deterministic acceptance fixtures and real Qwen smoke cases. Compile a generatedJ table and caption in controlled documents. For the repair fixture, show that the original fails and the proposed source compiles without the reported error. These are functional output checks, with semantic quality review outside this acceptance scope.

**Tests and observations**

- The live smoke suite saved the inputs and outputs for Tasks 1–7. The runtime validated structured notes and outline results and rendered the table and caption as LaTeX.
- Wrapped the table in a minimal LaTeX document and the caption in a figure environment. Compiled both with `pdflatex -no-shell-escape -halt-on-error -file-line-error`. Both exited 0.
- Compiled the broken `\textbff` fixture, passed its real log to Task 8 and compiled the proposed copy with the same compiler flags. The original failed on line 3. The proposal exited 0 and left the original file unchanged.

**PASS.** All three compiles exited 0. The broken fixture failed with the reported error before correction. The original source hash remained unchanged.

## Live measurements

| Case | First visible text (s) | Completion (s) |
|---|---:|---:|
| cold | 8.663 | 9.333 |
| warm-1 | 0.211 | 0.895 |
| warm-2 | 0.279 | 1.666 |
| warm-3 | 0.296 | 1.357 |
| rewrite-150 | 5.854 | 8.465 |
| notes | 6.229 | 13.995 |
| outline | 4.536 | 16.355 |
| clarity | 1.587 | 2.977 |
| tone | 5.229 | 7.829 |
| table | 7.713 | 7.713 |
| caption | 3.746 | 3.746 |

The model was Qwen3-4B Q4_K_M. The test machine had a 4 GB GTX 1650 and used a 4,096-token context. Estimated AI admission was 1,373 MiB of the 1,430 MiB budget. Table and caption output appeared after validation. The 150-word fixture contained repeated prose.

Performance acceptance uses recorded timings. Resource acceptance checks the admission policy and sampled memory checks. Output acceptance covers functional fixtures and compilation. These checks establish the revised criteria for the tested cases.

## Reproduce

From the local ai folder with the Python dependencies, model and configured pdflatex installation:

~~~powershell
python verify_sprint2.py
python verify_sprint2.py --live
python -m unittest discover -p test_requirements.py
~~~

See `sprint2_live_results.json` for raw outputs and compiler exit statuses. Run `python local_ai.py` to paste one line and submit it with Enter. For multiline input, add `--multiline` and submit with `.end` on a separate line. Task 8 prompts for the compile log and source paths unless supplied via `--compile-log` and `--source`.
