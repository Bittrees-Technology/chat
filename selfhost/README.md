# Self-host the gate

An org can run its own **gate service** — the XMTP gatekeeper that admits wallets to
token-gated rooms — instead of using the Vercel deployment's `/api/room-join`. This is
the supported production topology: the gatekeeper requires a durable database and one
coordinated process, provided by an always-on container or VM.

The gate runs the `server/room-join.js` handler the web app expects — it verifies a
wallet signature, evaluates the room's gate with `@app/core`'s `evalGate`, and (as a room
super-admin) adds the wallet's inbox to the XMTP-MLS group.

## Patched minimal OS runtime

The gate image reconstructs its existing Ubuntu 24.04 library slices during the
image build because the prebuilt chiseled runtime still contains vulnerable glibc.
`build-gate-rootfs.mjs` verifies pinned Canonical Chisel binaries, wrapper and slice
definitions, then uses signed public Ubuntu archives. It refuses libc6 older than
2.39-0ubuntu8.13. The final image starts from scratch and receives only the runtime
slices, pinned Node executable and application; build helpers, shells and package
managers stay outside it. Existing non-root/read-only/volume policies remain.
The container regression checks the actual libc metadata, and the required image
scan still rejects high/critical findings. Building an image does not install it or
change any running gate, mail service or forwarding schedule.

## What's here

- `gate-server.mjs` — Node HTTP server that wraps `server/room-join.js`; serves `POST /api/room-join` (+ `/health`) with CORS.
- `gate.Dockerfile` — container image for the gate (Debian/glibc base, so the XMTP native bindings load).
- `docker-compose.yml` — the `gate` service.
- `gate.package.json` — the gate's runtime deps (kept lean, separate from the monorepo).
- `gate.env.example` — environment template.
- `gen-gatekeeper-key.mjs` — generate the gatekeeper bot's keypair.
- `install.sh` — interactive installer: prompts → writes `gate.env` → `docker compose up`.

## Quick start

```bash
pnpm install --frozen-lockfile       # Node 24+ and pnpm 10
cd selfhost
./install.sh                       # prompts, writes gate.env, runs docker compose up -d --build
```

…or manually:

```bash
cd selfhost
node gen-gatekeeper-key.mjs        # note the private key + address
umask 077
cp -n gate.env.example gate.env    # preserve existing keys; fill every required value
# Copy your reviewed registry to rooms.json; the empty example is not release-ready.
chmod 644 rooms.json              # registry is public policy; container UID 65532 must read it
docker compose --env-file gate.env up -d --build
curl localhost:8788/health         # HTTP 200 + {"ok":true,"status":"ok",...}
```

Then:

1. Add the **gatekeeper address** as a **super-admin** of each gated room it manages.
2. Point the org's `OrgConfig.gateUrl` at `https://<your-domain>/api/room-join` (an explicit external gate URL is required).

## Environment (`gate.env`)

| Var | Required | Notes |
|---|---|---|
| `XMTP_GATEKEEPER_ADDRESS` | ✅ | Recorded public gatekeeper address. Resume uses the accepted installation and database key, without its wallet signing key. |
| `MAINNET_RPC_URL` | ✅ | Unrestricted mainnet RPC for on-chain reads (token/Safe/ENS). Not a browser-allowlisted key. |
| `GATE_ALLOW_ORIGIN` | ✅ | Exact HTTPS origin of your Chirpy web app. |
| `GATE_DB_ENCRYPTION_KEY` | ✅ | Separate persistent 32-byte hex key; preserve it with every database restore. |
| `GATE_PUBLIC_URL` | ✅ | Canonical HTTPS URL ending in `/api/room-join`. |
| `CHIRPY_GATE_ROOMS_FILE` | ✅ | `/config/rooms.json` for Compose; host registry is mounted read-only. |
| `GATE_PORT` | ↺ | Compose host port (default `8788`); the container always listens on `8788`. Direct Node deployments use this as the process listen port. |
| `GATE_BIND_HOST` | ↺ | Host interface for Compose publication or a direct Node listener, default `127.0.0.1`. Container/Fly listeners explicitly use `0.0.0.0` internally. Keep local for a host reverse proxy or tunnel; other interfaces require explicit routing/firewall review. |
| `GATE_DOMAIN` | ↺ | Informational; used by your reverse proxy/TLS. |
| `GATE_DATA_DIR` | ✅ | Persistent XMTP MLS store path (default `/data`, backed by a volume). Keeps the gatekeeper's XMTP installation stable across restarts; don't point it at ephemeral storage. |

