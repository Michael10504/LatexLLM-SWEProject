# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

LaTeXLLM: an Electron LaTeX editor (CodeMirror + PDF.js) integrating six originally separate workstreams into one npm-workspace monorepo plus a Python service. Requirements/design specs live in `docs/requirements/` and `apps/server/documentation/` (preserved unmodified); `docs/INTEGRATION.md` records where the integrated app deliberately deviates from the SRS (e.g. cloud summary timeout was 300 s in Sprint 2 and is back to the SRS 60 s since Sprint 3; Sprint 3 cancelled inactivity/close versions (FR-08.1 b/c) and share-link expiry (FR-09.3), and limited NFR-09 to always-on hosting (approved)). Check it before "fixing" a spec mismatch. See `README.md` for full setup/usage and `docs/VERIFICATION.md` for what has actually been verified.

## Commands

Node >= 22.12 and Python 3.11+ required. Windows is the primary platform; use PowerShell-friendly invocations.

```powershell
python scripts/setup.py --download-model   # one-time: .venv, npm install, prisma generate+migrate, electron sqlite rebuild, build, ~2.5GB GGUF (add --docker to build sandbox image)
python scripts/run.py                      # build + launch server and desktop (explicitly disables stub flags)
python scripts/run.py --stub               # demo mode: stub AI, compiler and cloud (no GPU/Docker/provider needed)
python scripts/run.py --stub-compile       # real AI/cloud, stub compiler (no Docker)
python scripts/doctor.py [--stub]          # dependency/readiness check

npm run build                              # builds compile-service → cloud-summary → ai-panel → server → desktop, in that order
npm test                                   # unit tests of all workspaces (see below)
npm run test:integration                   # node --test tests/integration/*.test.cjs (real HTTP server, isolated DB)
npm run test:desktop                       # hidden-Electron end-to-end smoke test
npm run db:generate / db:migrate           # Prisma client / migrations (apps/server)
python -m unittest discover -s services/local-ai -p test_requirements.py
python -m unittest discover -s qa/ws5 -p test_evaluate.py
python services/local-ai/test.py           # runs the REAL model against JSON fixtures
docker build -t ltx-sandbox:1 packages/compile-service/docker   # real compiler image
```

Running a single test (each workspace uses a different runner):

- compile-service (Jest): `npm test -w @latexllm/compile-service -- tests/log/LogParser.test.ts`. Real-Docker tests in `tests/integration/` are skipped unless `RUN_DOCKER_TESTS=1` (or `npm run test:docker -w @latexllm/compile-service`).
- cloud-summary (Jest, files named `*.clienttest.ts`): `npm test -w @latexllm/cloud-summary -- tests/privacy.clienttest.ts`
- server (Jest, `tests/**/*.test.ts`): `npm test -w @latexllm/server -- -t "name"`
- ai-panel, desktop, integration (node:test, `.cjs`): `node --test <file>`, e.g. `node --test apps/desktop/tests/files.test.cjs`

Gotchas:
- Workspace packages are consumed via their compiled `dist/` (`main: dist/...`), so **rebuild a package (`npm run build -w @latexllm/<name>`) after editing it** before the desktop/server see the change.
- A raw `npm install` can build `better-sqlite3` for Node instead of Electron; fix with `npm run rebuild:native -w @latexllm/desktop` (or rerun setup). Python deps go in `services/local-ai/requirements.txt` (root `requirements.txt` includes it); never install JS packages via pip.
- Desktop build is `tsc` (main/preload/shared) plus `apps/desktop/scripts/build-renderers.mjs` (esbuild bundles renderer, `ws3/compilePanel.ts`, preload, copies html/css and the pdf.js worker). `src/renderer/ws3` is excluded from the main `tsconfig.json` and type-checked via `tsconfig.ws3.json`.
- Stub env flags: `LTX_STUB_AI`, `LTX_STUB_COMPILE`, `CLOUD_SUMMARY_STUB` (`npm run start:stub` sets all). Other overrides: `LTX_PYTHON`, `LTX_LOCAL_AI_DIR`, `LTX_SERVER_URL`. Server config is `apps/server/.env` (copied from `.env.example` by setup).

## Architecture

Only `apps/server` runs as a backend; everything else is in the Electron process or a child process.

