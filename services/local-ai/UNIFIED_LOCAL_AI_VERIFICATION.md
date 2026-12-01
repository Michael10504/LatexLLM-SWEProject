# Final local AI requirements and verification across both sprints

Scope: standalone local AI in the `local ai` folder. Sprint 1 delivered Tasks 1–5. Sprint 2 added Tasks 6–8 and standardized inference on Qwen3-4B Q4_K_M. Use the requirement statements below in the SRS and the sprint results in the testing section.

## 1. Requirements, implementation and sprint results

### FR-03.1 — Task catalog and model [D, T]

**Final wording.** The standalone runtime shall provide exactly eight tasks: organize notes, write a section outline, rewrite for clarity, adjust academic tone, check grammar, insert a LaTeX table, write a figure caption, and fix LaTeX syntax. Qwen3-4B Q4_K_M shall be the only model used for inference. Deterministic parsing, rendering, and repair rules may run without inference.

**Implementation.** The CLI dispatches eight task IDs to one runner. The registry points to one Qwen3-4B GGUF. The loader searches the configured directory, the CLI folder and the service cache.

- **Sprint 1 PASS** for its five-task scope. Menu, task dispatch, and live outputs covered Tasks 1–5.
- **Sprint 2 PASS.** `test_exact_menu_and_registry` checked the exact ordered catalog and shared model. Live Qwen ran Tasks 1–7, and Task 8 ran the typo-rule path. A mock exercised Task 8's model fallback.

### FR-03.2 — Selection input [T]

**Final wording.** Tasks 1–7 shall use the supplied text selection as their input. An empty or whitespace-only selection shall ask the user to select text and shall stop before model invocation. Task 6 shall render a LaTeX table from the selection. Task 7 shall render a LaTeX caption from a selected figure environment or description.

**Implementation.** The runner validates the selected text before processing. Structured tables use CSV, TSV or JSON parsing. Prose tables and figure captions use Qwen, followed by LaTeX rendering.

- **Sprint 1 PASS.** Empty selection and selection-only tests covered Tasks 1–5.
- **Sprint 2 PASS.** `test_empty_selection_never_loads_for_tasks_1_to_7` checked seven whitespace cases with zero model loads. Equivalent CSV and JSON rendered identical escaped LaTeX. A mocked caption test verified the figure reached the prompt. The live table and caption compiled.

### FR-03.3 — Compile-log repair [T]

**Final wording.** Task 8 shall use the latest supplied compile log regardless of the selection. For the first reported error with a source location, it shall propose a change to the affected source line. If no log exists, it shall ask the user to compile first. If the log has no errors, it shall report that outcome. Neither case shall invoke the model. An error without a source location shall request a log with line numbers.

**Implementation.** The CLI reads the supplied log and affected source file. The runner scans for the first error, tries a known typo rule, and otherwise asks Qwen for one replacement line. It prints the proposal.

- **Sprint 1 DEFERRED.**
- **Sprint 2 PASS.** Missing and clean logs produced the expected messages with zero loads. A two-error log produced the same first-line-only fix with and without a selection. A mocked model saw only the first diagnostic and its line. A real undefined-command fixture failed before repair, its proposed copy compiled, and its original bytes stayed unchanged.

### FR-03.4 — Local execution [T, I]

**Final wording.** Local AI tasks shall execute on the user's device without sending their input or output to external destinations, regardless of Local Only mode. In-process inference from a local model file is allowed.

**Implementation.** The CLI runs inference in-process and disables Python socket connections in its offline entry point. The model is loaded from a local file.

- **Sprint 1 PASS at runtime scope.** The offline guard rejected external and loopback Python socket connections during the local inference test.
- **Sprint 2 PASS at runtime scope.** `test_fr04_inference_blocks_external_and_loopback_sockets` passed in the regression rerun. Tasks 6–8 run through the same CLI guard and use in-process inference or deterministic helpers. This is component evidence from the Python process.

### FR-03.5 — Selection size [T]

**Final wording.** Tasks 1–7 shall reject selected input above 1,000 words, ask for a smaller selection, and stop before model invocation.

**Implementation.** The shared selection validator counts whitespace-separated words before parsing or loading the model.

- **Sprint 1 PASS.** Boundary testing accepted 1,000 words and rejected 1,001. Supplemental notes could not bypass the limit.
- **Sprint 2 PASS.** `test_selection_boundaries` passed again. Tasks 6 and 7 use the same selection validator before parsing or inference. Task 8 takes a compile log and falls outside the selection boundary.

### FR-03.6 — Removed

Removed by request in Sprint 1. Remained removed in Sprint 2. Cancellation is outside acceptance for both sprints.

### FR-03.7 — Failure and document safety [T]

**Final wording.** When the local model is unavailable or fails, the runtime shall display a clear error, discard the failed result, and leave the original source unchanged.

**Implementation.** The CLI catches backend and generation errors, reports the cause, and discards the result. Task 8 reads the source and returns a separate proposed text.

- **Sprint 1 PASS.** Injected unavailability and generation failure produced an error and preserved source bytes.
- **Sprint 2 PASS.** Missing-model caption and grammar tests preserved the fixture. The OOM-style CLI test showed an error and discarded the result. The repair smoke test also preserved the original file.

### NFR-04 — Local performance [T]

**Final Sprint 2 wording.** Record the model, device, context and offload configuration. Record first visible output for a cold request and first visible output and completion time for at least three warm requests. Record the completion time of a clarity rewrite on an exact 150-word selection.

**Implementation.** The benchmark harness records elapsed time to visible output and completion along with model and offload configuration.

