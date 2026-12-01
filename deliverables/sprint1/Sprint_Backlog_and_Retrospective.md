# Sprint backlog and retrospective

Prepared 6 November 2026 from recorded implementation evidence. This is a draft for the team to review, not an invented retrospective meeting.

## Selected backlog

| Priority | Feature / work item | Owner role | Evidence / definition of done |
|---|---|---|---|
| Highest | Local runtime and offline adapter contract | Member 4 | Local selection reaches worker, streamed frames and errors preserved, no cloud fallback |
| Highest | Local execution and CPU/GPU admission | Member 4 | Policy cases and local subprocess tests; hardware acceptance remains separately pending |
| High | Input validation and five prompt templates | Member 4 | Empty/1,000/1,001-word tests, role gate, all five task fixtures |
| High | Integrated read-only AI panel | Member 5 + Member 4 | Actual selected text, stream/cancel/recovery, unchanged source |
| High | Auth/projects, compile/PDF and cloud/privacy integration | Respective workstream owners | Shared app, isolated end-to-end scenario; live service limits documented |
| High | Performance/quality evidence and change tracking | Members 4/5 + reviewers | Numeric requirements and traceability recorded; pending criteria disclosed |

## What went well

- A shared application and narrow IPC contracts joined separate contributions without requiring cloud inference for local tasks.
- Explicit offline adapters enabled UI and transport testing without GPUs/provider credentials.
- Reusing the loaded worker reduced observed first-text delay from 31.0 s cold to 1.0 s warm on one short grammar pair.

## What could improve

- A compile-IPC-only test missed a real PDF.js renderer failure. The visible-canvas regression now checks the user-facing result.
- Historical reports contain conflicting acceptance revisions and pass labels. Maintain one revision register and classify unit, fixture, live performance and human-quality evidence separately.
- Cold starts, resource constraints, Docker setup and provider 503/timeouts complicate live demonstrations. Rehearse dependencies and preserve explicit fixture labels.

## Proposed next-sprint plan

| Action | Proposed owner | Success criterion | Timing |
|---|---|---|---|
| Implement Tasks 6-7 | Member 4 + Member 5 | Table/caption selected-input contracts, no-selection/word-limit tests and read-only staging | Next sprint, team schedules |
| Implement Task 8 and compile-log integration | Member 4 + compile owner | Missing/clean-log handling, first-error fix and sandbox test-compile tests | Next sprint, team schedules |
| Repeat performance and resource validation | Member 4 | >=20 measured warm runs, exact 150-word rewrite, cold first token, actual token counts and all-task peak VRAM records on stated hardware | Next sprint, team schedules |
| Complete output-quality evaluation | Member 5 + independent reviewer | 30 prompts per task, identified reviewers, correction/word-edit evidence and per-task >=80% threshold assessed | Next sprint, team schedules |
| Add future diff/accept/undo workflow | UI/editor owners | Explicit review/accept action, source-safe cancellation and undo tests | Next sprint, subject to scope |
| Reduce test/demo environment failures | Integration owners | Isolated fixtures, adequate test harness limits, visible rendering and deterministic provider-failure checks | Next sprint, team schedules |
