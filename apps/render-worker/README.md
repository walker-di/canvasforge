# `apps/render-worker` — `canvasforge-render`

A reference Cloudflare deployment of [`@canvasforge/render-server`](../../packages/render-server/README.md) (plan section 2.12, decisions D12–D14, CF-406). The CanvasForge project does not host it: deploy it to your own Cloudflare account with the steps below (Containers are billed per second while a job runs). A Worker takes signed render jobs from a host application, and one `RenderJob` Durable Object per job runs the render-server image in a Cloudflare Container, polls it, and streams the output into R2.

It is a private workspace app (not published to npm). The host application only needs an HTTPS URL, a shared secret and, for large bundles, write access to the same R2 bucket. It needs no service binding and no Durable Object class of its own (D12, D13).

```
host app ──HTTPS + X-CF-Signature──▶ Worker (router) ──RPC──▶ RenderJob DO (SQLite: the job row)
                                        │                         │  alarms every 3 s
                                        │ GET /jobs/:id/output    ├─▶ ctx.container.start({ instance: 'standard-4', enableInternet: false, env: { TOKEN } })
                                        ▼                         ├─▶ container :8080  GET /health, POST /render (bundle streamed from R2),
                                       R2 ◀───────── output ──────┘                    GET /render/:id, GET /render/:id/output (streamed into R2)
```

## HTTP API

