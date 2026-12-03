#!/usr/bin/env node
/**
 * The container entry (`node dist/server.js`): serves {@link createServer}
 * on `PORT` (default 8080) with the bearer token from `TOKEN` (required).
 * `WORK_DIR` sets the job folder (default `<tmpdir>/canvasforge-render`).
 * `WARM_BROWSER_MS` keeps a headless browser warm that long after each still
 * (default 30000; 0 turns it off). `LOG_RENDER_PERF=1` logs where each job's
 * time went (one `perf` line per job on stderr). `RENDER_WORKERS` sets the
 * Chrome capture workers per video render (default: the producer's sizing).
 * SIGTERM / SIGINT abort a running job, delete outputs and exit.
 */
import { serve } from '@hono/node-server';
import { createServer } from './app.js';

const token = process.env.TOKEN ?? '';
if (token === '') {
	console.error('canvasforge render server: set TOKEN (the bearer token clients must send)');
	process.exit(1);
}
const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
	console.error(`canvasforge render server: PORT must be a TCP port, got ${JSON.stringify(process.env.PORT)}`);
	process.exit(1);
}
const warmBrowserMs = Number(process.env.WARM_BROWSER_MS ?? 30_000);
if (!Number.isInteger(warmBrowserMs) || warmBrowserMs < 0) {
	console.error(`canvasforge render server: WARM_BROWSER_MS must be a whole number of milliseconds >= 0, got ${JSON.stringify(process.env.WARM_BROWSER_MS)}`);
	process.exit(1);
}
const workers = process.env.RENDER_WORKERS ? Number(process.env.RENDER_WORKERS) : undefined;
if (workers !== undefined && (!Number.isInteger(workers) || workers < 1)) {
	console.error(`canvasforge render server: RENDER_WORKERS must be a whole number >= 1, got ${JSON.stringify(process.env.RENDER_WORKERS)}`);
	process.exit(1);
}
const server = createServer({
	token,
	...(process.env.WORK_DIR ? { workDir: process.env.WORK_DIR } : {}),
	warmBrowserMs,
	logPerf: process.env.LOG_RENDER_PERF === '1',
	...(workers !== undefined ? { workers } : {})
});
const http = serve({ fetch: server.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' }, (info) => {
	console.log(`canvasforge render server listening on ${info.address}:${info.port}`);
});
let stopping = false;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const stop = (signal: string): void => {
	if (stopping) return;
	stopping = true;
	console.log(`canvasforge render server: ${signal}, shutting down`);
	const closed = new Promise<void>((resolve) => http.close(() => resolve()));
	(http as { closeIdleConnections?: () => void }).closeIdleConnections?.();
	const forceExit = setTimeout(() => {
		(http as { closeAllConnections?: () => void }).closeAllConnections?.();
		process.exit(0);
	}, SHUTDOWN_TIMEOUT_MS);
	forceExit.unref?.();
	void server
		.close()
		.then(() => closed)
		.finally(() => {
			clearTimeout(forceExit);
			process.exit(0);
		});
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
