# SDD revision: local AI and integrated runtime

Revision: LAI-SDD-1.1, prepared 6 November 2026. Baseline: docs/requirements/auth-and-server/Design_Specification.md. The original document remains preserved. This companion is the tracked replacement for the architecture/low-level-design sections below.

| Change | Previous design | Current design | Reason / requirement |
|---|---|---|---|
| D-01 Runtime boundary | Proposed llama.cpp HTTP adapter on 127.0.0.1:8080 | Electron main owns a persistent private PythonAiClient worker over JSON-lines stdin/stdout | Local execution, FR-03.4; warm model reuse |
| D-02 Selection pipeline | Separate editor/WS-5 demo and engine components | CodeMirror selection -> typed preload -> authenticated project/role/word checks -> worker -> Runner/prompts | FR-03.1/03.2/03.5; VIEWER protection |
| D-03 State and cancellation | Simulated WS-5 engine | Loading/preparing/generating/completed/error states; request IDs reject late frames; cancel kills worker and clears staged text | FR-03.6 optional; FR-03.7 |
| D-04 Source safety | Proposed future diff/apply workflow | Read-only original/proposal fields with no automatic source-save path | Preserve source during generation/failure |
| D-05 Hardware admission | Fixed/reference GPU configuration | GGUF tensor estimates, nvidia-smi free-memory checks, largest estimated fit <=1,430 MiB with 256 MiB headroom; CPU layers/KV fallback | NFR-06; no driver-quota claim |
| D-06 Model registry | Separate model assumptions | Qwen3-4B Q4_K_M shared model; optional 1.7B outline specialist; shared local fallback if specialist missing | Assumption A-6 amendment; <=4,096 context |
| D-07 Package organization | Four independent shells/modules and duplicate backend | apps/desktop, apps/server, services/local-ai, shared packages; originals under reference/docs/requirements | One integrated build and explicit contracts |
| D-08 Network separation | Local-only/cloud modules developed separately | No cloud fallback from Python; guarded main-process cloud/auth gateway; persisted Local Only and explicit PDF consent | FR-03.4 and cloud/privacy integration |
| D-09 Preview compatibility | PDF.js modern renderer/worker | Matching PDF.js legacy renderer/worker with eval optimization disabled | Fixed reproduced Electron toHex preview failure |
| D-10 Cloud configuration | Environment-only provider credentials | Per-account AES-GCM-encrypted Gemini settings plus optional server defaults; narrow IPC, authenticated routes, key never returned | Integrated usability/security; cloud is separate from local tasks |
| D-11 Cloud timeout | 60 seconds | 300 seconds on client/server per attempt; retry requires fresh consent | Explicit user revision of cloud timing; compile limit remains 60 seconds |

## Low-level sequence

1. UI snapshots the actual editor selection. Controller rejects empty or >1,000 words.
2. Main validates identity, project ownership/role, task whitelist and transport size.
3. Worker validates again and reuses Runner/model. Inference has Python socket access disabled.
4. Tokens and runtime metadata travel as request-ID-tagged frames. UI stages output read-only.
5. Cancellation clears UI and stops native inference by terminating the process. The next run cold-loads.
6. Failure discards output; source changes require normal editor actions, not an implicit AI write.

## Design tradeoffs and next sprint

The 1.5 GB budget can force partial offloading and slower inference. A worker restart loses its warm model. Current memory admission is estimated, not a hard quota. Validate physical 2 GB reference behavior, repeat numerical benchmarks, and obtain human quality ratings. Extend task contracts to Tasks 6-8 and compile-log fix/test-compile integration with explicit request types rather than enabling disabled menu options alone.