Every `/jobs` request must carry `X-CF-Signature` (see [Signature](#signature)). Errors use the render-server's shape, `{ "error": { "code", "message" } }`.

| Route | Body | Result |
|---|---|---|
| `POST /jobs` | JSON `{ jobId, inputKey, output, variables?, outputKey? }` | 202 `JobInfo` for a new job; 200 `JobInfo` when the same request was seen before; 409 `conflict` when the `jobId` holds a different request |
| `POST /jobs` | multipart `options` (JSON `{ jobId, output, variables?, outputKey? }`) + `bundle` (file, at most 8 MiB) | same as above; the Worker stores the bundle in R2 and deletes it when the job ends |
| `GET /jobs/:jobId` | — | 200 `JobInfo`, 404 `not_found` |
| `GET /jobs/:jobId/output` | — | the output streamed from R2, `Range: bytes=…` supported (206, 416); 409 `not_ready` until `done`; 410 `expired` |
| `DELETE /jobs/:jobId` | — | 200 `JobInfo`: an active job becomes `cancelled` and its container is destroyed; a finished job is returned unchanged |
| `GET /health` | — | `{ ok: true }`, unsigned |

- `jobId`: 1–128 characters of `A-Z a-z 0-9 _ -`, starting with a letter or digit. The host chooses it (for example its own render record id), so a retried `POST` after a timeout never starts a second render.
- `output` and `variables` are the render-server's options and are checked with the same rules and messages (a Node test compares both implementations): `{ kind: 'video', format: 'mp4' | 'webm', fps?, quality? }`, `{ kind: 'image', format: 'png' | 'jpeg', sceneId?, atMs?, scale? }`, `{ kind: 'svg', sceneId?, atMs? }`, `{ kind: 'pdf', sceneIds? }`. Limits are the render-server's defaults and cannot be set by a request. Deeper checks (the bundle itself, scene ids, durations) happen in the container and end the job as `failed` with the render-server's error.
- `inputKey` / `outputKey`: R2 keys of `/`-separated segments of `A-Z a-z 0-9 . _ -` (no segment starts with `.` or `-`, at most 512 characters). The Worker owns two prefixes: `inputs/` (bundles from the multipart form) and `outputs/`. Each job owns `outputs/<jobId>.<ext>` (the default `outputKey`; `mp4`, `webm`, `png`, `jpg`, `svg`, `pdf`) and every key under `outputs/<jobId>/`, and a custom `outputKey` must be one of those (400 otherwise). `jobId`s are unique and cannot contain `.` or `/`, so no two jobs ever write, serve or delete the same output object, and an output never overwrites an input. An `inputKey` must not be under `inputs/` or `outputs/`. The Worker never writes or deletes an `inputKey` the host wrote.
- Bodies: the JSON form is at most 64 KiB. The multipart form is at most 8 MiB of bundle plus 128 KiB for `options` and framing. The Worker must read the whole body before it can check the signature, and anyone can make it do so with a fresh, well-formed but forged header (see [Signature](#signature)), so the limit is a small share of the 128 MB isolate: the body is read into one buffer of its `Content-Length` (joined from chunks without one) and the form is split in place, so the bundle that goes to R2 is a view of that buffer, not another copy. Larger bundles, up to the render-server's 150 MiB, go through R2: the host puts the `.cfz` at `inputKey` first.

`JobInfo`:

```jsonc
{
  "jobId": "demo-1",
  "status": "rendering",            // see the state machine
  "progress": { "stage": "render", "fraction": 0.42 },  // render-server stages plus queued, start, upload, done
  "outputKey": "outputs/demo-1.mp4",
  "mime": "video/mp4", "bytes": 1234567, "warnings": [],  // once rendered
  "seconds": 73.4,                  // POST to the end, once finished
  "error": { "code": "limit_exceeded", "message": "…", "limit": "maxDurationMs" },  // when failed
  "createdAt": 1800000000000, "updatedAt": 1800000073400,  // Unix ms
  "expiresAt": 1800086473400        // when the output (or, once expired, the record) is removed
}
```

Error codes of failed jobs: every render-server `RenderErrorCode` (`invalid_options`, `bundle_rejected` with `bundleCode` and `issues`, `invalid_variables`, `limit_exceeded` with `limit`, `unknown_scene`, `missing_fonts` with `families`, `transcode_failed`, `render_failed`, `timeout`, `aborted`) plus the Worker's own: `input_missing` (nothing at `inputKey`), `container_unavailable` (no container binding, no `/health` answer within `START_TIMEOUT_S`, or the replacement container was busy too, see below), `container_exit` (the container stopped twice), `upload_failed` (writing to R2 failed three times) and `timeout` (`JOB_TIMEOUT_S`). Only known fields of a render-server error are kept.

HTTP status codes: 400 `invalid_options`, 401 `unauthorized`, 404 `not_found`, 405 `method_not_allowed` (with `Allow`), 409 `conflict` / `not_ready`, 410 `expired`, 413 `limit_exceeded`, 415 `unsupported_media_type`, 416 `range_not_satisfiable`, 500 `internal` / `not_configured` (no secret set: nothing is accepted).

## State machine

```
           POST /jobs
               │
               ▼
           queued ──alarm: container.start──▶ starting ──/health ok, POST /render 202──▶ rendering
                                                ▲  │                                       │
                        container exit, 1 retry │  │ no /health within START_TIMEOUT_S     │ /render/:id succeeded
                        (starting, rendering,   │  ▼                                       ▼
                         uploading)             └─ failed ◀── render error, timeout ── uploading ──R2 put──▶ done

  queued | starting | rendering | uploading ──DELETE /jobs/:id──▶ cancelled
  done | failed | cancelled ──OUTPUT_TTL_S──▶ expired ──TOMBSTONE_TTL_S──▶ record deleted (the jobId is free again)
```

- The job is one row in the Durable Object's SQLite storage. Only `POST /jobs` creates the table; status, output and cancel requests only read, so a request for an unknown or purged `jobId` leaves the object's storage empty and nothing persists. Each change is a synchronous read-check-write of that row, so a `DELETE` that arrives while an alarm waits for the container wins: the alarm's later write expects the old status and is dropped (an output written meanwhile is deleted).
- One alarm drives everything: every `POLL_INTERVAL_MS` while the job is active (never later than the job's deadline), then at `expiresAt`, then at the purge time. Step failures that look transient (a request to the container that fails in flight) are logged and retried by the next alarm, bounded by `JOB_TIMEOUT_S`; alarm handlers never throw, so the platform's own alarm retries do not pile up.
- Each job gets a random 256-bit bearer token, stored in its row and passed to the container as `TOKEN`. It never leaves the Durable Object.
- A container exit (a request fails and `container.running` is false, or the render-server no longer knows the job) restarts the container once and renders from the start; the second exit fails the job (`container_exit`).
- A lost answer to `POST /render` (the render-server took the job but the connection dropped before the 202 was read) leaves the job `starting`, and the next `POST` gets 429 `busy` from the same process. The render it holds cannot be collected (its id never arrived), so a 429 replaces the container, counted as one of the two starts; a second 429 fails the job (`container_unavailable`) instead of retrying until `JOB_TIMEOUT_S`. On any answer but 202 the bundle stream from R2 is cancelled at once, since the render-server may answer before it reads the body.
- The bundle is streamed from R2 to `POST /render` as a multipart body of known length (`FixedLengthStream`), so the render-server's body limit applies before it buffers anything. The output is streamed from `GET /render/:id/output` into R2: one `put` up to 90 MiB with a known length, otherwise a multipart upload in 16 MiB parts (one part in memory). A failed or cancelled upload is aborted.
- `setInactivityTimeout(5 min)` is set at each start and re-armed whenever the Durable Object starts again while a job runs.
- Expiry deletes the output and any bundle the Worker stored, and keeps a small `expired` record for `TOMBSTONE_TTL_S`, so a late retry of the same `POST` still gets the same job instead of a new render.

## Signature

```
X-CF-Signature: t=<unix seconds>,v1=<hex>
v1 = HMAC-SHA256(RENDER_SHARED_SECRET, "<t>.<METHOD>.<path>.<sha256 hex of the body>")
```

- `METHOD` upper case; `path` is the URL path plus query string as sent (`/jobs`, `/jobs/demo-1/output`); a request without a body hashes the empty string (`e3b0c442…b855`).
- The Worker rejects (401) a missing or malformed header and a `t` more than 300 s from its clock before it reads the body, then reads the body within the route's limit and compares the HMAC in constant time (`crypto.subtle.verify`). Those first checks need no secret, and the HMAC covers the body's hash, so a caller with a fresh, forged header still makes the Worker read and hash up to the route's limit before the 401: 64 KiB for JSON, about 8 MiB for multipart. That limit is the cost an unauthenticated request can impose; put the Worker behind a rate limit or WAF rule if that matters. `RENDER_SHARED_SECRET_PREVIOUS` is accepted too while a secret is rotated, and a signer may send several `v1=` entries.
- Replays: inside the 300 s window a captured request can be sent again unchanged. The API makes that harmless: `POST /jobs` is idempotent on `jobId` (the same request returns the same job, never a second render), `GET` only reads, and `DELETE` cancels once. A signature cannot be moved to another method, path, query or body. TLS keeps requests from being captured in the first place.

Example (secret `example-secret-do-not-use`, `t = 1800000000`):

```
POST /jobs
body: {"jobId":"demo-1","inputKey":"uploads/demo-1.cfz","output":{"kind":"video","format":"mp4"}}
sha256(body) = 355c159c1c465d5ab2d467d23c3868f476afcc73fbdb066ed300a533593d25a6
signed text  = 1800000000.POST./jobs.355c159c1c465d5ab2d467d23c3868f476afcc73fbdb066ed300a533593d25a6
X-CF-Signature: t=1800000000,v1=d9a2ec23060caca594b4ed863a683be1ac4fc896f32dc588699c6eb7b1527368

GET /jobs/demo-1   (no body)
signed text  = 1800000000.GET./jobs/demo-1.e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
X-CF-Signature: t=1800000000,v1=e4c11453e9f2648261fb6719e85917bc36e630f90832cf189cebfbec02c09488
```

(`packages/core/test/signature.test.ts` checks these values.)

## Host integration

`@canvasforge/core` exports the signer (Web Crypto only; it runs in a Worker, Node 20+, Bun and Deno), so a host needs no copy of this app:

```ts
import { RENDER_SIGNATURE_HEADER, packBundle, signRenderRequest } from '@canvasforge/core';

async function renderCall(env: HostEnv, method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Response> {
	const signature = await signRenderRequest({ secret: env.RENDER_SHARED_SECRET, method, path, body: body ?? null });
	return fetch(`${env.RENDER_URL}${path}`, { method, body, headers: { ...headers, [RENDER_SIGNATURE_HEADER]: signature } });
}

// 1. Pack the document and put it where the render Worker can read it (the host binds the same bucket).
const bundle = await packBundle(doc, fetchAsset);
await env.RENDERS.put(`uploads/${jobId}.cfz`, bundle);
// 2. Create the job (safe to retry with the same jobId).
const body = JSON.stringify({ jobId, inputKey: `uploads/${jobId}.cfz`, output: { kind: 'video', format: 'mp4', fps: 30 } });
await renderCall(env, 'POST', '/jobs', body, { 'content-type': 'application/json' });
// 3. Poll (every few seconds) until done, failed, cancelled or expired.
const job = await (await renderCall(env, 'GET', `/jobs/${jobId}`)).json();
// 4. Read the output: from the bucket directly (job.outputKey), or through the Worker (Range supported).
const video = await renderCall(env, 'GET', `/jobs/${jobId}/output`);
// Cancel: await renderCall(env, 'DELETE', `/jobs/${jobId}`);
```

- Without access to the bucket, send small bundles inline: `multipart/form-data` with an `options` field (`{ jobId, output, variables? }`) and a `bundle` file. Sign the exact bytes you send (build the body once, then sign and send that `Uint8Array`).
- Sign right before sending (the window is 300 s) and keep the host's clock in sync.
- The host's own deploys never depend on this Worker: it is only an HTTPS URL and two variables (`RENDER_URL`, `RENDER_SHARED_SECRET`), plus an R2 binding when bundles go through the bucket.

## Configuration

`wrangler.jsonc`:

- `containers[0]`: `name` `canvasforge-render`, `class_name` `RenderJob`, `scheduling_policy` `durable_object`, `images.base` built from [`packages/render-server/Dockerfile`](../../packages/render-server/Dockerfile) with the repository root as build context (`ctx.container.images.base`). With this policy Wrangler does not accept `instance_type` or `max_instances` in the container entry: the instance type is passed to every `ctx.container.start` (`CONTAINER_INSTANCE`, default `standard-4`), and each job has its own container.
- `durable_objects` binding `RENDER_JOB` and migration `v1` with `new_sqlite_classes: ["RenderJob"]`.
- `r2_buckets` binding `RENDERS` (bucket `canvasforge-renders`; rename it to the bucket the owner creates).
- `alias` `@canvasforge/core` → its sources, so neither the dry run nor the tests need `bun run build` first.

| Variable | Default | Meaning |
|---|---|---|
| `RENDER_SHARED_SECRET` (secret) | — | HMAC secret shared with the host. Without it every request gets 500 `not_configured`. |
| `RENDER_SHARED_SECRET_PREVIOUS` (secret, optional) | — | Also accepted while rotating. |
| `POLL_INTERVAL_MS` | 3000 | Alarm period while a job runs. |
| `JOB_TIMEOUT_S` | 900 | Wall-clock limit from `POST` to the output (the render-server's 15 min). |
| `START_TIMEOUT_S` | 300 | Time the container may take to answer `/health` after a start. |
| `OUTPUT_TTL_S` | 86400 | How long a finished job and its output are kept. |
| `TOMBSTONE_TTL_S` | 2592000 | How long the `expired` record keeps the `jobId` taken. |
| `CONTAINER_INSTANCE` | `standard-4` | Instance type of `ctx.container.start`; empty uses the platform default. |

## Development and tests

```sh
bun run --cwd apps/render-worker check       # tsc (also part of `bun run check`)
bun run --cwd apps/render-worker dry-run     # wrangler deploy --dry-run --containers-rollout=none (no account, no Docker)
bunx vitest run --project render-worker      # Worker + RenderJob tests in the Workers runtime (Miniflare)
bunx vitest run --project render-server apps/render-worker/test/node   # options parity with the render-server (Node)
```

- The tests use [`@cloudflare/vitest-plugin`](https://www.npmjs.com/package/@cloudflare/vitest-plugin) 1.10, the renamed successor of `@cloudflare/vitest-pool-workers` (whose last release, 0.23, is deprecated); it supports Vitest 4. The project config is `vitest.config.ts`, listed in the root config's `projects`, so `bun run test:all` and CI run it. Miniflare provides the Durable Object, its SQLite storage, alarms and R2 locally.
- `test/wrangler.test.jsonc` is `wrangler.jsonc` without the containers section (Miniflare would need Docker to run it). The `RenderJob` gets its container through `setRenderJobHooks` (`src/container.ts`): `test/helpers.ts` installs a fake that speaks the render-server's HTTP API (health, bearer token, multipart `POST /render`, scripted job states, a streamed output, exits) and a fake clock far in the future, so alarms run only when a test runs them (`runDurableObjectAlarm`).
- Covered: signature accept and reject (missing, malformed, skew both ways, replay inside and after the window, tampered body, method, path, query and secret, rotation, no secret), body limits (a forged header reads at most the multipart limit; 8 MiB inline is taken intact and written to R2 as a view of the body), both `POST` forms, the in-place multipart reader, idempotency and conflicts, validation including output and input key ownership, the whole state machine with progress, container start options, health retries, the bundle and options the container receives, R2 output with and without `Content-Length` (single put and multipart), `Range` (206, 416, ignored forms), typed render errors, refused and unusable container answers, exit and restart, a lost 202 (busy container replaced, then `container_unavailable`), start timeout, no container binding, missing input, job timeout, upload retries and `upload_failed`, eviction of the Durable Object mid-job, cancel (running, queued, during the upload, idempotent), expiry, 410 and purge, no storage left by requests for unknown or purged ids, the streaming helpers on their own (11 MiB in 5 MiB parts, short streams, cancel, aborting the render form), and the `ctx.container` adapter against a recording stand-in (`enableInternet: false`, `images.base`, the instance type, port 8080).
- CI: the `check` job type-checks the Worker, runs the dry run and runs these tests with the rest of `test:all`. The image is built and tested by the `render-server-docker` job.

## Deployment (owner only)

Nothing below has been run: it needs the Cloudflare account, Docker, money and production secrets. A Workers Paid plan with Containers is required.

1. `cd apps/render-worker && bunx wrangler login` (or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the shell; never commit them).
2. Create the bucket: `bunx wrangler r2 bucket create canvasforge-renders` (or another name, then change `bucket_name`). Optionally add a lifecycle rule on `uploads/` (for bundles hosts upload themselves) and `inputs/` (for multipart inline bundles).
3. Set the secret: `openssl rand -hex 32 | bunx wrangler secret put RENDER_SHARED_SECRET`, and put the same value into the host application's secrets.
4. With Docker running (linux/amd64 builds; the image is about the size of the CI one), deploy: `bunx wrangler deploy`. Wrangler builds `packages/render-server/Dockerfile` from the repository root, pushes it to the account's registry and creates the Container application and the Durable Object class. Use `wrangler deploy`, not `versions upload`, for the first deploy (plan 2.12).
5. Spike S4: create a 10 s 1080p30 job from the Studio demo bundle, wait for `done`, download the MP4 and check it (duration, frames, audio); record the wall time, the container's start time and the cost in `docs/spikes/s4-cloudflare-container.md`.
6. Give the host `RENDER_URL` (the Worker's URL or a custom domain) and the secret.

Rotating the secret: set the new one as `RENDER_SHARED_SECRET` and the old one as `RENDER_SHARED_SECRET_PREVIOUS`, update the host, then delete the previous one.

## Costs

Costs are per job and scale with render time. Check the current [Containers](https://developers.cloudflare.com/containers/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [R2](https://developers.cloudflare.com/r2/pricing/) pricing pages; the figures here are list prices as published in 2025, before the plan's included amounts:

- Container: `standard-4` is 4 vCPU, 12 GiB memory and 20 GB disk, billed per running second (vCPU, memory and disk separately). At about $0.00002 per vCPU-second, $0.0000025 per GiB-second and $0.00000007 per GB-second, that is roughly $0.0001 per second, about $0.40 per container-hour. The container runs from the start (image pull and `/health`) until the job ends, and is destroyed right after. S4 measures the real render factor and start time.
- Durable Object: one alarm and a few SQLite writes every 3 s while a job runs. This is a small cost next to the container's.
- R2: bundle and output storage until expiry (24 h by default), one class A operation per put or part, and class B for reads. Egress is free.
- Lower costs with a smaller `CONTAINER_INSTANCE` for still images and PDFs, a shorter `OUTPUT_TTL_S`, or by reading outputs straight from the bucket.
