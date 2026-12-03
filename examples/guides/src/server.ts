// Samples of docs/guides/self-hosting-render-server.md. Node 22 code, type-checked by `bun run check:docs`; the HTTP
// client and the request signer run in examples/guides/test against an in-process server.
import { RENDER_SIGNATURE_HEADER, packBundle, signRenderRequest, type AssetRef, type CFDocument } from '@canvasforge/core';
import { createServer, renderBundle, type RenderOutput } from '@canvasforge/render-server';
import { serve } from '@hono/node-server';

// #region render-in-process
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
// #endregion render-in-process

// #region own-server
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
// #endregion own-server

// #region client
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
// #endregion client

// #region worker-client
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
// #endregion worker-client