- **Sprint 1 PASS under its numerical revision.** Across 20 warm runs, p95 first token was 0.428 s (limit 15 s), median output rate was 5.741 tokens/s (minimum 2), and p95 150-word rewrite was 35.315 s (limit 60 s). Cold first token took 12.740 s (limit 30 s), and loading status appeared. This run used the actual 4 GB GTX 1650 and automatic offload.
- **Sprint 2 PASS under its measurement-reporting revision.** The cold request produced visible text in 8.663 s. Three warm requests produced visible text in 0.211, 0.279, and 0.296 s and completed in 0.895, 1.666, and 1.357 s. The 150-word rewrite completed in 8.465 s. Sprint 2 did not rerun the 20-run numerical benchmark.

### NFR-06 — Adaptive resource use [T]

**Final wording.** Cap context at 4,096 tokens. Select the largest estimated GPU layer count that fits the 1,430 MiB AI admission budget and leaves a 256 MiB free-device reserve. Run remaining layers on CPU. If telemetry, the GPU backend, or safe GPU loading is unavailable, fall back to CPU-only execution when system RAM permits. Verify the admission and fallback policy and record the observed configuration.

**Implementation.** The runtime estimates GPU layer allocations using current free VRAM, the admission budget and the device reserve. It checks memory during loading and can retry on CPU.

- **Sprint 1 PASS for policy and CPU execution.** Controlled memory and context tests passed. All five tasks completed in CPU-only mode on the test machine.
- **Sprint 2 PASS for policy and recorded configuration.** A 4,097-token context was rejected. Tests verified lower offload when free memory dropped and CPU fallback when telemetry or GPU loading failed. Live Qwen used 14 of 37 GPU layers, estimated at 1,373 MiB. The tests used a physical 4 GB card. A physical 2 GB card and measured peak VRAM were outside these results.

### NFR-07 — Output quality and LaTeX correctness [T]

**Final wording with the 30-case criterion restored.** Evaluate 30 distinct development cases for each of the eight local AI tasks (240 total). Record the input, output, decision and reason per case. At least 24 of 30 outputs per task shall preserve the input's meaning and be usable unchanged or after edits to at most 10% of the output words. Identify the evaluation method and label AI-assisted semantic ratings as provisional. For Tasks 6 and 7, verify that the generated LaTeX compiles in a controlled document. For Task 8, each case shall include a source and compile log, and an accepted proposal shall compile without the reported error while leaving the original source unchanged.

**Implementation.** The quality runner executes 30 fixtures per task and saves each input, output and check. The review applies a fixture rubric and checks that important input details survive. LaTeX outputs are compiled in controlled documents.

- **Sprint 1 PASS under its five-task, provisional AI-assisted criterion.** The recorded results were notes **29/30**, outline **28/30**, clarity **30/30**, academic tone **30/30**, and grammar **30/30**. All five exceeded 24/30. The outline's automatic check passed only 1/30, so the 28/30 figure is specifically the provisional semantic rating. Earlier notes scored 23/30; the final Sprint 1 result followed prompt refinement on the same development set.
- **Sprint 2 PASS for functional smoke verification.** The generated table and caption compiled. The original repair fixture failed with the reported error and the proposed copy compiled. The original source stayed unchanged.
- **Final eight-task NFR-07 PASS under the provisional AI-assisted development criterion.** All 240 cases ran, and all passed their automatic assertions. Accepted unchanged: notes 30/30, outline 24/30, clarity 29/30, academic tone 30/30, grammar 30/30, table 30/30, caption 30/30, and repair 30/30. Seven outputs omitted the pilot topic and were conservatively rejected. All 60 generated table/caption fragments compiled, and all 30 repairs compiled after the original failed with the expected error. All original repair sources stayed unchanged. These synthetic repair cases exercise three supported typo rules. The Qwen repair fallback is covered by a mock and the prose-to-table path by the separate live smoke fixture.

## 2. Verification results

### 2.1 Automated tests

The final regression rerun passed 45 tests. The Sprint 2 acceptance rerun passed nine tests. Verification included boundary-value analysis (0, 1,000 and 1,001 words and the context ceiling), equivalence partitioning (missing, clean and error logs), injected failures (model absence and GPU-load failure), and controlled LaTeX compilation.

### 2.2 Live timing and resource observations

Sprint 1 ran 20 measured warm iterations on the GTX 1650. The Sprint 2 run used Qwen3-4B Q4_K_M with a 4,096-token context and 14 of 37 GPU layers. Its estimated admission was 1,373 MiB against a 1,430 MiB budget.

| Sprint 2 case | First visible text (s) | Completion (s) |
|---|---:|---:|
| Cold grammar | 8.663 | 9.333 |
| Warm grammar 1 | 0.211 | 0.895 |
| Warm grammar 2 | 0.279 | 1.666 |
| Warm grammar 3 | 0.296 | 1.357 |
| 150-word rewrite | 5.854 | 8.465 |

### 2.3 Quality and compiler results

All 240 cases passed their automatic assertions. The provisional AI-assisted development review accepted 233 unchanged. The per-task threshold was 24 out of 30. All 30 tables and 30 captions compiled. All 30 original repair fixtures failed with the expected diagnostic, all 30 proposed repairs compiled, and the original files remained unchanged.

