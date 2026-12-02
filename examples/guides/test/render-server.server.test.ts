// Runs the render-server client sample of docs/guides/self-hosting-render-server.md against an in-process server
// (`createServer`, the real HTTP API and renderBundle; SVG output needs no browser and no FFmpeg).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createServer, type RenderServer } from '@canvasforge/render-server';
import { createDocument } from '../src/document.ts';
import { renderRemotely } from '../src/server.ts';

let workDir = '';
let server: RenderServer;

beforeAll(async () => {
	workDir = await mkdtemp(join(tmpdir(), 'cf-guides-'));
	server = createServer({ token: 'guide-token', workDir, log: () => {} });
});

afterAll(async () => {
	await server.close();
	await rm(workDir, { recursive: true, force: true });
});

test('renderRemotely uploads, polls, downloads and deletes a job', async () => {
	// Text needs the document's own font files on a server (no system fonts); the shapes need nothing.
	const doc = createDocument();
	doc.scenes[0]!.layers[0]!.children = doc.scenes[0]!.layers[0]!.children.filter((node) => node.type !== 'text');
	const svg = await renderRemotely('http://render.local', 'guide-token', doc, () => Promise.reject(new Error('no assets')), { kind: 'svg' }, server.fetch);
	expect(svg.type).toContain('image/svg+xml');
	const text = await svg.text();
	expect(text).toContain('#4f6bed');
	await expect(renderRemotely('http://render.local', 'wrong', doc, () => Promise.reject(new Error('no assets')), { kind: 'svg' }, server.fetch)).rejects.toThrow(/401/u);
});
