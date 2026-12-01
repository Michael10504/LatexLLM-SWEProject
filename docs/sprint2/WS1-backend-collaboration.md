# Sprint 2 — WS-1: Backend, authentication and collaboration server

Owner: Member 1 (WS-1). Scope: server only (`apps/server`). No desktop client
code was changed; the client hand-off is in [section 8](#8-handoff-to-other-workstreams).

## 0. Design decision: no real-time co-editing

SRS FR-09.5 states: *"The system shall not provide real-time co-editing.
Editors shall combine changes through synchronization."* The server
therefore implements the repository-synchronization model of the SRS and
Design Specification: UC-25 Download, UC-26 Pull, UC-27 Push and UC-28 Resolve
Merge Conflict, following sequence diagram 9 and class diagram 5
(`RepositoryController`, `ServerProjectStore`).

The member-deliverables guide asks for a "Real-Time CRDT Sync Server
(y-websocket)" under FR-10.1/10.4/10.5, and Stage 5 mentions live cursors. That
conflicts with FR-09.5. An earlier draft of this sprint followed the guide and
was replaced before it was committed. Each guide item is now met by the
SRS-compliant equivalent:

| Guide item (FR-10.1 / 10.4 / 10.5) | Delivered instead |
|---|---|
| Authenticated sync server | `/projects/:id/snapshot`, `/changes`, `/push`, using the same session tokens and server-side role checks |
| Reject write frames from Viewer sockets | Viewers can download and pull; every push from a Viewer returns **403** (FR-10.3) |
| Concurrent edits without data loss | A push must name the head revision (`baseRev`); an outdated push returns **409 OUTDATED** ("pull first"), so no change can overwrite one its author has not seen |
| Order concurrent create/rename/delete | Every accepted push commits **one** numbered revision. Concurrent pushes from the same base: the first to commit wins and the rest must pull. All observers see the same revision order. |
| WebSocket `FORCE_DISCONNECT` on revoke or demote | Kept, on a **notification-only** socket `/events/<projectId>` that carries no document content and accepts no client frames |

The SRS, Design Specification and the guide's Stage 5 (live cursors via
`y-codemirror.next`) should be aligned with this in the sprint change log
(PR-03.3, WS-6). Live cursors and avatars are out of scope while FR-09.5 stands.

## 1. Requirement traceability

| Requirement | Delivered | Code | Tests |
|---|---|---|---|
| FR-06.3 relay abort ≤ 1.0 s | Upstream provider request bound to an `AbortController`, aborted synchronously when the client connection closes. A client disconnect is not reported as a timeout, and no response is attempted after it. | `controllers/SummarizationController.ts` | TC-S2-01, 02 |
| FR-08.2 version metadata | `ProjectVersion {number, authorId, createdAt, message?, trigger, rev, blobRef}`; content-addressed snapshot blobs. Unchanged content records no new version (SRS FR-08.2). | `services/VersionService.ts` | TC-S2-03 |
| FR-08.5 transactional restore | One transaction: PRE_RESTORE head snapshot → files rewritten as one new revision → RESTORE version. Restores a whole project or one file. | `services/VersionService.ts` | TC-S2-04 – 06 |
| FR-09.1 invite by username | `POST /projects/:id/invite`; the invitee accepts or declines, and the Owner revokes or re-roles a pending invitation | `services/MembershipService.ts` | TC-S2-07, 08 |
| FR-09.2 change or revoke roles | `PUT` / `DELETE /projects/:id/members/:userId`, Owner only; the Owner role is immutable | `services/MembershipService.ts` | TC-S2-09, 10 |
| FR-09.5 Owner-only deletion and access changes | 403 for every non-Owner access mutation; deleting a project closes every collaborator's socket | `services/ProjectAccess.ts` | TC-S2-10, 14 |
| FR-09.6 immediate revocation | Revoke → `FORCE_DISCONNECT` and close 4403, and a reconnect gets HTTP 403. Demote → `ROLE_UPDATED`, then `FORCE_DISCONNECT` and close 4001, and the reconnect shows the new role. Logout → close 4401. Every HTTP request is re-checked. | `sync/ProjectEvents.ts` | TC-S2-11 – 13 |
| FR-10.1 download / sync | Consistent snapshot for every role; changes since a revision; projects that existed only locally can be imported (UC-27 2c) | `sync/SyncService.ts` | TC-S2-15, 16 |
| FR-10.4 no data loss | `baseRev` check plus a conditional head bump; an outdated push changes nothing | `sync/SyncService.ts` | TC-S2-17 |
| FR-10.5 ordered file operations | One revision per push; deterministic winner among concurrent pushes; whole-push atomicity; idempotent `pushId` retry | `sync/SyncService.ts` | TC-S2-16, 18, 19 |
| SRS FR-10.6 / 10.7 | A lost connection applies nothing. Compilation outputs (`.aux`, `.log`, `.synctex.gz`, generated `<main>.pdf`, …) are excluded. | `sync/SyncService.ts`, `services/FileRules.ts` | TC-S2-20, 21 |
| SRS FR-09.5 | No live document channel exists; the event socket carries no content | `sync/ProjectEvents.ts` | TC-S2-13, 22 |

