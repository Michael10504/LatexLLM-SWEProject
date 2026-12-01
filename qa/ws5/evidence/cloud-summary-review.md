# Cloud summary review: 5 papers (WS-6)

- **Date:** 1 December 2026
- **Build:** main (integrated app), desktop app → server relay → provider
- **Provider and model:** Google Gemini, `gemini-3.5-flash-lite` (account key; same settings for all 5)
- **Case list:** `qa/ws5/fixtures/paper-selection.csv` (source, SHA-256 and expected points recorded before any summary was generated)
- **Review method:** AI-assisted review (Claude), as for the local-AI review. Each summary was compared with the paper's full text and the pre-recorded expected points: research question, methods, key findings and numbers, limitations, and no unsupported claims. Specific names and numbers in each summary were searched for in the paper text.
- **Ratings:** *usable* (no change needed), *minor edits* (at most 10% of output words, meaning kept), *unusable*.
- **Target:** at least 80% usable or minor edits, i.e. at least 4 of 5 (team decision: 5 papers instead of 20).

## Results

| Case | Paper | Time | Rating | Reason |
|---|---|---|---|---|
| summary-01 | Elsherif, *Arab AI Slop and the Precarious Politics of Digital Kitsch* (essay, 10 pp.) | < 60 s | Usable | Covers the focus, the observation-based method (creator accounts, tutorials, Arabic Reddit forums), the humiliation/sovereignty fantasies, gendered roles, digital kitsch (Adorno, Benjamin), the precarious "lumpen proletariat" creators, and both limitations (no direct contact with creators; phenomenon still unfolding). Specific details checked against the text (belly/pole dancers, Clinton baking kahk, Queen Elizabeth as grandma, former call-centre workers, closing line on tech companies). No unsupported claims. |
| summary-02 | Koopman & Koopman, *What is artificial intelligence? A definition from the South* (commentary, 5 pp.) | < 60 s | Usable | States both questions, the Ubuntu/Fanon/Arendt lens, "universal thingification", automation of relations, thoughtlessness, and the authors' own caveat (phenomenological, not deterministic; AI has no intentions). Correctly presents it as an argument, not a study. No unsupported claims. |
| summary-03 | Geng & Trotta, *Is ChatGPT Transforming Academics' Writing Style?* (19 pp.) | < 60 s | Minor edits | Correct question, data (~1 M arXiv abstracts, May 2018–Jan 2024), method (word frequencies, GPT-3.5 simulation, noise model, calibration, words that decrease), findings (cs ≈ 35 %, astro and cond-mat 10–20 %, math smallest; "is/are" down, "significant" up) and limitations (simple-prompt baseline, impact could exceed 1, indirect influence). One detail is not in the paper: the Google Ngram range "1800s to 2019" (remove 3 words). |
| summary-04 | Kobak et al., *Delving into LLM-assisted writing in biomedical publications through excess vocabulary* (16 pp.) | < 60 s | Usable | All key numbers match the paper: 15.1 M of 24.8 M PubMed abstracts 2010–2024, ≥ 13.5 % lower bound (≥ 200,000 papers/yr), Covid Δ = 0.069, UK/Australia ≈ 0.05 vs China/Korea/Taiwan ≈ 0.20, Sensors 0.25, Cureus 0.20, MDPI/Frontiers ≈ 0.20, Nature/Science/Cell 0.07, 0.34–0.41 subcorpora. All four limitations from the paper, plus gender inference (55 %). Formatting only: one inline LaTeX expression (`$15.1\text{ M} \times 273\text{ K}$`) shows as raw markup. |
| summary-05 | Bao et al., *Examining Linguistic Shifts in Academic Writing Before and After the Launch of ChatGPT* (42 pp.) | < 60 s | Usable | Three research questions, data (1,582,837 → 905,057 → 823,798 abstracts; Dec 2022 excluded), tools (TAALES, TAALED, TAACS, TAASSC, TAACO, TextBlob; OpenAlex), statistics (regression, KS tests), findings (LLM-preferred words up, syntactic complexity down, readability −5.6 % FRE, cohesion down, NNES gap narrowing, CS most, maths least) and all three limitations. Checked against the text. |

## Score

**5 / 5** usable or minor edits (4 usable, 1 minor edits). **Pass** (target ≥ 4 / 5). No execution failures. All 5 summaries returned in under 60 seconds.

## Checks done in the same run

- The consent dialog showed the correct file and the provider before each upload.
- Cancel in the consent dialog, Local Only blocking, and Retry opening a new consent dialog were verified in the full system test (S2, S6, S8: pass).

## Notes

- Papers 1 and 2 are an essay and a commentary rather than empirical studies. Their summaries were judged on the argument and the authors' own caveats.
- This is an AI-assisted review. A second human reviewer has not rated these outputs.
- The PDFs are not committed; their SHA-256 values are in the case list.