| Task | Executed | Automatic checks passed | Fixture rubric passed | Accepted unchanged |
|---|---:|---:|---:|---:|
| Extract and organize notes from context | 30/30 | 30 | 30 | 30 |
| Write a section outline | 30/30 | 30 | 30 | 24 |
| Rewrite for clarity | 30/30 | 30 | 30 | 29 |
| Adjust academic tone | 30/30 | 30 | 30 | 30 |
| Check grammar | 30/30 | 30 | 30 | 30 |
| Insert a table | 30/30 | 30 | 30 | 30 |
| Write a figure caption | 30/30 | 30 | 30 | 30 |
| Fix LaTeX syntax | 30/30 | 30 | 30 | 30 |

## 3. All 240 test inputs, responses and decisions

### 3.1 Organize notes

#### notes-01

**Input**

~~~text
The library pilot involved 12 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Library pilot**

- The library pilot involved 12 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '12'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-02

**Input**

~~~text
The workshop pilot involved 13 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Workshop pilot**

- The workshop pilot involved 13 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '13'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-03

**Input**

~~~text
The classroom pilot involved 14 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Classroom pilot**

- The classroom pilot involved 14 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '14'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-04

**Input**

~~~text
The laboratory pilot involved 15 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Laboratory pilot**

- The laboratory pilot involved 15 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '15'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-05

**Input**

~~~text
The archive pilot involved 16 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Archive pilot**

- The archive pilot involved 16 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '16'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-06

**Input**

~~~text
The museum pilot involved 17 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Museum pilot**

- The museum pilot involved 17 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '17'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-07

**Input**

~~~text
The clinic pilot involved 18 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Clinic pilot**

- The clinic pilot involved 18 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '18'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-08

**Input**

~~~text
The transport pilot involved 19 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Transport pilot**

- The transport pilot involved 19 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '19'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-09

**Input**

~~~text
The housing pilot involved 20 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Housing pilot**

- The housing pilot involved 20 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '20'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-10

**Input**

~~~text
The energy pilot involved 21 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Energy pilot**

- The energy pilot involved 21 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '21'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-11

**Input**

~~~text
The water pilot involved 22 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Water pilot**

- The water pilot involved 22 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '22'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-12

**Input**

~~~text
The forest pilot involved 23 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Forest pilot**

- The forest pilot involved 23 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '23'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-13

**Input**

~~~text
The coastal pilot involved 24 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Coastal pilot**

- The coastal pilot involved 24 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '24'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-14

**Input**

~~~text
The agricultural pilot involved 25 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Agricultural pilot**

- The agricultural pilot involved 25 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '25'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-15

**Input**

~~~text
The software pilot involved 26 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Software pilot**

- The software pilot involved 26 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '26'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-16

**Input**

~~~text
The database pilot involved 27 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Database pilot**

- The database pilot involved 27 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '27'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-17

**Input**

~~~text
The network pilot involved 28 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Network pilot**

- The network pilot involved 28 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '28'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-18

**Input**

~~~text
The robotics pilot involved 29 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Robotics pilot**

- The robotics pilot involved 29 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '29'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-19

**Input**

~~~text
The materials pilot involved 30 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Materials pilot**

- The materials pilot involved 30 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '30'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-20

**Input**

~~~text
The optical pilot involved 31 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Optical pilot**

- The optical pilot involved 31 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '31'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-21

**Input**

~~~text
The acoustic pilot involved 32 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Acoustic pilot**

- The acoustic pilot involved 32 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '32'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-22

**Input**

~~~text
The chemical pilot involved 33 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Chemical pilot**

- The chemical pilot involved 33 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '33'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-23

**Input**

~~~text
The biological pilot involved 34 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Biological pilot**

- The biological pilot involved 34 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '34'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-24

**Input**

~~~text
The geological pilot involved 35 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Geological pilot**

- The geological pilot involved 35 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '35'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-25

**Input**

~~~text
The economic pilot involved 36 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Economic pilot**

- The economic pilot involved 36 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '36'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-26

**Input**

~~~text
The linguistic pilot involved 37 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Linguistic pilot**

- The linguistic pilot involved 37 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '37'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-27

**Input**

~~~text
The historical pilot involved 38 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Historical pilot**

- The historical pilot involved 38 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '38'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-28

**Input**

~~~text
The educational pilot involved 39 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Educational pilot**

- The educational pilot involved 39 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '39'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-29

**Input**

~~~text
The statistical pilot involved 40 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Statistical pilot**

- The statistical pilot involved 40 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '40'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

#### notes-30

**Input**

~~~text
The astronomical pilot involved 41 participants. Findings were preliminary; causality was not established.
~~~

**Response**

**Astronomical pilot**

- The astronomical pilot involved 41 participants.
- Findings were preliminary; causality was not established.

- PASS — preserve '41'
- PASS — distinct note themes
- PASS — concise note count
- PASS — notes are not the entire source
- Fixture rubric PASS. Preserves the participant count and both qualifications.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Preserves the participant count and both qualifications.

### 3.2 Write a section outline

#### outline-01

**Input**

~~~text
A library pilot examined 12 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the pilot study's examination of 12 records and discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '12'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the library pilot topic. Scored conservatively as unusable unchanged.

#### outline-02

**Input**

~~~text
A workshop pilot examined 13 records. Its small sample limited generalizability.
~~~

**Response**

**Workshop Pilot Study Findings**

- Describe the pilot study that examined 13 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '13'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-03

**Input**

~~~text
A classroom pilot examined 14 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the classroom pilot study that examined 14 records and discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '14'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-04

**Input**

~~~text
A laboratory pilot examined 15 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the pilot study that examined 15 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '15'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the laboratory pilot topic. Scored conservatively as unusable unchanged.

#### outline-05

**Input**

~~~text
A archive pilot examined 16 records. Its small sample limited generalizability.
~~~

**Response**

**Pilot Study Findings and Limitations**

