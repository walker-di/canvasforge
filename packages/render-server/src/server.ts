#!/usr/bin/env node
/**
 * The container entry (`node dist/server.js`): serves {@link createServer}
 * on `PORT` (default 8080) with the bearer token from `TOKEN` (required).
 * `WORK_DIR` sets the job folder (default `<tmpdir>/canvasforge-render`).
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
const server = createServer({ token, ...(process.env.WORK_DIR ? { workDir: process.env.WORK_DIR } : {}) });
const http = serve({ fetch: server.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' }, (info) => {
	console.log(`canvasforge render server listening on ${info.address}:${info.port}`);
});
let stopping = false;
const stop = (signal: string): void => {
	if (stopping) return;
	stopping = true;
	console.log(`canvasforge render server: ${signal}, shutting down`);
	void server.close().finally(() => http.close(() => process.exit(0)));
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