> Encrypted cross-device **sync** (`api/usersync.js`) is a separate concern that needs a KV
> store; it isn't part of this gate bundle.

`GET /health` returns HTTP `503` for missing required configuration. Configuration health does not prove RPC connectivity, valid room permissions, or successful live admission. Complete the controlled release checks before routing users.

The installer refuses existing `gate.env`, `gate-registration.env` or `rooms.json`, validates the registry with the admission rules, creates secret files with mode 600, and generates distinct wallet/database keys once. Key input is hidden and keys are never passed as command-line arguments. New `gate.env` contains public identity/database configuration only; the wallet signing key stays in separate `gate-registration.env`, excluded from Git, Docker context and normal service startup. Back up both files immediately. Initial registration is a separate reviewed one-time action; preserve uncertain attempts. If setup stops after creating one file, inspect and preserve that partial configuration; rerunning will not overwrite it. TLS and reverse-proxy setup remain operator responsibilities.

## Why self-host

- **Run the gatekeeper at all** — `@xmtp/node-sdk` needs a runtime with native bindings (a
  container/VM), which Vercel serverless doesn't provide.
- **No Vercel dependency** — run on your own box behind your own nginx/TLS.
- **Censorship-resistance** — optionally front it with a reverse-proxy relay.

The web deployment's `/api/room-join` is a fail-closed placeholder. It returns a clear 503 until each organization points to its external gate URL; it never starts a gatekeeper or imports native bindings. Shared server helpers and tests live outside the API route directory.

## Restricted runtime

The final image uses a minimal Node 24 / Debian 13 runtime with no shell or package manager. It runs as UID/GID 65532 (`nonroot`), with pinned base/dependency versions and an npm lockfile. The separate build stage audits the application dependencies before copying them into the runtime image. Docker Compose makes the application filesystem read-only, drops all Linux capabilities, prevents privilege escalation and limits process count. Only `/data` (persistent) and `/tmp` (ephemeral) are writable.

New Docker named volumes inherit the image's `/data` ownership. Before upgrading an existing volume, stop the gate, preserve a backup, and give UID/GID 65532 ownership of its database directory. Other providers, including Fly mounts, must prepare writable ownership for UID 65532. Do not work around ownership failures by running the service as root.

`node scripts/test-gate-container.mjs IMAGE` verifies the built image in isolated containers and removes its test volume afterward. CI requires this check, including a separate dependency audit during the image build; the monorepo audit alone does not cover its separate dependency graph.

The final image is also scanned in CI for high/critical vulnerabilities with a pinned scanner. Lower-severity base-library findings are recorded in `docs/security/container-baseline-2026-09-09.json`; a clean application npm audit is not a whole-image security assessment.

### Governance role rooms

A reviewed registry may use a rule such as
`{"kind":"role","role":"Associate","authority":"bittrees-governance"}`.
Only `Associate`, `Junior Partner`, and `Partner` are supported. Use `combine: "any"`
with the three rules for Bittrees Members. Governance evaluates its own hierarchy;
Chat does not copy assignments or accept role claims from the browser. Rules with
missing or different authority are rejected, even alongside a passing token rule.

The server queries the fixed HTTPS Governance gate with redirects disabled, an
8-second deadline, bounded JSON responses and no persistent role cache. Responses
must explicitly mark the role source ready and match their 200/403 status. A failed
or malformed read denies admission and remains unknown for removal; existing
repeated-denial, identity-binding and administrator protections still apply.
Health includes this dependency whenever the registry contains a role rule.

This code does not create a group or grant gatekeeper authority. Provision the actual
room, namespace, isolated identity and recovery before configuring the registry.
Existing Push rooms continue using their original protocol and authority.


### Gate diagnostic log rotation

The shipped gate Compose profile uses Docker’s `json-file` driver with `max-size: "10m"` and `max-file: "3"`. These limits rotate the container’s diagnostic stdout/stderr; they do not change the persistent MLS store, membership state, delivery journals or backup retention. Existing containers receive the settings only when recreated through the reviewed release procedure. Do not remove a data volume to apply a logging change, and preserve operator customizations when reviewing an existing deployment. See [Docker’s logging options](https://docs.docker.com/engine/logging/drivers/json-file/) for the driver’s rotation behavior.