## 2. Data model (migration `20261116120000_sprint2_versions_sharing_sync`)

The migration is additive: six new tables and one new column, `Project.headRev`.

| Table | Purpose |
|---|---|
| `ProjectFile` | Central copy of each file. Text (`.tex/.bib/.sty`) is stored as UTF-8 and binaries (`.png/.jpg/.pdf`) as base64. `rev` is the revision that last changed the file. |
| `ProjectRevision` | One committed revision: `rev`, `authorId`, `kind` (`PUSH`, `RESTORE` or `IMPORT`), `pushId?` (unique per project), `changeCount`, `createdAt` |
| `ProjectChange` | Ordered file-level log per revision (`upsert`, `delete`, `rename` + `fromPath`), used by Pull and by the revision list |
| `VersionBlob` | Per-project content-addressed (sha256) JSON snapshot `{mainFile, files[]}` |
| `ProjectVersion` | Named snapshot: `number`, `authorId`, `createdAt`, `message?`, `trigger` (`MANUAL`, `PRE_RESTORE` or `RESTORE`), `restoredFrom?`, `rev`, `blobRef` |
| `ProjectInvitation` | `inviterId`, `inviteeId`, `role`, `status` (`PENDING`, `ACCEPTED`, `DECLINED` or `REVOKED`), `createdAt`, `respondedAt` |

Everything cascades when its project is deleted (FR-01.4). A new project starts
at revision 1, holding `main.tex`.

## 3. HTTP API

All routes need `Authorization: Bearer <session token>`. A missing project
returns 404; a non-member or an insufficient role returns 403. The server
enforces this regardless of the client.

**Synchronization (UC-25 to UC-27)**

| Method & path | Who | Request → response |
|---|---|---|
| `POST /projects` | any user | `{name, files?: [{path, content}], mainFile?}` → 201 `{id, mainFile, headRev: 1, role: OWNER, excluded?}`. `files` imports a project that existed only locally (UC-27 2c). |
| `GET /projects/:id/snapshot` | member | Download: `{headRev, mainFile, files: [{id, path, encoding, content, sizeBytes, rev}]}`, read in one transaction |
| `GET /projects/:id/head` | member | `{headRev, mainFile}` |
| `GET /projects/:id/changes?since=N` | member | Pull: `{since, headRev, upToDate, changes: [{op: upsert \| delete, path, content?, encoding?, rev?}], renames: [{rev, from, to}]}`. Each path touched after N is returned with its current server state. |
| `POST /projects/:id/push` | Owner/Editor | `{baseRev, pushId?, changes: [{op: upsert, path, content} \| {op: delete, path} \| {op: rename, from, path}]}` → `{rev, headRev, applied, changes, excluded, duplicate}`. Errors below. |
| `GET /projects/:id/revisions` | member | newest first: `{rev, authorId, kind, createdAt, changes: [{op, path, from?}]}` (who changed what, and when) |
| `GET /projects/:id/files[/:fileId]` | member | file list (with `headRev`), or one file including its content |

Push errors:
- **409 `OUTDATED`**: `baseRev` is not the head. Pull, merge, then push again.
- **409 `INVALID_CHANGE`**: delete or rename of a file that does not exist.
- **409 `PATH_EXISTS`**: rename onto an existing path.
- **409 `MAIN_FILE`**: deleting the main file.
- **400**: invalid path or type, a rename that changes text↔binary, an empty push, or a bad `baseRev` or `pushId`.
- **413**: the 500-file / 100 MB project limit would be exceeded.
- **403**: a Viewer or non-member.

Any error rejects the whole push.

`PUT /projects/:id/files` keeps its Sprint 1 acknowledgement-only behaviour.
If it is sent file content it returns `400 USE_PUSH`, so content cannot bypass
the revision check.

**Versions (FR-08.2, FR-08.5)**

