# Appendix B — Verification evidence by requirement

The links below identify the test implementations and recorded evidence. Scope is the standalone runtime.

| Requirement | Test and evidence |
|---|---|
| FR-03.1 | [Sprint 2 suite](verify_sprint2.py), exact menu and model registry. [Live runs](sprint2_live_results.json) record the model and outputs. |
| FR-03.2 | [Sprint 2 suite](verify_sprint2.py), whitespace rejection without loading, equivalent CSV/JSON, and selected figure forwarded to the caption model. [Appendix A](APPENDIX_A_240_CASES.jsonl) contains the expanded table and caption fixtures. |
| FR-03.3 | [Sprint 2 suite](verify_sprint2.py), missing/clean logs, first-error-only behavior, and mocked model repair. [Appendix A](APPENDIX_A_240_CASES.jsonl) contains original and proposed compiler results for the expanded repair fixtures. |
| FR-03.4 | [Regression suite](test_requirements.py), Python external and loopback socket denial in the offline inference path. |
| FR-03.5 | [Regression suite](test_requirements.py), 1,000/1,001-word boundaries and notes bypass rejection. |
| FR-03.6 | Removed from acceptance. |
| FR-03.7 | [Regression suite](test_requirements.py) and [Sprint 2 suite](verify_sprint2.py), injected model absence/OOM, error propagation, and unchanged source. |
| NFR-04 | [Sprint 1 archived metrics](requirements_report.txt) and [Sprint 2 live timings](sprint2_live_results.json). Sprint 1 used the numerical revision and Sprint 2 used timing collection. |
| NFR-06 | [Regression suite](test_requirements.py), [Sprint 2 live allocation](sprint2_live_results.json), and [Sprint 1 CPU evidence](requirements_report.txt). Allocation estimates and policy tests establish the revised criterion. |
| NFR-07 | [240-case runner](verify_240.py) and [Appendix A](APPENDIX_A_240_CASES.jsonl). The current run executed 240 cases. All passed their automatic checks and 233 were accepted unchanged under the provisional AI-assisted development rubric. The readable Appendix A records both decisions per case. [Sprint 1 historical ratings](requirements_report.txt) cover its original five tasks. |

The model discovery update was followed by nine passing Sprint 2 acceptance tests and 30 passing targeted regression tests. The local Windows Python interpreter imported llama-cpp-python and loaded Qwen3-4B Q4_K_M from the existing model cache.

## Full regression rerun

[Captured execution log](APPENDIX_B_REGRESSION.txt) records all 45 regression checks and nine Sprint 2 acceptance checks passing after the model discovery change.
