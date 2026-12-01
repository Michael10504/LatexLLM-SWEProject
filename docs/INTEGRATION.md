# Integration architecture and requirement boundaries

The root application combines all four contributions without rewriting their
original specifications to make tests pass.

| Contribution | Active code | Preserved sources |
|---|---|---|
| Local AI | services/local-ai; private Python JSON-lines worker | Existing CLI, test fixtures, historical report and GPU settings example |
| WS-5 UI/QA | packages/ai-panel; desktop assistant panel | reference/ws5-ai-ui-qa; qa/ws5 |
| Cloud summary | packages/cloud-summary; apps/server | reference/cloud-summary-server |
| Auth/projects/editor/compiler | apps/server; apps/desktop; packages/compile-service | docs/requirements; docs/legacy-run-guide.md |

Only apps/server runs as the shared authentication/Prisma/cloud backend. The
duplicate reference server and original WS-5 shell are provenance, not build
targets. Active JavaScript packages share a root npm workspace/lockfile; Python
uses the root requirements.txt.

## Runtime connections

1. The renderer reads the CodeMirror selection through a narrow preload API.
   Electron main validates ownership, role, task, selection and request size.
2. Python keeps the model loaded between requests and streams JSON-lines over
   private stdin/stdout. It has no HTTP listener or cloud fallback. Cancellation
   kills inference, discards staged output and leaves source unchanged.
3. The WS-5 controller displays read-only original/proposal fields. There is no
   implicit apply/save action for AI responses.
4. Cloud uses a separate native PDF picker, PDF validation and fresh consent.
   The shared gateway enforces persisted Local Only state for online auth,
   account settings and cloud requests, including localhost relays. The relay
   validates PDFs again, keeps them in memory, and aborts upstream on disconnect.
5. The original compile/PDF panel resolves project access in Electron main and
   uses the existing local Docker sandbox independently of cloud/model state.

## Scope reconciliation

| Area | Integrated behavior and limits |
|---|---|
| FR-03.1/03.2 | All eight tasks enabled in production. Sprint 1 shipped Tasks 1-5; Tasks 6-8 were added in Sprint 2. Table, caption and fix-LaTeX proposals are compiled in the sandbox on a project copy before Accept is enabled (FR-02.7). |
| FR-03.3 | Fix LaTeX takes the latest compile log in production. Original compile-log controller tests preserved. |
| FR-03.4 | Private process IPC replaces the earlier port-8080 HTTP adapter proposal; local execution/privacy remains. |
| FR-03.5 | Empty and >1,000-word selections rejected before inference by controller, Electron main and Python. |
| FR-03.6/03.7 | Streaming, cancellation and failure discard retained. AI never saves source changes. |
| NFR-04/06 | Existing CPU/GPU planner, <=4096 context and 1.5 GB AI admission estimate retained. Estimates are not driver-enforced caps; integration tests do not certify reference-machine speed or peak VRAM. |
| NFR-07 | Prompt runner and independent-review tools preserved. Fixtures and preliminary AI review cannot replace two required human reviewers. |
| Cloud | Persisted Local Only, per-attempt consent, size/page validation, read-only output and server credential storage retained. Missing live configuration returns an error. |
| Projects | Main-process ownership checks; VIEWER cannot save/run AI. Existing backend role tests retained. Sharing, server synchronization and version history were added in Sprint 2 (see below). |
| FR-08.1/08.3 | Cancelled in Sprint 3: versions after 5 minutes of inactivity and on close. Versions are recorded on manual save, on a named version, and around a restore (labels: user name, "Manual Save", pre-restore snapshot, restored version). See "Sprint 3 cancellations" below. |
| FR-09.3 | Cancelled in Sprint 3: link expiry. Links stay valid until the Owner revokes them. See "Sprint 3 cancellations" below. |

The optional private outline specialist is preferred when available; otherwise
the verified public Qwen3-4B-Q4_K_M model handles the outline prompt locally.
No model/provider key is committed.

Successful online login may be cached with OS-backed encryption for at most
eight hours. No plaintext fallback is stored if OS encryption is unavailable.
Logout clears the cached session.

## Account API settings and explicit demo mode

Signed-in users can enter a Gemini key under Paper summary / Account API
settings. The password field holds it only until the save attempt finishes.
The server persists AES-256-GCM ciphertext for the authenticated account and
returns configuration without the key. A server secret or ignored per-database
master-key file enables restart persistence; protect and back up that key.
Gemini receives inline PDF data only after consent. Custom HTTPS relays remain
supported. Local Only blocks account API requests as well.