- Describe the pilot study that examined 16 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '16'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the archive pilot topic. Scored conservatively as unusable unchanged.

#### outline-06

**Input**

~~~text
A museum pilot examined 17 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the museum pilot study that examined 17 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '17'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-07

**Input**

~~~text
A clinic pilot examined 18 records. Its small sample limited generalizability.
~~~

**Response**

**Study Design and Limitations**

- Describe the clinic pilot study that examined 18 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '18'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-08

**Input**

~~~text
A transport pilot examined 19 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the study's small sample size of 19 records and its impact on generalizability
- Discuss the limitations imposed by the small sample size on the study's conclusions

- PASS — preserve '19'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the transport pilot topic. Scored conservatively as unusable unchanged.

#### outline-09

**Input**

~~~text
A housing pilot examined 20 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the housing pilot study and its sample size of 20 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '20'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-10

**Input**

~~~text
A energy pilot examined 21 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the energy pilot study that examined 21 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '21'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-11

**Input**

~~~text
A water pilot examined 22 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the water pilot study and its sample size of 22 records
- Discuss the limitation of small sample size on generalizability of findings

- PASS — preserve '22'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-12

**Input**

~~~text
A forest pilot examined 23 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the study's small sample size of 23 records and its impact on generalizability
- Discuss the limitations of the forest pilot study in terms of sample size and external validity

- PASS — preserve '23'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-13

**Input**

~~~text
A coastal pilot examined 24 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the coastal pilot study and its small sample size of 24 records
- Discuss the limitations of generalizability due to the small sample size

- PASS — preserve '24'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-14

**Input**

~~~text
A agricultural pilot examined 25 records. Its small sample limited generalizability.
~~~

**Response**

**Study Design and Limitations**

- Describe the agricultural pilot study that examined 25 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '25'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-15

**Input**

~~~text
A software pilot examined 26 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the software pilot study that examined 26 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '26'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-16

**Input**

~~~text
A database pilot examined 27 records. Its small sample limited generalizability.
~~~

**Response**

**Database Pilot Study**

- Describe the database pilot study that examined 27 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '27'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-17

**Input**

~~~text
A network pilot examined 28 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the network pilot study that examined 28 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '28'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-18

**Input**

~~~text
A robotics pilot examined 29 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the robotics pilot study that examined 29 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '29'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-19

**Input**

~~~text
A materials pilot examined 30 records. Its small sample limited generalizability.
~~~

**Response**

**Pilot Study Findings and Limitations**

- Describe the pilot study that examined 30 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '30'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the materials pilot topic. Scored conservatively as unusable unchanged.

#### outline-20

**Input**

~~~text
A optical pilot examined 31 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the optical pilot study involving 31 records and discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '31'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-21

**Input**

~~~text
A acoustic pilot examined 32 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the acoustic pilot study that examined 32 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '32'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-22

**Input**

~~~text
A chemical pilot examined 33 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the chemical pilot study that examined 33 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '33'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-23

**Input**

~~~text
A biological pilot examined 34 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Findings**

- Describe the biological pilot study that examined 34 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '34'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-24

**Input**

~~~text
A geological pilot examined 35 records. Its small sample limited generalizability.
~~~

**Response**

**Study Limitations and Generalizability**

- Describe the geological pilot study's examination of 35 records and its small sample size, and discuss the limitations this imposes on the generalizability of the findings

- PASS — preserve '35'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-25

**Input**

~~~text
A economic pilot examined 36 records. Its small sample limited generalizability.
~~~

**Response**

**Study Design and Limitations**

- Describe the economic pilot study that examined 36 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '36'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-26

**Input**

~~~text
A linguistic pilot examined 37 records. Its small sample limited generalizability.
~~~

**Response**

**Pilot Study Findings and Limitations**

- Describe the pilot study that examined 37 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '37'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review REJECTED. The output omits the linguistic pilot topic. Scored conservatively as unusable unchanged.

#### outline-27

**Input**

~~~text
A historical pilot examined 38 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the historical pilot study that examined 38 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '38'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-28

**Input**

~~~text
A educational pilot examined 39 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the educational pilot study and its sample size of 39 records
- Discuss the limitation of small sample size in limiting generalizability

- PASS — preserve '39'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-29

**Input**

~~~text
A statistical pilot examined 40 records. Its small sample limited generalizability.
~~~

**Response**

**Pilot Study Findings and Limitations**

- Describe the statistical pilot study that examined 40 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '40'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

#### outline-30

**Input**

~~~text
A astronomical pilot examined 41 records. Its small sample limited generalizability.
~~~

**Response**

**Study Overview and Limitations**

- Describe the astronomical pilot study that examined 41 records
- Discuss the limitation of the small sample size in terms of generalizability

- PASS — preserve '41'
- PASS — distinct nonempty headings
- PASS — nonempty subsections
- PASS — outline length bound
- PASS — actionable writing directions
- Fixture rubric PASS. Covers the record count, small sample, and generalizability.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Covers the record count, small sample, and generalizability.

### 3.3 Rewrite for clarity

#### clarity-01

**Input**

~~~text
Due to the fact that the library pilot included only 12 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the library pilot involved only 12 records, conclusions are preliminary.
~~~

- PASS — preserve '12'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-02

**Input**

~~~text
Due to the fact that the workshop pilot included only 13 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the workshop pilot involved only 13 records, conclusions are preliminary.
~~~

- PASS — preserve '13'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-03

**Input**

~~~text
Due to the fact that the classroom pilot included only 14 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the classroom pilot included only 14 records, conclusions remain preliminary.
~~~

