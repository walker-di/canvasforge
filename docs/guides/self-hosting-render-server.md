---
title: Self-hosting the render server
---

# Self-hosting the render server

`@canvasforge/render-server` turns a `.cfz` bundle into an MP4 or WebM video, a PNG or JPEG still, an SVG or a PDF on your own machine. Video and stills are drawn by the same PixiJS runtime as the editor (the document is exported as a HyperFrames project and rendered in headless Chrome, then encoded by FFmpeg), so the server's frames match the browser's. SVG and PDF need no browser.

This guide is the operator's view. The [render-server README](https://github.com/walker-di/canvasforge/tree/main/packages/render-server#readme) is the reference for every option, limit and error code, and [SECURITY.md](https://github.com/walker-di/canvasforge/blob/main/SECURITY.md) for the threat model.

## Run it with Docker

The image is built from the repository root, because the build needs the workspace packages. It is `linux/amd64` only.

```sh
docker build --platform linux/amd64 -f packages/render-server/Dockerfile -t canvasforge-render .
docker run --rm -p 8080:8080 -e TOKEN="$(openssl rand -hex 32)" canvasforge-render
curl -s localhost:8080/health   # {"ok":true,"busy":false}
```

The image is `node:22-bookworm-slim` with Debian's FFmpeg, the libraries Chrome's headless shell needs, the headless shell itself, and the Inter font as the only system font (documents carry their own fonts). It runs as a non-root user under `tini`, which reaps Chrome's helper processes and forwards `SIGTERM`.

| Variable | Default | |
|---|---|---|
| `TOKEN` | required | The bearer token every route but `/health` needs. Use a long random value and keep it out of the image. |
| `PORT` | `8080` | |
| `HOST` | `0.0.0.0` | |
| `WORK_DIR` | `<tmpdir>/canvasforge-render` | Where each render gets its own `.cf-render-*` folder, always deleted afterwards. |
| `WARM_BROWSER_MS` | `30000` | How long the server keeps its headless browser after a still, so stills in quick succession skip the browser start. `0` starts a browser per still. A warm browser is one Chrome process tree owned by the server; it is closed when the time passes or the server stops. |
| `RENDER_WORKERS` | the producer's sizing | Chrome capture workers per video render. |
| `LOG_RENDER_PERF` | off | `1` logs one `canvasforge render <id> perf {...}` line per job on stderr: milliseconds per step and the producer's stage times. |

## The HTTP API

| Route | |
|---|---|
| `POST /render` | `multipart/form-data` with `bundle` (the `.cfz` file) and `options` (JSON `{ output, variables? }`). 202 `{ id }`; 400 for a bad request, 413 for a bundle over the limit, 429 while another job is queued, running or uploading, 503 while shutting down. |
| `GET /render/:id` | The job: `status` (`queued`, `running`, `succeeded`, `failed`, `cancelled`), `progress`, and once finished `mime`, `bytes`, `warnings` or a typed `error`. |
| `GET /render/:id/output` | The file, streamed. 409 until the job succeeded, 404 if the job or output file is gone. |
| `DELETE /render/:id` | Cancels a running job, or deletes a finished job and its output. |
| `GET /health` | `{ ok: true, busy }`, no token. |

`output` is one of `{ kind: 'video', format: 'mp4' | 'webm', fps?, quality? }`, `{ kind: 'image', format: 'png' | 'jpeg', sceneId?, atMs?, scale? }`, `{ kind: 'svg', sceneId?, atMs? }` or `{ kind: 'pdf', sceneIds? }`. A process runs one job at a time and keeps only the latest job's output, so scale out with more containers rather than more requests per container.

A client uploads, polls, downloads and deletes:

<!-- snippet: examples/guides/src/server.ts#client -->
```ts
/** A client of the render server's HTTP API: upload, poll, download, delete. */
export async function renderRemotely(
	baseUrl: string,
	token: string,
	doc: CFDocument,
	loadAsset: (asset: AssetRef) => Promise<Uint8Array>,
	output: RenderOutput,
	fetchImpl: (request: Request) => Response | Promise<Response> = (request) => fetch(request)
): Promise<Blob> {
	const auth = { authorization: `Bearer ${token}` };
	const call = async (path: string, init: RequestInit = {}) => {
		const response = await fetchImpl(new Request(`${baseUrl}${path}`, { ...init, headers: auth }));
		if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
		return response;
	};
	const bundle = await packBundle(doc, loadAsset);
	const form = new FormData();
	form.set('bundle', new Blob([new Uint8Array(bundle)], { type: 'application/zip' }), 'document.cfz');
	form.set('options', JSON.stringify({ output }));
	const { id } = (await (await call('/render', { method: 'POST', body: form })).json()) as { id: string };
	for (;;) {
		const job = (await (await call(`/render/${id}`)).json()) as { status: string; error?: { code: string; message: string } };
		if (job.status === 'succeeded') break;
		if (job.status === 'failed' || job.status === 'cancelled') throw new Error(`render ${job.status}: ${job.error?.code ?? ''} ${job.error?.message ?? ''}`);
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	const file = await (await call(`/render/${id}/output`)).blob();
	await call(`/render/${id}`, { method: 'DELETE' }); // frees the output on the server
	return file;
}
```

```sh
curl -s -H "Authorization: Bearer $TOKEN" \
  -F bundle=@board.cfz -F 'options={"output":{"kind":"video","format":"mp4"}}' \
  localhost:8080/render
```