| Method & path | Who | Notes |
|---|---|---|
| `POST /projects/:id/versions` | Owner/Editor | `{message?}` (≤ 500 chars) → 201, or 200 `{created: false}` if unchanged. Snapshots the server head; the client pushes first, then saves the version (Ctrl+S). |
| `GET /projects/:id/versions` | member | newest first |
| `GET /projects/:id/versions/:vId[?path=]` | member | read-only metadata, file list, and optionally one file's content (for WS-5's historical diff) |
| `POST /projects/:id/versions/:vId/restore` | Owner/Editor | `{path?}` → `{preRestoreVersion, restoredVersion, rev, changedFiles}` |

**Invitations and roles (FR-09.1, 09.2, 09.5, 09.6)**

| Method & path | Who | Notes |
|---|---|---|
| `POST /projects/:id/invite` | Owner | `{username, role: EDITOR \| VIEWER}` → 201. Errors: 404 unknown user, 409 already a member, 400 invalid role or self-invite. |
| `GET /projects/:id/invitations` | Owner | all invitations |
| `GET /invitations` | any user | the caller's pending invitations, including `projectName` |
| `PATCH /projects/:id/invitations/:invId` | invitee: `{status: ACCEPTED \| DECLINED}`; Owner: `{status: REVOKED}` or `{role}` | 409 if no longer pending |
| `GET /projects/:id/members` | member | `[{username, role}]` |
| `PUT /projects/:id/members/:userId` | Owner | `{role}`; 403 if the target is the Owner |
| `DELETE /projects/:id/members/:userId` | Owner | `{removed, disconnectedSockets}` |

**Sharing links (SRS FR-09.1, FR-09.2; SCRUM-55/56)**

The link is `https://<server>/join/<token>`, where the token is 32 random bytes
(256 bits, base64url). The server stores only its SHA-256 hash, so a link is
shown once, when created. Opening a link needs a signed-in account; it adds the
project with the link's role and never changes an existing membership.
Revoking stops new joins; people who already joined stay members.

| Method & path | Who | Notes |
|---|---|---|
| `POST /projects/:id/links` | Owner | `{role: EDITOR \| VIEWER}` → 201 `{link, token}`. The token is returned only here. |
| `GET /projects/:id/links` | Owner | active links `[{id, role, createdBy, createdAt, useCount}]`, never tokens |
| `DELETE /projects/:id/links/:linkId` | Owner | revoke; repeating it is not an error |
| `POST /links/accept` | any signed-in user | `{token}` → `{projectId, projectName, role, joined}`. 401 without a session (the client shows login); 404 `LINK_INVALID` for unknown, malformed or revoked tokens alike. |
| `GET /join/:token` | anyone | static page that opens `latexllm://join?server=<origin>&token=<token>` in the desktop app. It neither checks nor echoes the token. |

The desktop registers the `latexllm://` protocol at startup (skipped when
`LTX_HEADLESS=1` or `LTX_NO_PROTOCOL=1`) and runs as a single instance per data
folder, so a click while the app is open reaches the open window. A link is
held until the user signs in, and is refused if it names a different server
from the one the app uses, or while Local Only is on (FR-06.3). The projects
screen also has a **Join with share link** box for pasting a link.

## 4. Event socket `/events/<projectId>` (notification only)

The socket shares the HTTPS port. The token goes in `Authorization: Bearer`
or `?token=` and is checked before the upgrade completes. Rejections are HTTP
401 (bad or expired session), 403 (not a member) or 404 (unknown project or
path). The server never sends file content, and any client data frame closes
the socket with code 1003.

| Event | Meaning for the client |
|---|---|
| `HELLO {role, headRev}` | on connect |
| `REVISION {rev, kind, by, ts, paths}` | someone pushed or restored. Show "remote changes available"; the user chooses Pull (FR-10.2). |
| `ROLE_UPDATED {role}` | the role changed; re-apply UI permissions |
| `FORCE_DISCONNECT {reason}` | `ACCESS_REVOKED`, `ROLE_DOWNGRADED`, `PROJECT_DELETED` or `SESSION_INVALIDATED`; a close follows |

| Close code | Reason | Client behaviour |
|---|---|---|
| 4001 | `ROLE_DOWNGRADED` | reconnect at once; `HELLO` carries the new role |
| 4401 | `SESSION_INVALIDATED` | return to the login screen |
| 4403 | `ACCESS_REVOKED` | return to the dashboard; reconnecting gets HTTP 403 |
| 4410 | `PROJECT_DELETED` | return to the dashboard |