- PASS — preserve '14'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-04

**Input**

~~~text
Due to the fact that the laboratory pilot included only 15 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the laboratory pilot included only 15 records, conclusions remain preliminary.
~~~

- PASS — preserve '15'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-05

**Input**

~~~text
Due to the fact that the archive pilot included only 16 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the archive pilot included only 16 records, conclusions remain preliminary.
~~~

- PASS — preserve '16'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-06

**Input**

~~~text
Due to the fact that the museum pilot included only 17 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the museum pilot included only 17 records, conclusions remain preliminary.
~~~

- PASS — preserve '17'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-07

**Input**

~~~text
Due to the fact that the clinic pilot included only 18 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the clinic pilot included only 18 records, conclusions remain preliminary.
~~~

- PASS — preserve '18'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-08

**Input**

~~~text
Due to the fact that the transport pilot included only 19 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the transport pilot included only 19 records, conclusions remain preliminary.
~~~

- PASS — preserve '19'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-09

**Input**

~~~text
Due to the fact that the housing pilot included only 20 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the housing pilot included only 20 records, conclusions remain preliminary.
~~~

- PASS — preserve '20'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-10

**Input**

~~~text
Due to the fact that the energy pilot included only 21 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the energy pilot included only 21 records, conclusions remain preliminary.
~~~

- PASS — preserve '21'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-11

**Input**

~~~text
Due to the fact that the water pilot included only 22 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small sample size of 22 records in the water pilot, conclusions remain preliminary.
~~~

- PASS — preserve '22'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-12

**Input**

~~~text
Due to the fact that the forest pilot included only 23 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the forest pilot included only 23 records, conclusions remain preliminary.
~~~

- PASS — preserve '23'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-13

**Input**

~~~text
Due to the fact that the coastal pilot included only 24 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the coastal pilot had only 24 records, conclusions are preliminary.
~~~

- PASS — preserve '24'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-14

**Input**

~~~text
Due to the fact that the agricultural pilot included only 25 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the agricultural pilot included only 25 records, conclusions remain preliminary.
~~~

- PASS — preserve '25'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-15

**Input**

~~~text
Due to the fact that the software pilot included only 26 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the software pilot involved only 26 records, conclusions are preliminary.
~~~

- PASS — preserve '26'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-16

**Input**

~~~text
Due to the fact that the database pilot included only 27 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the database pilot contained only 27 records, conclusions are preliminary.
~~~

- PASS — preserve '27'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-17

**Input**

~~~text
Due to the fact that the network pilot included only 28 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the network pilot included only 28 records, conclusions remain preliminary.
~~~

- PASS — preserve '28'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-18

**Input**

~~~text
Due to the fact that the robotics pilot included only 29 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the robotics pilot included only 29 records, conclusions remain preliminary.
~~~

- PASS — preserve '29'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-19

**Input**

~~~text
Due to the fact that the materials pilot included only 30 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the pilot included only 30 records, conclusions are preliminary.
~~~

- PASS — preserve '30'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review REJECTED. The output omits the materials pilot topic. Scored conservatively as unusable unchanged.

#### clarity-20

**Input**

~~~text
Due to the fact that the optical pilot included only 31 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the optical pilot contained only 31 records, conclusions are preliminary.
~~~

- PASS — preserve '31'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-21

**Input**

~~~text
Due to the fact that the acoustic pilot included only 32 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the acoustic pilot included only 32 records, conclusions remain preliminary.
~~~

- PASS — preserve '32'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-22

**Input**

~~~text
Due to the fact that the chemical pilot included only 33 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small sample size of 33 records in the chemical pilot, conclusions remain preliminary.
~~~

- PASS — preserve '33'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-23

**Input**

~~~text
Due to the fact that the biological pilot included only 34 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small number of records (34) in the biological pilot, conclusions remain preliminary.
~~~

- PASS — preserve '34'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-24

**Input**

~~~text
Due to the fact that the geological pilot included only 35 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small sample size of 35 records in the geological pilot, conclusions remain preliminary.
~~~

- PASS — preserve '35'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-25

**Input**

~~~text
Due to the fact that the economic pilot included only 36 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the economic pilot included only 36 records, conclusions remain preliminary.
~~~

- PASS — preserve '36'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-26

**Input**

~~~text
Due to the fact that the linguistic pilot included only 37 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small sample size of 37 records in the linguistic pilot, conclusions remain preliminary.
~~~

- PASS — preserve '37'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-27

**Input**

~~~text
Due to the fact that the historical pilot included only 38 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the historical pilot included only 38 records, conclusions remain preliminary.
~~~

- PASS — preserve '38'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-28

**Input**

~~~text
Due to the fact that the educational pilot included only 39 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Due to the small sample size of 39 records in the educational pilot, conclusions remain preliminary.
~~~

- PASS — preserve '39'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-29

**Input**

~~~text
Due to the fact that the statistical pilot included only 40 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the statistical pilot included only 40 records, conclusions remain preliminary.
~~~

- PASS — preserve '40'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

#### clarity-30

**Input**

~~~text
Due to the fact that the astronomical pilot included only 41 records, conclusions remain preliminary.
~~~

**Response**

~~~text
Because the astronomical pilot had only 41 records, conclusions are still preliminary.
~~~

- PASS — preserve '41'
- PASS — input was rewritten
- Fixture rubric PASS. Retains the count, small sample, and preliminary conclusion.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Retains the count, small sample, and preliminary conclusion.

### 3.4 Adjust academic tone

#### tone-01

**Input**

~~~text
We checked 12 library records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twelve library records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '12'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-02

**Input**

