# Formal testing and documented execution

Prepared 6 November 2026 from execution records dated 30-31 October. No new complete application test run was performed solely to author these slides.

## Method

Requirements-based verification with equivalence partitioning, boundary-value analysis, decision tables, state-transition testing, injected failures and integration/regression testing. Identify input partitions and states, define an expected result and model-call/source-safety assertions, execute against isolated fixtures, compare observed output and preserve evidence. This is a formal test-design methodology; it is not a mathematical proof of correctness.

## Recorded execution inventory

| Suite | Count | Recorded result | Evidence scope |
|---|---:|---|---|
| Compile service | 120 | PASS in component baseline | Mostly automated sandbox/parser/IPC fixtures |
| Cloud/privacy | 44 | PASS; rerun after timeout changes | Gateway, consent, PDF validation and Local Only |
| WS-5 controller | 12 | PASS | Includes eight-task fixture contract; production Tasks 6-8 remain deferred |
| Desktop storage/Python IPC | 2 | PASS | Path containment; actual Python subprocess with explicit stub |
| Backend | 13 | PASS in baseline | Later full rerun had two 5-second project setup-hook timeouts; targeted cloud-timeout case passed |
| Local AI engine/policy | 45 | PASS in recorded rerun | Mocks and loopback fixtures; no quality/performance certification |
| Quality helpers | 3 | PASS | Reviewer calculation tooling, not quality ratings |
| HTTP/provider integration | 3 | PASS | Isolated DB, synthetic keys, mocked provider transport |
| Electron end-to-end | 1 | PASS | Actual hidden app, visible PDF canvas, selected-text AI/cancel, account settings and privacy, explicit adapters |
| Total recorded baseline | 243 | PASS at recorded snapshots | Not a fresh all-green run or a claim that all requirements pass |

## Execution commands

Use Node 22.12+ and the configured Python environment from the root README.

```powershell
npm run build
npm test
npm run test:integration
npm run test:desktop
python -m unittest discover -s services/local-ai -p test_requirements.py
python -m unittest discover -s qa/ws5 -p test_evaluate.py
```

Use isolated test databases/profiles. On restricted Windows hosts, use an authorized local process and workspace temp/cache locations; earlier permission failures disappeared under that test setup. Preserve test output and environment details with the run. Do not run destructive cleanup against development data.

## Measured local model smoke

Input: The results is preliminary. Output: The results are preliminary.
Qwen3-4B Q4_K_M on actual GTX 1650 4 GB, 1.5 GB admission budget, 14/37 GPU layers. First text: cold 31.0 s, warm 1.0 s. Total: cold 32.886 s, warm 3.808 s. Source: docs/VERIFICATION.md. These are one cold and one warm request, not the 20-run benchmark. The cold observation exceeds the revised 30 s goal. No p95/median throughput or 150-word rewrite acceptance is established by this pair.

## Defects and limitations

- Reproduced PDF renderer error: a.toHex is not a function. Fixed with matching PDF.js legacy renderer/worker; added visible-canvas assertion. Earlier compile-IPC success alone missed this UI defect.
- Removed fabricated fixed errors from the demo compiler. Demo PDF and recorded AI output remain explicitly labelled.
- Gemini 503 and timeout reports show live-service availability risk. Diagnostic, request-format and timeout tests pass; no successful live Gemini paper summary is claimed in the stored test evidence.
- Physical 2 GB GPU coverage, all-task peak VRAM, repeated numerical NFR-04 benchmarks, and two-human quality review remain to be completed.
- Historical quality sections conflict, including a notes 23/30 result. Do not claim NFR-07 PASS from the old report heading.

See Formal_Test_Cases_and_Results.csv for cases, inputs, expected outcomes, method, evidence and limitation per requirement. Original detailed records remain in docs/VERIFICATION.md and services/local-ai/requirements_report.txt.