Normal Python launch disables inherited stub flags. --stub explicitly enables
fixture adapters; --stub-compile enables only the compiler fixture. Demo cloud
never calls Gemini even when an account key is saved. The demo compiler returns
a labelled sample PDF and no fabricated source diagnostics. Real LaTeX errors
require Docker compilation.

See VERIFICATION.md for executed checks and remaining live-service checks, and
the root README for installation and usage.

Cloud timeout revision (31 October 2026, explicit user request): per-attempt cloud summarization timeout increased from 60 seconds to 300 seconds on both desktop gateway and server provider requests. Original SRS copies remain preserved; this paragraph records the runtime requirement change. Retry still requires fresh consent, and Local Only still aborts in-flight external work.

Sprint 3 timeout restoration (1 December 2026, WS-6): with the default model changed to gemini-3.5-flash-lite, measured summaries took 3.0–10.9 s, so the per-attempt cloud summarization timeout is back to the SRS value of 60 seconds on both the desktop adapter and the server provider request. This supersedes the 300-second revision above.

Sprint 2 server collaboration (WS-1, revised 28 November 2026): the server now holds a central copy with numbered revisions (download, pull, revision-checked push; UC-25 to UC-27), version history with transactional restore, invitations/roles, and a notification-only WebSocket (/events) for FORCE_DISCONNECT, ROLE_UPDATED and new-revision notices. There is no real-time co-editing (SRS FR-09.5); the member-deliverables guide's y-websocket/CRDT item is met by the sync model instead. The desktop client uses it (download, pull, push, conflicts, sharing links). See docs/sprint2/WS1-backend-collaboration.md.

NFR-09 availability scope (proposed 1 December 2026 by WS-1 and approved by the team; NFR-09 in the tracked SRS now carries the wording below, and the tracked SDD refers to it): NFR-09 (server functions available at least 99.0% of each month, excluding maintenance announced 24 hours ahead) is not achievable while the course demonstration server runs on a team member's computer behind a tunnel (docs/SHARED-SERVER.md): a single night with that computer off exceeds the 7 h 12 min monthly allowance. Approved wording: "NFR-09 applies to a production deployment on always-on hosting. The course demonstration server is hosted on a team member's computer and has no availability target; availability is verified by analysis of the design and a measured recovery test." Supporting analysis: local functions have no server dependency, and an outage stops only login, sharing and synchronization; unsynced edits stay local and are pushed once after recovery, with retried pushes applied once (pushId); the server restarts on its existing database without invalidating sessions. Evidence: tests/desktop/server-outage.test.cjs kills the server mid-session, verifies local editing, compilation and local AI during the outage and prompt failure of push, dashboard and share links, then restarts the server and verifies the offline edit is pushed once with no new login (measured restart to healthy: about 1.6 s). If always-on hosting becomes available (for example an Oracle Cloud Always Free VM with the systemd services in docs/SHARED-SERVER.md), the original 99.0% target can be reinstated and measured with an external uptime monitor over a full month.

Sprint 3 cancellations (1 December 2026; approved by the team and recorded with "Sprint 3 note:" paragraphs in the tracked SRS and SDD):
- FR-08.1 (b) and (c), versions after 5 minutes of inactivity and when a document is closed, are cancelled, and FR-08.3 lists a version label instead of those triggers. A server version records the whole project at the current server revision, so recording one first pushes local edits, and that push is accepted only when the local copy is up to date (FR-10.3). An automatic version would share edits the user did not ask to push and would fail whenever another member had pushed in the meantime. Versions are recorded on manual save, on a named version, and around a restore (VersionService triggers MANUAL, PRE_RESTORE, RESTORE). While the server is unreachable, the desktop records, lists and restores versions in the project's local .versions folder, so FR-06.4 and the TR-01.7 mitigation still hold. Autosave never records a version.
- FR-09.3 link expiry (default 7 days, maximum 90) is cancelled. A link stays valid until the Owner revokes it; revoked and unknown tokens get the same "invalid or revoked" answer, and members who already joined keep their role until the Owner changes or removes it. The Share dialog lists each active link with its role, creation time and use count.
- The tracked SRS also corrects the stale FR-11 references to FR-10 (synchronization), and the tracked SDD sets the minimum GPU to the SRS value of 2 GB of VRAM. The recorded local AI runs used a 4 GB GTX 1650 held to the 1,430 MiB admission budget.