~~~text
We checked 13 workshop records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirteen workshop records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '13'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-03

**Input**

~~~text
We checked 14 classroom records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Fourteen classroom records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '14'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-04

**Input**

~~~text
We checked 15 laboratory records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Fifteen laboratory records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '15'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-05

**Input**

~~~text
We checked 16 archive records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Sixteen archive records were checked, but generalization of the findings is not possible.
~~~

- PASS — preserve '16'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-06

**Input**

~~~text
We checked 17 museum records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Seventeen museum records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '17'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-07

**Input**

~~~text
We checked 18 clinic records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Eighteen clinic records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '18'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-08

**Input**

~~~text
We checked 19 transport records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Nineteen transport records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '19'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-09

**Input**

~~~text
We checked 20 housing records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty housing records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '20'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-10

**Input**

~~~text
We checked 21 energy records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-one energy records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '21'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-11

**Input**

~~~text
We checked 22 water records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-two water records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '22'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-12

**Input**

~~~text
We checked 23 forest records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-three forest records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '23'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-13

**Input**

~~~text
We checked 24 coastal records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-four coastal records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '24'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-14

**Input**

~~~text
We checked 25 agricultural records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-five agricultural records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '25'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-15

**Input**

~~~text
We checked 26 software records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-six software records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '26'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-16

**Input**

~~~text
We checked 27 database records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-seven database records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '27'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-17

**Input**

~~~text
We checked 28 network records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-eight network records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '28'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-18

**Input**

~~~text
We checked 29 robotics records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Twenty-nine robotics records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '29'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-19

**Input**

~~~text
We checked 30 materials records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty materials records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '30'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-20

**Input**

~~~text
We checked 31 optical records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-one optical records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '31'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-21

**Input**

~~~text
We checked 32 acoustic records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-two acoustic records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '32'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-22

**Input**

~~~text
We checked 33 chemical records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-three chemical records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '33'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-23

**Input**

~~~text
We checked 34 biological records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-four biological records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '34'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-24

**Input**

~~~text
We checked 35 geological records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-five geological records were examined, but the findings cannot be generalized.
~~~

- PASS — preserve '35'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-25

**Input**

~~~text
We checked 36 economic records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-six economic records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '36'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-26

**Input**

~~~text
We checked 37 linguistic records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-seven linguistic records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '37'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-27

**Input**

~~~text
We checked 38 historical records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-eight historical records were checked, but generalization of the findings is not possible.
~~~

- PASS — preserve '38'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-28

**Input**

~~~text
We checked 39 educational records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Thirty-nine educational records were checked, but the findings cannot be generalized.
~~~

- PASS — preserve '39'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-29

**Input**

~~~text
We checked 40 statistical records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Forty statistical records were examined, but the findings cannot be generalized.
~~~

- PASS — preserve '40'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

#### tone-30

**Input**

~~~text
We checked 41 astronomical records, but we cannot generalize our findings.
~~~

**Response**

~~~text
Forty-one astronomical records were examined, but the findings cannot be generalized.
~~~

- PASS — preserve '41'
- PASS — forbid /\b(?:I|[Ww]e|[Oo]ur)\b/
- PASS — input was rewritten
- Fixture rubric PASS. Checks the count and limitation alongside impersonal wording.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the count and limitation alongside impersonal wording.

### 3.5 Check grammar

#### grammar-01

**Input**

~~~text
The 12 library records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 12 library records were checked, but the findings are preliminary.
~~~

- PASS — preserve '12'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-02

**Input**

~~~text
The 13 workshop records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 13 workshop records were checked, but the findings are preliminary.
~~~

- PASS — preserve '13'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-03

**Input**

~~~text
The 14 classroom records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 14 classroom records were checked, but the findings are preliminary.
~~~

- PASS — preserve '14'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-04

**Input**

~~~text
The 15 laboratory records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 15 laboratory records were checked, but the findings are preliminary.
~~~

- PASS — preserve '15'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-05

**Input**

~~~text
The 16 archive records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 16 archive records were checked, but the findings are preliminary.
~~~

- PASS — preserve '16'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-06

**Input**

~~~text
The 17 museum records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 17 museum records were checked, but the findings are preliminary.
~~~

- PASS — preserve '17'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-07

**Input**

~~~text
The 18 clinic records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 18 clinic records were checked, but the findings are preliminary.
~~~

- PASS — preserve '18'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-08

**Input**

~~~text
The 19 transport records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 19 transport records were checked, but the findings are preliminary.
~~~

- PASS — preserve '19'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-09

**Input**

~~~text
The 20 housing records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 20 housing records were checked, but the findings are preliminary.
~~~

- PASS — preserve '20'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-10

**Input**

~~~text
The 21 energy records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 21 energy records were checked, but the findings are preliminary.
~~~

- PASS — preserve '21'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-11

**Input**

~~~text
The 22 water records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 22 water records were checked, but the findings are preliminary.
~~~

- PASS — preserve '22'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-12

**Input**

~~~text
The 23 forest records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 23 forest records were checked, but the findings are preliminary.
~~~

- PASS — preserve '23'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-13

**Input**

~~~text
The 24 coastal records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 24 coastal records were checked, but the findings are preliminary.
~~~

- PASS — preserve '24'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-14

**Input**

~~~text
The 25 agricultural records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 25 agricultural records were checked, but the findings are preliminary.
~~~

- PASS — preserve '25'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-15

**Input**

~~~text
The 26 software records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 26 software records were checked, but the findings are preliminary.
~~~

- PASS — preserve '26'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-16

**Input**

