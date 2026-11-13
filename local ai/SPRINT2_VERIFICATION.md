# Sprint 2 local AI verification

Executed 13 November 2026 in the standalone local ai runtime. Nine acceptance tests and 45 legacy regression tests passed. The live Qwen run and controlled compiler checks passed.

## Revised requirements and results

### FR-03.1

The CLI shall expose exactly eight tasks: organize notes, section outline, clarity rewrite, academic tone, grammar, LaTeX table, figure caption and LaTeX syntax repair. Qwen3-4B Q4_K_M is the only permitted model in the runtime registry. Deterministic parsing and repairs may bypass inference.

**How tested.** Compared the CLI menu and registry with the eight-task list. Ran live Qwen inference for Tasks 1–7 and the rule repair for Task 8.

**PASS.** All eight choices appeared. Every inference task resolved to Qwen3-4B Q4_K_M.

### FR-03.2

Tasks 1–7 shall consume only selected text, reject empty or whitespace-only selections and reject selections above 1,000 words before inference. Task 6 shall return a LaTeX tabular fragment. Task 7 shall return a LaTeX caption from a selected figure environment or description.

**How tested.** Sent whitespace to Tasks 1–7 and checked zero model loads. Ran 1,000/1,001-word boundaries, compared CSV and JSON rendering, checked a figure selection forwarded to the model, and ran live table and caption cases.

**PASS.** Invalid selections were rejected. The table preserved both scores. The caption described the selected temperature plot. Both compiled.

### FR-03.3

Task 8 shall use the latest supplied compile log regardless of selection and propose a change to the first reported error's source line. A missing log shall prompt compilation. A clean log shall report no errors. Neither path invokes the model. The user supplies the affected source file, and the runtime returns a proposal.

**How tested.** Supplied missing, clean and multi-error logs with and without selection. Tested Qwen fallback input with a mock and ran the repair against an actual compiler diagnostic.

**PASS.** Missing and clean logs produced the required responses without loading the model. The first error line was repaired. The original failed with Undefined control sequence and the repaired copy compiled.

### FR-03.7

Runtime/model failure shall report an error and preserve source files. The runtime never writes a proposal into the source file.

**How tested.** Injected model unavailability and OOM-style failures. Compared source bytes before and after failure and checked the CLI error output.

**PASS.** Errors were surfaced and source bytes stayed identical.

### NFR-04

Record a cold first-text observation and at least three warm first-text and completion observations with the model and offload configuration identified. Record a timed 150-word clarity rewrite. This revision uses measured performance reporting as the acceptance criterion.

**How tested.** Timed one cold and three warm grammar requests with Qwen. Timed a separate exact 150-word clarity fixture.

**PASS.** All required first-text and completion observations were recorded with the GPU plan.

### NFR-06

Limit context to 4,096 tokens and admit GPU layers only when their estimated use fits the 1,430 MiB budget and 256 MiB free-device reserve. Use CPU fallback for unavailable telemetry/backend or unsafe GPU loading. Verify the admission and fallback policy with controlled cases and report the real run's selected configuration.

**How tested.** Rejected a 4,097-token context, mocked available and unavailable VRAM, injected GPU-load failure, and recorded the actual offload plan.

**PASS.** Admission and CPU fallback checks passed. The live plan selected 14 of 37 layers with a 1,373 MiB estimate.

### NFR-07

Verify output structure and source safety with deterministic acceptance fixtures and real Qwen smoke cases. Compile a generated table and caption in controlled documents. For the repair fixture, show that the original fails and the proposed source compiles without the reported error. These are functional output checks, with semantic quality review outside this acceptance scope.

**How tested.** Checked output structure in fixtures and live inference. Compiled the Qwen-generated table and caption and the deterministic repair proposal with shell escape disabled.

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

See sprint2_live_results.json for raw outputs and compiler exit statuses. The standalone CLI reads the latest supplied compile log and affected source file using --compile-log and --source. Desktop integration requires work outside this folder.
