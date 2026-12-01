# SRS revision: local AI Tasks 1-5

Revision: LAI-SRS-1.1, prepared 6 November 2026. Baseline: the preserved original SRS in docs/requirements/auth-and-server/Requirements_Specifications.md. This is a tracked replacement section for Sprint 1, not a claim of institutional approval or full requirement acceptance.

## Change tracking

The table preserves previous wording in summary and supplies current replacement wording. Keep requirement IDs unchanged when incorporating it into the SRS. Scope changes reflect the user's earlier instructions. The numeric NFR-04 revision comes from the summary of services/local-ai/requirements_report.txt; that historical report also contains an earlier measurement-only draft. This revision explicitly selects the numeric version and records the disagreement rather than silently claiming both versions apply.

| ID | Previous wording | Current Sprint 1 replacement |
|---|---|---|
| FR-03.1 | Exactly eight local AI tasks. | Sprint 1 shall provide organize notes, section outline, clarity rewrite, academic tone and grammar checking. Tasks 6-8 are deferred to Sprint 2. |
| FR-03.2 | Tasks 1-7 use selected text. Empty selection prevents model invocation. Table and caption tasks generate their corresponding LaTeX. | Tasks 1-5 shall use only the current editor selection. Empty or whitespace-only input shall prompt selection and shall not invoke the model. |
| FR-03.3 | Task 8 uses the latest compile log and fixes its first error. Missing log prompts compilation. An error-free log prevents inference. | Deferred to Sprint 2 with Task 8 and compile-log-driven fix generation. |
| FR-03.4 | All local AI input/output stays on the user device regardless of Local Only. | All local AI inference shall execute on the user device without external transmission of its input or output. Private Python process IPC is permitted; a port-8080 HTTP server is not required. |
| FR-03.5 | Reject selected input exceeding 1,000 words. | The system shall reject selected input exceeding 1,000 words before invoking the model and request a smaller selection. Exactly 1,000 words passes word validation, subject to the separate model-token capacity check. |
| FR-03.6 | Stream output and show Cancel. Cancellation discards partial output and leaves the document unchanged. Should. | Removed from mandatory local-AI acceptance at user request. Streaming and cancellation remain implemented as optional supported behavior. Cancellation shall discard staged output and preserve source when this feature is used. |
| FR-03.7 | Display an error when the model is unavailable or fails and leave the document unchanged. | On runtime/model failure, the system shall show a clear error, discard incomplete output, preserve source and keep the editor responsive. |
| NFR-04 | Warm first token p95 <=3 s; median generation >=20 tokens/s; 150-word rewrite p95 <=15 s; cold first token <=20 s. At least 20 reference-machine runs. | Using automatic GPU/CPU offloading, warm first-token p95 shall be <=15 s, median output generation >=2 tokens/s, exact 150-word clarity rewrite p95 <=60 s, and cold load-to-first-token <=30 s with loading status. Record at least 20 measured warm runs excluding cold/warmup runs, model, hardware and offload configuration. |
| NFR-06 | Peak GPU memory <=3 GB on the original 4 GB reference configuration; context <=4,096 tokens. Later user revision set a 2 GB GPU target and 1.5 GB AI cap. | The runtime shall target a 2 GB GPU using a conservative 1.5 GB decimal AI admission budget (1,430 MiB), context <=4,096 and 256 MiB device headroom. It shall select the largest estimated layer allocation fitting the budget/current free VRAM, keep remaining layers and KV cache on CPU, and use CPU-only execution when GPU resources/backend/telemetry are unavailable. CPU execution requires sufficient RAM. Estimates and sampled checks shall not be represented as a driver-enforced hard cap. |
| NFR-07 | 30 prompts per local task; >=80% usable with <=10% word edits by both of two reviewers. Task 8 corrected source must compile. Cloud scope adds 20 papers. | Sprint 1 shall evaluate 30 prompts for each of Tasks 1-5 (150 outputs). At least 24/30 per task shall be usable unchanged or with <=10% output-word edits without changing meaning. Record corrected output, edit counts, omissions and unsupported claims, and identify reviewer status. A single AI-assisted review is preliminary/provisional; formal two-human-reviewer acceptance is not established by AI-only ratings. Tasks 6-8 and cloud-paper ratings remain outside this local Sprint 1 data set. |

## Acceptance status and reference configuration

- Functional evidence: recorded unit/component and integrated UI tests support the tested Tasks 1-5 paths. Deferred tasks have no production acceptance claim.
- NFR-04: acceptance remains pending. The later smoke observation showed 31.0 s cold first text, exceeding the revised 30 s target in that observation. A 1.0 s warm observation is one request, not a p95. It is not the required 150-word rewrite or >=20-run data set.
- NFR-06: adaptive policy tests pass; peak-memory compliance on every task of the 2 GB reference target is not established. Actual recorded hardware was GTX 1650 4 GB with a 1.5 GB admission budget. Do not relabel it a physical 2 GB GPU.
- NFR-07: preliminary AI-only review is provisional. Historical sections conflict (including notes 23/30 in one section); no aggregate or per-task quality pass is claimed here. The original two-reviewer requirement remains a separate formal baseline unless explicitly amended by the project authority.
- FR-03.6: removed from required acceptance in the standalone revision, retained in integration as an optional feature. The original Should statement remains traceable.

## Sprint 2 scope

Tasks 6-7: selection-based LaTeX tables and captions. Task 8: compile-log-driven first-error fixes, missing/clean-log validation, and sandbox test-compile before any future acceptance workflow. Add explicit diff/accept/undo only after their own requirements and tests are complete.

## Sources

- docs/requirements/auth-and-server/Requirements_Specifications.md (original FR-03.1 to 03.7 and NFR-04/06/07)
- services/local-ai/requirements_report.txt (standalone revisions and historical evidence)
- docs/INTEGRATION.md and docs/VERIFICATION.md (later integrated behavior and evidence)