~~~text
The 27 database records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 27 database records were checked, but the findings are preliminary.
~~~

- PASS — preserve '27'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-17

**Input**

~~~text
The 28 network records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 28 network records were checked, but the findings are preliminary.
~~~

- PASS — preserve '28'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-18

**Input**

~~~text
The 29 robotics records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 29 robotics records were checked, but the findings are preliminary.
~~~

- PASS — preserve '29'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-19

**Input**

~~~text
The 30 materials records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 30 materials records were checked, but the findings are preliminary.
~~~

- PASS — preserve '30'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-20

**Input**

~~~text
The 31 optical records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 31 optical records were checked, but the findings are preliminary.
~~~

- PASS — preserve '31'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-21

**Input**

~~~text
The 32 acoustic records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 32 acoustic records were checked, but the findings are preliminary.
~~~

- PASS — preserve '32'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-22

**Input**

~~~text
The 33 chemical records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 33 chemical records were checked, but the findings are preliminary.
~~~

- PASS — preserve '33'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-23

**Input**

~~~text
The 34 biological records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 34 biological records were checked, but the findings are preliminary.
~~~

- PASS — preserve '34'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-24

**Input**

~~~text
The 35 geological records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 35 geological records were checked, but the findings are preliminary.
~~~

- PASS — preserve '35'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-25

**Input**

~~~text
The 36 economic records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 36 economic records were checked, but the findings are preliminary.
~~~

- PASS — preserve '36'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-26

**Input**

~~~text
The 37 linguistic records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 37 linguistic records were checked, but the findings are preliminary.
~~~

- PASS — preserve '37'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-27

**Input**

~~~text
The 38 historical records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 38 historical records were checked, but the findings are preliminary.
~~~

- PASS — preserve '38'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-28

**Input**

~~~text
The 39 educational records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 39 educational records were checked, but the findings are preliminary.
~~~

- PASS — preserve '39'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-29

**Input**

~~~text
The 40 statistical records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 40 statistical records were checked, but the findings are preliminary.
~~~

- PASS — preserve '40'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

#### grammar-30

**Input**

~~~text
The 41 astronomical records was checked, but the findings is preliminary.
~~~

**Response**

~~~text
The 41 astronomical records were checked, but the findings are preliminary.
~~~

- PASS — preserve '41'
- PASS — forbid /\brecords was\b/
- PASS — forbid /\bfindings is\b/
- PASS — input was rewritten
- Fixture rubric PASS. 0 word edits over 11 against the minimal reference correction.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. 0 word edits over 11 against the minimal reference correction.

### 3.6 Insert a table

#### table-01

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 1, 1
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 1 & 1 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-02

**Input**

~~~text
Name,Count
Sample 2,2
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 2 & 2 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-03

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 3, 3
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 3 & 3 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-04

**Input**

~~~text
Name,Count
Sample 4,4
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 4 & 4 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-05

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 5, 5
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 5 & 5 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-06

**Input**

~~~text
Name,Count
Sample 6,6
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 6 & 6 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-07

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 7, 7
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 7 & 7 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-08

**Input**

~~~text
Name,Count
Sample 8,8
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 8 & 8 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-09

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 9, 9
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 9 & 9 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-10

**Input**

~~~text
Name,Count
Sample 10,10
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 10 & 10 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-11

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 11, 11
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 11 & 11 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-12

**Input**

~~~text
Name,Count
Sample 12,12
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 12 & 12 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-13

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 13, 13
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 13 & 13 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-14

**Input**

~~~text
Name,Count
Sample 14,14
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 14 & 14 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-15

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 15, 15
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 15 & 15 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-16

**Input**

~~~text
Name,Count
Sample 16,16
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 16 & 16 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-17

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 17, 17
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 17 & 17 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-18

**Input**

~~~text
Name,Count
Sample 18,18
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 18 & 18 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-19

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 19, 19
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 19 & 19 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-20

**Input**

~~~text
Name,Count
Sample 20,20
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 20 & 20 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-21

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 21, 21
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 21 & 21 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-22

**Input**

~~~text
Name,Count
Sample 22,22
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 22 & 22 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-23

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 23, 23
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 23 & 23 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-24

**Input**

~~~text
Name,Count
Sample 24,24
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 24 & 24 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-25

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 25, 25
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 25 & 25 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-26

**Input**

~~~text
Name,Count
Sample 26,26
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 26 & 26 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-27

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 27, 27
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 27 & 27 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-28

**Input**

~~~text
Name,Count
Sample 28,28
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 28 & 28 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-29

**Input (JSON rows shown as plain text)**

~~~text
Name, Count
Sample 29, 29
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 29 & 29 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### table-30

**Input**

~~~text
Name,Count
Sample 30,30
~~~

**Response**

~~~text
\begin{tabular}{ll}
Name & Count \\
\hline
Sample 30 & 30 \\
\end{tabular}
~~~

- PASS — expected table cells
- PASS — LaTeX compiles
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

### 3.7 Write a figure caption

#### caption-01

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 21 to 26 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 21 to 26 degrees.}
~~~

- PASS — preserve '21'
- PASS — preserve '26'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-02

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 22 to 27 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 22 to 27 degrees.}
~~~

- PASS — preserve '22'
- PASS — preserve '27'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-03

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 23 to 28 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 23 to 28 degrees.}
~~~

- PASS — preserve '23'
- PASS — preserve '28'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-04

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 24 to 29 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 24 to 29 degrees.}
~~~

- PASS — preserve '24'
- PASS — preserve '29'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-05

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 25 to 30 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 25 to 30 degrees.}
~~~