## 5. How the guarantees are implemented

1. **One write path.** Push, import and restore all call
   `applyChanges()` in `sync/SyncService.ts`. It applies the changes in order
   inside the caller's transaction, enforces path, type and size rules, then
   bumps the head with a conditional update (`WHERE headRev = expected`). It
   also writes the revision and change log. Even two server processes cannot
   both commit on the same head.
2. **Deterministic concurrency.** A per-project FIFO lock serializes pushes,
   version snapshots and restores. Together with `baseRev`, the first push to
   reach the server wins and the others get 409. Clients order events by
   `rev`, never by their own clocks.
3. **Atomicity.** Any invalid change, limit violation or injected failure (the
   `syncHooks.beforeCommit` test seam) rolls back every file, the revision and
   the head. A body cut off by a lost connection never reaches the handler.
   If the connection drops after the commit, re-sending the same `pushId`
   returns the original result and does not apply it twice.
4. **Merging is the client's job (UC-28).** Pull returns the current state of
   every changed path plus the renames. The client three-way-merges them
   against its base copy and lists conflicts side by side.
5. **Large bodies.** Push and import accept up to 140 MB of JSON (a 100 MB
   project is about 137 MB in base64). That body is parsed only *after*
   authentication; every other route keeps the 25 MB limit.

## 6. Running the tests

```powershell
npm run db:migrate                         # apply the migration to the dev DB
npm test -w @latexllm/server               # Sprint 1 + Sprint 2 (isolated DBs under .cache/)
npm test -w @latexllm/server -- -t "TC-S2-18"
$env:SHOW_TIMINGS='1'; npm test -w @latexllm/server   # print measured latencies
```

`apps/server/tests/sprint2.collaboration.test.ts` runs a real HTTP server on
an ephemeral port, with supertest, raw `ws` sockets, and a raw `http` request
for the lost-connection case.

## 7. Results (28 Nov 2026, Windows 10, Node 24.18.0)

| Check | Result |
|---|---|
| Server suite: Sprint 1 (13) + Sprint 2 (22) | **35 / 35 pass** |
| `npm run build` (all workspaces) | pass |
| `npm test` (all workspaces) | pass: compile-service 120, cloud-summary 44, ai-panel 12, desktop 2, server 35 |
| `npm run test:integration` | pass (3) |
| `npm run test:desktop` (hidden Electron end-to-end) | pass (1) |
| FR-06.3 relay abort latency, 10 runs | max **1.8 ms** (requirement ≤ 1000 ms) |
| FR-09.6 revoke → socket closed, including the HTTP round trip | **68.0 ms** |
| FR-09.6 demote → socket closed, including the HTTP round trip | **42.7 ms** |
| TC-S2-18: 3 rounds × 6 concurrent pushes from one base | exactly 1 commit per round; 5 × 409; losers left no trace; identical event order for all observers |

Timings were measured on a developer machine while VS Code's Jest extension was
running tests in the background. They are not reference-machine numbers.

## 8. Handoff to other workstreams

- **WS-2 (client):**
  - Download, Pull and Push through `NetworkGateway`, keeping `baseRev` and the base copy locally for three-way merge and the conflict dialog (UC-28).
  - Send a fresh `pushId` per push, and re-send the same one after a lost connection.
  - Handle `/events` notifications and close codes: Viewer read-only mode, "remote changes available", and return to the dashboard.
  - On Ctrl+S: push, then `POST /versions`.
  - Exclude `.aux`, `.log` and generated PDFs locally too (FR-10.7).
- **WS-6 (gateway and docs):**
  - Local Only must abort in-flight push and pull requests and close `/events` (FR-06.2). A push aborted mid-upload changes nothing (TC-S2-20).
  - Record the FR-09.5 decision above in the tracked SRS/SDD change log.
- **WS-5:** the historical diff can read any version's files with `GET /projects/:id/versions/:vId?path=`.
- **Known limits:**
  - The 8-hour inactivity limit is checked at handshake and on HTTP use. An idle socket is not timed out by itself, but logout closes it.
  - All versions and revisions are kept, with no pruning; this meets SRS FR-08.5 "at least 100".

## 9. Dependencies

`ws` 8.22.1 (runtime) and `@types/ws` 8.18.2 (dev) were added to `apps/server`.
The Yjs packages from the earlier draft (`yjs`, `y-protocols`, `lib0`,
`y-websocket`) were removed again. npm 12 crashes on this workspace (`Cannot
read properties of null (reading 'location')`), so dependency changes were made
with npm 10.9.2.
