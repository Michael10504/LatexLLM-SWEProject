# Sprint 2 retrospective

Member 5 contribution · 29 November 2026

The shared editor hooks let the review UI use the same undo history as typing and version restoration. The executable contract test used two replacements of different lengths, which would expose an offset calculated against the already modified buffer. The historical comparison also worked with the exact payload supplied by Version History.

The main integration delay came from different branches carrying different versions of the local runtime. The desktop on main advertised five executable tasks while WS4 had already verified eight and stored the outputs on its own branch. Inspecting the actual archive recovered the work behind the reported quality scores and prevented 240 unnecessary inference runs.

A standalone compile result and a desktop acceptance check answer different questions. The former demonstrates that a generated fragment compiled in its recorded fixture. The latter must compile the actual proposed document, including the chosen subset of hunks, while preserving the editor buffer. The review now checks the specific candidate and keeps acceptance locked when validation is unavailable.

## Proposed follow-up for the team

| Owner | Next checkpoint | Evidence to bring |
|---|---|---|
| Members 3 and 5 | Before closing the integrated LaTeX gate | Successful and failed candidate builds from the Docker-backed desktop flow, including a partial-hunk decision. |
| Members 5 and 6 | Before declaring dual-review quality acceptance | Paper manifest, 20 real summaries, two reviewers per item, decision reasons and the per-group workbook totals. |
| Members 2 and 5 | Sprint review | Run the shared undo and History Compare checks together and record the tested commit. |
| Team | Submission review | Confirm whether the ten scripted usability trials satisfy the course rubric or whether participant observations are required. |

These are proposed actions for discussion. The document records the Member 5 work and leaves team agreement and participant feedback for the retrospective meeting.