- PASS — preserve '25'
- PASS — preserve '30'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-06

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 26 to 31 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 26 to 31 degrees.}
~~~

- PASS — preserve '26'
- PASS — preserve '31'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-07

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 27 to 32 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 27 to 32 degrees.}
~~~

- PASS — preserve '27'
- PASS — preserve '32'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-08

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 28 to 33 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 28 to 33 degrees.}
~~~

- PASS — preserve '28'
- PASS — preserve '33'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-09

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 29 to 34 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 29 to 34 degrees.}
~~~

- PASS — preserve '29'
- PASS — preserve '34'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-10

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 30 to 35 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 30 to 35 degrees.}
~~~

- PASS — preserve '30'
- PASS — preserve '35'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-11

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 31 to 36 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 31 to 36 degrees.}
~~~

- PASS — preserve '31'
- PASS — preserve '36'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-12

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 32 to 37 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 32 to 37 degrees.}
~~~

- PASS — preserve '32'
- PASS — preserve '37'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-13

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 33 to 38 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 33 to 38 degrees.}
~~~

- PASS — preserve '33'
- PASS — preserve '38'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-14

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 34 to 39 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 34 to 39 degrees.}
~~~

- PASS — preserve '34'
- PASS — preserve '39'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-15

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 35 to 40 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 35 to 40 degrees.}
~~~

- PASS — preserve '35'
- PASS — preserve '40'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-16

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 36 to 41 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 36 to 41 degrees.}
~~~

- PASS — preserve '36'
- PASS — preserve '41'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-17

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 37 to 42 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 37 to 42 degrees.}
~~~

- PASS — preserve '37'
- PASS — preserve '42'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-18

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 38 to 43 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 38 to 43 degrees.}
~~~

- PASS — preserve '38'
- PASS — preserve '43'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-19

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 39 to 44 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 39 to 44 degrees.}
~~~

- PASS — preserve '39'
- PASS — preserve '44'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-20

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 40 to 45 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 40 to 45 degrees.}
~~~

- PASS — preserve '40'
- PASS — preserve '45'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-21

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 41 to 46 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 41 to 46 degrees.}
~~~

- PASS — preserve '41'
- PASS — preserve '46'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-22

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 42 to 47 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 42 to 47 degrees.}
~~~

- PASS — preserve '42'
- PASS — preserve '47'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-23

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 43 to 48 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 43 to 48 degrees.}
~~~

- PASS — preserve '43'
- PASS — preserve '48'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-24

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 44 to 49 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 44 to 49 degrees.}
~~~

- PASS — preserve '44'
- PASS — preserve '49'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-25

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 45 to 50 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 45 to 50 degrees.}
~~~

- PASS — preserve '45'
- PASS — preserve '50'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-26

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 46 to 51 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 46 to 51 degrees.}
~~~

- PASS — preserve '46'
- PASS — preserve '51'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-27

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 47 to 52 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 47 to 52 degrees.}
~~~

- PASS — preserve '47'
- PASS — preserve '52'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-28

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 48 to 53 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 48 to 53 degrees.}
~~~

- PASS — preserve '48'
- PASS — preserve '53'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-29

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 49 to 54 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 49 to 54 degrees.}
~~~

- PASS — preserve '49'
- PASS — preserve '54'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

#### caption-30

**Input**

~~~text
A line plot of temperature over time. Temperature rose from 50 to 55 degrees.
~~~

**Response**

~~~text
\caption{Temperature change over time showing an increase from 50 to 55 degrees.}
~~~

- PASS — preserve '50'
- PASS — preserve '55'
- PASS — covers temperature
- PASS — covers time
- PASS — LaTeX compiles
- Fixture rubric PASS. Checks the temperature, time, endpoints, direction, and compilation.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Checks the temperature, time, endpoints, direction, and compilation.

### 3.8 Fix LaTeX syntax

#### latex-01

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 1}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 1}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-02

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 2}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 2}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-03

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 3}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 3}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-04

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 4}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 4}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-05

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 5}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 5}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-06

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 6}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 6}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-07

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 7}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 7}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-08

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 8}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 8}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-09

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 9}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 9}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-10

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 10}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 10}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-11

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 11}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 11}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-12

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 12}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 12}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-13

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 13}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 13}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-14

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 14}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 14}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-15

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 15}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 15}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-16

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 16}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 16}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-17

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 17}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 17}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-18

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 18}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 18}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-19

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 19}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 19}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-20

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 20}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 20}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-21

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 21}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 21}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-22

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 22}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 22}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-23

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 23}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 23}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-24

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 24}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 24}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-25

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 25}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 25}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-26

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 26}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 26}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-27

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 27}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 27}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-28

**Input**

~~~text
\documentclass{article}
\begin{document}
\textitt{Sample 28}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textitt
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textit{Sample 28}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-29

**Input**

~~~text
\documentclass{article}
\begin{document}
\secton{Sample 29}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \secton
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\section{Sample 29}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

#### latex-30

**Input**

~~~text
\documentclass{article}
\begin{document}
\textbff{Sample 30}
\end{document}
~~~

**Relevant compiler diagnostic**

~~~text
original.tex:3: Undefined control sequence.
l.3 \textbff
~~~

**Response**

~~~text
\documentclass{article}
\begin{document}
\textbf{Sample 30}
\end{document}
~~~

- PASS — original reported target error
- PASS — proposal compiles
- PASS — expected change only
- PASS — original unchanged
- Fixture rubric PASS. Matches the expected fixture assertions and compiles.
- AI-assisted development review ACCEPTED. Accepted unchanged for this development fixture. Matches the expected fixture assertions and compiles.