Build the bundle with core `packBundle` (see [Exporting](./exporting.md#bundles)). Every asset must be inside it: the server never fetches a URL.

## Limits

The defaults suit a CPU-only container: video up to 1920 x 1080 at 30 fps and 3 minutes, stills up to 3840 x 2160, bundles up to 150 MiB, a 15 minute wall clock per render, plus limits on nodes, keyframes, scenes, text, assets, fonts and source media. A request cannot change them; the operator can, with `createServer({ limits })`. The [Limits table](https://github.com/walker-di/canvasforge/tree/main/packages/render-server#limits) lists every one.

## Your own process

`dist/server.js` is a small wrapper around `createServer`: it reads `TOKEN`, `PORT`, `HOST`, `WORK_DIR`, `WARM_BROWSER_MS` (default 30000: one browser kept warm between stills), `LOG_RENDER_PERF=1` (a per-render timing log) and `RENDER_WORKERS`. The library's own defaults are `warmBrowserMs: 0` (off) and `logPerf: false`, so a process of your own passes them as the sample does. Write your own to change limits, logging or the port:

<!-- snippet: examples/guides/src/server.ts#own-server -->
```ts
/**
 * Your own process around the server: what `dist/server.js` in the Docker image does (a warm browser
 * for stills, kept 30 s; the perf log with `LOG_RENDER_PERF=1`), plus your own limits.
 */
export function startServer(): () => Promise<void> {
	const token = process.env.TOKEN;
	if (!token) throw new Error('set TOKEN');
	const server = createServer({
		token,
		workDir: '/tmp/canvasforge-render',
		limits: { maxDurationMs: 60_000 },
		warmBrowserMs: 30_000, // the library default is 0 (no warm browser)
		logPerf: process.env.LOG_RENDER_PERF === '1'
	});
	const http = serve({ fetch: server.fetch, port: Number(process.env.PORT ?? 8080) });
	return async () => {
		await server.close(); // aborts a running job and deletes the outputs it holds
		http.close();
	};
}
```

Or skip HTTP and render in process (Node 22 with FFmpeg and the HyperFrames headless shell installed; SVG and PDF need neither):

<!-- snippet: examples/guides/src/server.ts#render-in-process -->
```ts
/** Renders a `.cfz` bundle in this process (Node 22, FFmpeg and the HyperFrames headless shell for video). */
export async function renderToFile(cfz: Uint8Array, signal?: AbortSignal): Promise<string> {
	const result = await renderBundle({
		bundle: cfz,
		output: { kind: 'video', format: 'mp4', quality: 'standard' },
		workDir: '/tmp/canvasforge-render', // a fresh .cf-render-* folder per render, always deleted
		...(signal ? { signal } : {}),
		onProgress: ({ stage, fraction }) => console.log(stage, fraction)
	});
	console.log(result.mime, result.bytes, result.warnings);
	return result.path;
}
```

## Security notes

- **No internet for the container.** Chrome inside it has no full outbound network block of its own (HyperFrames 0.9.107 only has `PRODUCER_RESTRICT_PAGE_NETWORK=true` for private/loopback ranges); the server's checks keep every reference inside the bundle, and the container should still run without outbound network access.
- **Keep it private.** Put the server behind your own backend or a gateway with TLS. The bearer token is compared in constant time, but there is no rate limit and no user model.
- **Errors are safe to show.** Clients get a typed `code` and a fixed message; stack traces, paths and FFmpeg output go only to the server log.
- **One temp folder per render**, deleted on success, failure, abort and timeout.

[SECURITY.md](https://github.com/walker-di/canvasforge/blob/main/SECURITY.md) lists what the server guarantees and its known gaps.

## On Cloudflare: `apps/render-worker`

The repository has a reference implementation for Cloudflare Containers (`apps/render-worker`; the project does not host it, you deploy it to your own account). A Worker takes signed job requests, a Durable Object per job starts a container from the same Dockerfile (`enableInternet: false`, a random token per job), streams the bundle from R2 into it and the output back into R2. Requests are signed with HMAC-SHA256 instead of a bearer token:

<!-- snippet: examples/guides/src/server.ts#worker-client -->
```ts
/** A host application's call to the Cloudflare render Worker (apps/render-worker): HMAC-signed, no bearer token. */
export async function createWorkerJob(env: { RENDER_URL: string; RENDER_SHARED_SECRET: string }, jobId: string, inputKey: string): Promise<Response> {
	const body = JSON.stringify({ jobId, inputKey, output: { kind: 'video', format: 'mp4', fps: 30 } });
	const signature = await signRenderRequest({ secret: env.RENDER_SHARED_SECRET, method: 'POST', path: '/jobs', body });
	return fetch(`${env.RENDER_URL}/jobs`, {
		method: 'POST',
		body,
		headers: { 'content-type': 'application/json', [RENDER_SIGNATURE_HEADER]: signature }
	});
}
```

What the owner of a deployment has to set up (none of it is done by the repository):

1. A Cloudflare account on the Workers Paid plan with Containers, and Docker on the deploying machine.
2. An R2 bucket for bundles and outputs (`wrangler r2 bucket create`), named in `wrangler.jsonc`.
3. The shared secret: `openssl rand -hex 32 | bunx wrangler secret put RENDER_SHARED_SECRET`, and the same value in the host application.
4. The first deploy with `bunx wrangler deploy` (not `versions upload`), which builds and pushes the image.
5. The host gets `RENDER_URL` and the secret; optional variables tune polling, timeouts, output lifetime and the instance type.

The [render-worker README](https://github.com/walker-di/canvasforge/tree/main/apps/render-worker#readme) has the API, the state machine, the signature format, every variable and the costs.
