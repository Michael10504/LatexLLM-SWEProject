# Running a shared server for cross-device sharing (free)

Sharing, Pull/Push and share links only work between people whose apps talk to
the **same server**. By default every app talks to its own server on
`127.0.0.1`, which no other device can reach. This guide makes one teammate's
server reachable for the whole team at no cost.

**How it works.** One teammate (the _host_) runs the server as usual. A free
tunnel service gives it a public `https://` address and forwards traffic to the
server on the host's machine. The tunnel also provides the trusted HTTPS
certificate the desktop app requires, so the server needs no code or
certificate changes and keeps listening only on `127.0.0.1`. Everyone else
points their app at the public address.

```
teammate's app ──https──► tunnel service ──► host's machine: server on 127.0.0.1:3443
```

**Limit of the free setup:** sharing works only while the host's computer is
on and both the server and the tunnel are running. For an always-on server, see
[Option C](#option-c-always-on-free-vm).

---

## Choose a tunnel

|                                | A. ngrok (recommended)                                                | B. Cloudflare Quick Tunnel                                              |
| ------------------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Account                        | Free account                                                          | None                                                                    |
| Address                        | **Fixed** (your assigned `*.ngrok-free.app` domain)                   | **Changes every time** the tunnel starts                                |
| Effect of the address changing | —                                                                     | Everyone must update `LTX_SERVER_URL`, and old share links stop working |
| Quirk                          | Browsers see a one-time ngrok warning page before the share-link page | Meant for testing; no uptime guarantee                                  |

Use **A** for anything longer than a quick test.

---

## Part 1: Host setup (one teammate)

### 1. Prepare the server

The host needs the project set up as usual (`python scripts/setup.py`) and the
latest database migrations:

```powershell
git pull
npm run db:migrate
```

### 2. Start only the server

```powershell
python scripts/run.py --server-only
```

Leave this window open. It serves on `http://127.0.0.1:3443`. Do **not** change
`HOST` in `apps/server/.env`: the tunnel connects locally, so nothing else needs
to reach the port.

### 3A. Start an ngrok tunnel (fixed address)

1. Create a free account at <https://ngrok.com> and install the agent, either
   with `winget install ngrok -s msstore`, with `choco install ngrok -y` (in an
   Administrator window), or by downloading the zip from
   <https://ngrok.com/downloads/windows> and putting `ngrok.exe` on your PATH.
   Don't use the `ngrok.ngrok` winget package: it is out of date. Check with
   `ngrok version`.
2. Copy your authtoken from the dashboard and run once:
   ```powershell
   ngrok config add-authtoken <your-authtoken>
   ```
3. In the dashboard, open **Domains** and note your assigned domain, e.g.
   `something-something.ngrok-free.app` (some accounts get `.ngrok-free.dev`).
4. In a second window, start the tunnel:
   ```powershell
   ngrok http 127.0.0.1:3443 --url https://something-something.ngrok-free.app
   ```
   Use `127.0.0.1:3443`, not the dashboard's `8080` example and not plain
   `3443`: the server listens only on `127.0.0.1`, and Windows may resolve
   `localhost` to IPv6 first. The status screen must show
   `Forwarding https://… -> http://127.0.0.1:3443`.
   (Older ngrok versions use `--domain something-something.ngrok-free.app`.)

Your team's server address is `https://something-something.ngrok-free.app`.

### 3B. Or: start a Cloudflare Quick Tunnel (no account)

1. Install `cloudflared` (`winget install Cloudflare.cloudflared`).
2. In a second window:
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:3443
   ```
3. Copy the `https://<random-words>.trycloudflare.com` address it prints. It is
   different every time you run this command.

### 4. Check it works

Open `https://<your address>/health` in a browser on **another device** (a phone
on mobile data is a good test). You should see `{"status":"ok",...}`. With ngrok,
click through its warning page the first time.

Opening the address without `/health` shows **Cannot GET /**. That is normal:
the server is an API for the app and has no home page, and the message itself
proves the tunnel reached the server. ngrok's own error page saying *nothing
answered at http://localhost:8080* means the tunnel points at the wrong port
(see step 3A).

### 5. Send the address to the team

Share the address privately, in the team chat rather than on GitHub. Anyone with
it can reach the registration page.

---

## Part 2: Every teammate (including the host's own app)

### 1. What happens to projects you already uploaded

Projects you uploaded to (or downloaded from) your own local server stay in your
list after you switch, labelled **Synced with http://127.0.0.1:3443 (not the
current server)**. You can open and edit them on your device, but they don't
sync and can't be uploaded to the shared server. Switch back to sync them
again. To move one to the shared server, create a new project there and copy
its files in. Projects you never uploaded can be uploaded to the shared server
as usual.

**The host is a special case.** The tunnel leads to the host's own server, so
the host's projects are already on the shared server. The app still labels them
*not the current server*, because it recognises a server by its address, and the
address changed. To link one to the new address:

1. If the copy has edits that were never pushed, push them through the old
   address first: in a new window run
   `$env:LTX_SERVER_URL = "http://127.0.0.1:3443"; npm run start:desktop`,
   open the project, click **Push**, and close the app.
2. Start the app with the shared address (step 3). On the **Projects** screen
   the project is listed under the remote projects; click **Download**. The new
   copy, named `<project> (2)`, syncs through the shared address.
3. Remove the old copy with **Remove download**.

### 2. Point the app at the shared server

```powershell
setx LTX_SERVER_URL "https://something-something.ngrok-free.app"
```

Then **close and reopen** your terminal, because `setx` only affects new windows.
Setting it permanently matters: when a share link starts the app, the app does
not inherit variables set in a terminal.

Check it with `echo $env:LTX_SERVER_URL` in the new window.

### 3. Start the app and register

**Teammates:**

```powershell
python scripts/run.py
```

`run.py` still starts a local server too. That's harmless: the app uses
`LTX_SERVER_URL`. Accounts live on each server, so **register a new account** on
the shared server, even if you had one locally.

**The host** must start only the app, because the `--server-only` window already
holds port 3443 and `run.py` would start a second server that fails and takes
the app down with it:

```powershell
npm run start:desktop
```

The host keeps their existing account: the shared server *is* their server.
`start:desktop` does not rebuild, so run `npm run build` first after pulling
code changes.

### 4. Share and join

- **Owner:** create or open a project, choose **Upload / Sync**, then **Share →
  Create share link**, and send the link.
- **Collaborator:** click the link, or paste it into **Join with share link**,
  then choose **Download**. From then on use **Pull** and **Push**.

### 5. Optional: paper summaries

Teammates' Gemini keys were saved on their own local servers (the host's key is
already on the shared server). Save it again under
**Paper summary → Account API settings**. It is stored encrypted on the host's
machine. The host holds the decryption key file, so only use this with a host
you trust.

### Switching back to your own local server

```powershell
setx LTX_SERVER_URL ""
```

Then reopen your terminal. Projects from the shared server then show as synced with another server, as in step 1.

---

## Host responsibilities

- **Keep it running.** Teammates can only Pull, Push, Download or join while
  both the server window and the tunnel window are open.
- **Back up.** `apps/server/prisma/dev.db` is now the team's central copy of every
  shared project. Back it up together with
  `apps/server/prisma/dev.db.credentials.key`, regularly and before any risky
  change. Never commit either file. Both are git-ignored. From the repo folder
  (safe while the server runs, because `VACUUM INTO` writes a consistent copy):
  ```powershell
  $stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
  $dest  = "$HOME\LaTeXLLM-backups\$stamp"
  New-Item -ItemType Directory -Force $dest | Out-Null
  $db = (Resolve-Path apps\server\prisma\dev.db).Path -replace '\\','/'
  "VACUUM INTO '$($dest -replace '\\','/')/dev.db';" | npx prisma db execute --stdin --url "file:$db"
  Copy-Item apps\server\prisma\dev.db.credentials.key $dest
  ```
  To restore, stop the server and copy both files back into
  `apps\server\prisma\`.
- **Security.** The server is reachable by anyone who knows the address.
  Password rules and login lockout still apply. Stop the tunnel when the team
  isn't using it, and don't post the address publicly.

---

## Option C: always-on free VM

To keep the server up when the host's computer is off, run the same setup on a
free cloud VM. **Oracle Cloud Always Free** is the usual choice:

1. Sign up at <https://www.oracle.com/cloud/free/>. A card is required for
   identity verification; Always Free resources are not charged.
2. Create an Ubuntu VM with an Always Free shape (`VM.Standard.E2.1.Micro`, or
   an Ampere A1 shape if capacity is available).
3. On the VM, install Node 22 and git, clone the repo, and install and build
   only the server (no Electron, Python, GPU, Docker or model needed):
   ```bash
   npm ci -w @latexllm/server
   cd apps/server && cp .env.example .env
   npx prisma generate && npx prisma migrate deploy && npm run build
   node dist/server.js
   ```
   On a 1 GB VM, add a 2 GB swap file first. Run `node dist/server.js` as a
   systemd service so it restarts on reboot. To keep existing data, copy a
   backup of `dev.db` and `dev.db.credentials.key` into `apps/server/prisma/`.
4. Run the ngrok tunnel from **Part 1, step 3A** on the VM (as a service, so it
   restarts on reboot). This avoids opening firewall ports or managing
   certificates.
5. Continue with Part 2 as above.

Caveats: Oracle's free limits have changed in 2026, and **idle free VMs can be
reclaimed**. Check the current terms on Oracle's
[Always Free resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm)
page, and keep backing up `dev.db`.