- **`apps/desktop`** — Electron. `main/main.ts` creates the window and wires modules; `main/integration.ts` is the central IPC hub (auth session caching via `safeStorage` for ≤8h, AI requests, cloud summarization, account API-key settings); `main/ws3.ts` wires the compile service; `FileStore`/`ProjectRepository` (better-sqlite3) store local projects. `preload/preload.ts` exposes a narrow API to the sandboxed, context-isolated renderer; `shared/integration.ts` holds types shared across the boundary. **Authorization (project ownership, OWNER/EDITOR/VIEWER role) is re-validated in the main process on every IPC call, independent of UI state** — keep it that way.
- **`services/local-ai`** — Python local LLM (Qwen3-4B-Q4_K_M via llama-cpp-python). `worker.py` is a long-lived process speaking JSON-lines over stdin/stdout (no HTTP listener, no cloud fallback); `local_ai.py` has task prompts, validation, and the GPU/CPU offload planner (4096 ctx cap, 1.5 GB admission estimate, CPU fallback). `apps/desktop/src/main/ai/PythonAiClient.ts` spawns/streams it; cancel = kill the process, next request starts a fresh worker. Validation (empty / >1000 words / role) is duplicated in controller, Electron main and Python on purpose.
- **`packages/ai-panel`** — WS-5 controller (task state machine, diff review). AI output is shown read-only and enters the document only through hunks the user accepts in the review panel, applied as one undoable edit; nothing applies or saves it automatically ("zero silent edits"). All eight tasks are enabled in production; table, caption and fix-LaTeX proposals are compiled in the sandbox before Accept is enabled.
- **`packages/cloud-summary`** — Global Local Only state (`privacy/`), the single `NetworkGateway` (`network/`) through which all external requests must pass (enforced with `eslint.network-rule.json`; Local Only blocks even localhost relays and aborts in-flight requests within 1 s), per-attempt consent, PDF validation (20 MB / 100 pages), `SummarizationService`, and DOM views.
- **`packages/compile-service`** — Docker sandbox (`SandboxRunner`/`runDocker`: no network, no shell-escape, CPU/RAM/disk/time limits, project dir only), `DockerCompileService`, `LogParser` (clickable file:line entries), `StubCompileService`, IPC registration (`ipc/compileIpc.ts`), and UI helpers. Has its own docs and fixtures under `docs/` and `fixtures/`.
- **`apps/server`** — Express 5 + Prisma (SQLite) + Argon2: registration/login/lockout/session (`controllers/AuthController`, `repositories/`, `services/PasswordPolicy`), server-side `AccessControl`, `RepositoryController`, and `SummarizationController`, a stateless in-memory PDF relay to a provider (Gemini or custom HTTPS endpoint). Per-account provider keys are AES-256-GCM encrypted (`CredentialStore`; master key from `CREDENTIAL_MASTER_SECRET` or a `<db>.credentials.key` file — never commit). Binds 127.0.0.1:3443 by default, TLS via `certs/`. Sprint 2 added the central server copy with numbered revisions (`sync/SyncService.ts`: download `/snapshot`, pull `/changes?since=`, push with `baseRev`, which returns 409 OUTDATED when stale), versions/restore and invitations/roles (`services/`), and `sync/ProjectEvents.ts`, a **notification-only** WebSocket `/events/<projectId>` (REVISION, ROLE_UPDATED, FORCE_DISCONNECT; no content, no client frames). **No real-time co-editing** (SRS FR-09.5): don't add CRDT/live-edit channels. Every change to server file content must go through `applyChanges()` (one transaction = one revision). Design, API and close codes: `docs/sprint2/WS1-backend-collaboration.md`.

Data/trust flow to remember: renderer → preload → Electron main (role + ownership checks, Local Only gate) → {Python worker | cloud-summary gateway → server relay → provider | compile service → Docker}.

## Repo conventions

- `reference/` (original WS-5 shell, duplicate cloud server) and `docs/requirements/` are provenance copies — not build targets; don't edit them or wire them into builds.
- Version history, invitations, sharing links and repository sync exist on the server (`apps/server`) and are used by the desktop (`main/collaboration.ts`, `renderer/collaborationUI.ts`). Sharing links (FR-09.1/09.2) are `https://<server>/join/<token>`; the server stores only the token's hash, and the desktop handles `latexllm://` links as a single-instance app. Sharing across devices needs every desktop pointed at one reachable server (`LTX_SERVER_URL`).
- Tests/databases use isolated files under `.cache/`; never point tests at the normal dev database. `.venv/`, `.cache/`, `dist/`, `.env`, `*.credentials.key`, models, and certs are git-ignored.
