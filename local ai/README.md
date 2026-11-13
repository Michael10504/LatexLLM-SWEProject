# Local AI Tasks 1–8

Run the standalone editor-assistance menu from this folder.

```powershell
python local_ai.py
```

Use choices 1–7 with selected text. End the input with `.end`. The table task
handles JSON arrays, CSV and TSV directly and sends prose to Qwen for extraction.
The caption task accepts a description or figure environment and returns a
LaTeX caption. Both render text with escaped LaTeX characters.

For Task 8, supply the latest compile log and the source file it identifies.

```powershell
python local_ai.py --compile-log main.log --source main.tex
```

Select 8. It reads the first error and returns corrected source as a proposal.
The source file stays untouched. Supported common command typos use a rule.
Other located errors use Qwen for a single-line repair. A missing or clean log
prevents inference. Unlocated errors require a compiler log with line numbers.

Install the dependencies from requirements.txt in your Python environment.
Place Qwen3-4B-Q4_K_M.gguf beside local_ai.py or use the matching model already
installed under services/local-ai in the integrated checkout. This is the
only model used by the eight-task runtime.

## Verification

```powershell
python verify_sprint2.py
python verify_sprint2.py --live
python -m unittest discover -p test_requirements.py
```

The live command needs pdflatex and the local model. It compiles controlled
fixtures with shell escape disabled. For an arbitrary repair proposal, review
it and compile it in your project sandbox before applying it.

See REVISED_REQUIREMENTS.md and SPRINT2_VERIFICATION.md for the current
acceptance scope and results. requirements_report.txt and the legacy
performance/quality tooling in test_requirements.py describe Sprint 1.
