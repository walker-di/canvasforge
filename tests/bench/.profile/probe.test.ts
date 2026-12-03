// Temporary perf probe (branch only): stills and the 10 s 1080p30 MP4 against the container, then its perf log lines.
import { execFileSync } from 'node:child_process';
import { it, expect } from 'vitest';
import { decodeDataUrl, packBundle } from '@canvasforge/core';
import { nodeFixtures } from '../../../packages/exporter-hyperframes/test/node-assets.js';
import { firstMs, onlyScenes, scaledDocument } from '../scenes.js';
import { still1080Bundle, video1080Bundle } from '../server/bundles.js';

const url = process.env.CF_RENDER_URL!;
const auth = { authorization: `Bearer ${process.env.CF_RENDER_TOKEN}` };
async function job(bundle: Uint8Array, output: unknown): Promise<number> {
	const form = new FormData();
	form.set('bundle', new Blob([new Uint8Array(bundle)]), 'job.cfz');
	form.set('options', JSON.stringify({ output }));
	const s = performance.now();
	const r = await fetch(`${url}/render`, { method: 'POST', headers: auth, body: form });
	const { id } = (await r.json()) as { id: string };
	for (;;) {
		const info = (await (await fetch(`${url}/render/${id}`, { headers: auth })).json()) as { status: string; error?: unknown };
		if (info.status === 'succeeded') break;
		if (info.status === 'failed' || info.status === 'cancelled') throw new Error(JSON.stringify(info));
		await new Promise((res) => setTimeout(res, 25));
	}
	await (await fetch(`${url}/render/${id}/output`, { headers: auth })).arrayBuffer();
	return performance.now() - s;
}
it('probe', async () => {
	const label = process.env.PROBE_LABEL ?? '';
	if (process.env.PROBE_SCENES === '1') {
		const fixture = nodeFixtures().find((candidate) => candidate.name === 'studio')!;
		const load = (id: string): Promise<Uint8Array> => {
			const asset = fixture.document.assets[id]!;
			const inline = asset.src.startsWith('data:') ? decodeDataUrl(asset.src) : undefined;
			return inline ? Promise.resolve(inline.bytes) : fixture.assets.loadBytes(asset);
		};
		for (const scene of fixture.document.scenes) {
			const doc = firstMs(scaledDocument({ ...onlyScenes(fixture.document, [scene.id]), fps: 30 }), 1000);
			const bundle = await packBundle(doc, (asset) => load(asset.id));
			const ms = await job(bundle, { kind: 'video', format: 'mp4', quality: 'standard' });
			console.log(`PROBE ${label} scene ${scene.id} 1s-1080p30 ms ${Math.round(ms)}`);
		}
		expect(1).toBe(1);
		return;
	}
	const still = (await still1080Bundle()).bundle;
	const times: number[] = [];
	for (let i = 0; i < 6; i++) times.push(Math.round(await job(still, { kind: 'image', format: 'png', sceneId: 'cover' })));
	console.log(`PROBE ${label} still http ms ${JSON.stringify(times)} warm median ${times.slice(1).sort((a, b) => a - b)[2]}`);
	if (process.env.PROBE_VIDEO !== '0') {
		const video = (await video1080Bundle()).bundle;
		const ms = await job(video, { kind: 'video', format: 'mp4', quality: 'standard' });
		console.log(`PROBE ${label} video ms ${Math.round(ms)} factor ${(ms / 10000).toFixed(2)}x`);
	}
	const logs = execFileSync('docker', ['logs', 'cf-render'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
	expect(logs).toBeDefined();
}, 3600_000);
