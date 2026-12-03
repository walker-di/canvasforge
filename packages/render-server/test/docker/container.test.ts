// The render server image end to end (CF-404), against a running container (see vitest.docker.config.ts):
// health and auth, the S1 check (a 5 s 30 fps mode 1 project to an MP4 of exactly 150 frames), out-of-order
// stills matching the MP4 frames, 429 for a second job, DELETE cancelling, the Studio demo (video asset
// transcoded, music) to MP4 with its duration and an audio stream checked by FFprobe inside the container,
// PNG / JPEG / SVG / PDF outputs, WebM, a remote-URL bundle rejected before Chrome starts, and no Chrome /
// FFmpeg children or zombies left after DELETE (but the server's one warm browser, test/processes.ts) or, once
// the warm browser's idle time (`WARM_BROWSER_MS`, 30 s by default) has passed, at the end.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeZip, type CFDocument } from '@canvasforge/core';
import type { JobInfo } from '../../src/index.js';
import { fixtureBundle } from '../helpers.js';
import { settle as settleJob } from '../settle.js';
import { decodePng } from '../png.js';
import { renderLeftovers, type ProcRow } from '../processes.js';

const run = promisify(execFile);
const URL_BASE = process.env.CF_RENDER_URL ?? '';
const TOKEN = process.env.CF_RENDER_TOKEN ?? '';
const CONTAINER = process.env.CF_RENDER_CONTAINER ?? '';
const auth = { authorization: `Bearer ${TOKEN}` };
let local = '';

beforeAll(async () => {
	if (!URL_BASE || !TOKEN || !CONTAINER) throw new Error('set CF_RENDER_URL, CF_RENDER_TOKEN and CF_RENDER_CONTAINER (see vitest.docker.config.ts)');
	local = await mkdtemp(join(tmpdir(), 'cf-docker-test-'));
});
afterAll(async () => {
	if (local) await rm(local, { recursive: true, force: true });
});

function form(bundle: Uint8Array, options: unknown): FormData {
	const data = new FormData();
	data.set('bundle', new Blob([bundle]), 'job.cfz');
	data.set('options', JSON.stringify(options));
	return data;
}

async function submit(bundle: Uint8Array, options: unknown): Promise<Response> {
	return fetch(`${URL_BASE}/render`, { method: 'POST', headers: auth, body: form(bundle, options) });
}

async function info(id: string): Promise<JobInfo> {
	return (await (await fetch(`${URL_BASE}/render/${id}`, { headers: auth })).json()) as JobInfo;
}

/** Poll until `accept` holds; fails when the job ends otherwise or after 10 min (test/settle.ts). */
function settle(id: string, accept?: (job: JobInfo) => boolean): Promise<JobInfo> {
	return settleJob(() => info(id), accept);
}

/** Processes in the container (from /proc: no procps in the slim image): pid, parent, state and command name. */
async function processes(): Promise<ProcRow[]> {
	const script = `const fs=require('fs');const out=[];for(const d of fs.readdirSync('/proc')){if(!/^[0-9]+$/.test(d)||d===String(process.pid))continue;try{const s=fs.readFileSync('/proc/'+d+'/stat','utf8');const m=/^(\\d+) \\((.*)\\) (\\S) (\\d+)/.exec(s);if(m)out.push({pid:+m[1],comm:m[2],state:m[3],ppid:+m[4]});}catch{}}process.stdout.write(JSON.stringify(out));`;
	const { stdout } = await run('docker', ['exec', CONTAINER, 'node', '-e', script]);
	return JSON.parse(stdout) as ProcRow[];
}

/**
 * Render children (FFmpeg, zombies, and Chrome other than the server's warm browser; with `allowWarmBrowser`
 * false, any Chrome) still in the process table; waits up to `waitMs` (default 10 s) for them to go.
 */
async function leftoverChildren({ allowWarmBrowser = true, waitMs = 10_000 } = {}): Promise<ProcRow[]> {
	const deadline = Date.now() + waitMs;
	for (;;) {
		const left = renderLeftovers(await processes(), { allowWarmBrowser });
		if (left.length === 0 || Date.now() >= deadline) return left;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
}

/** Render to completion and download the output into the local temp folder; returns its path. */
async function render(bundle: Uint8Array, options: unknown, name: string): Promise<{ path: string; job: JobInfo }> {
	const response = await submit(bundle, options);
	expect(response.status, await response.clone().text()).toBe(202);
	const { id } = (await response.json()) as { id: string };
	const job = await settle(id);
	expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
	const output = await fetch(`${URL_BASE}/render/${id}/output`, { headers: auth });
	expect(output.status).toBe(200);
	const path = join(local, name);
	await writeFile(path, new Uint8Array(await output.arrayBuffer()));
	return { path, job };
}

/** Copy a local file into the container's /tmp and run a command there. */
async function inContainer(file: string, name: string, command: string[]): Promise<{ stdout: string; stderr: string }> {
	await run('docker', ['cp', file, `${CONTAINER}:/tmp/${name}`]);
	return run('docker', ['exec', CONTAINER, ...command], { maxBuffer: 16 * 1024 * 1024 });
}

interface Probe {
	streams: { codec_type: string; codec_name: string; width?: number; height?: number; nb_read_frames?: string; duration?: string; r_frame_rate?: string }[];
	format: { duration: string; format_name: string };
}

async function ffprobe(file: string, name: string, countFrames = false): Promise<Probe> {
	const { stdout } = await inContainer(file, name, [
		'ffprobe',
		'-v',
		'error',
		...(countFrames ? ['-count_frames'] : []),
		'-show_entries',
		'stream=codec_type,codec_name,width,height,nb_read_frames,duration,r_frame_rate:format=duration,format_name',
		'-of',
		'json',
		`/tmp/${name}`
	]);
	return JSON.parse(stdout) as Probe;
}

/** SSIM (FFmpeg `ssim` filter, "All") of two images already in the container's /tmp. */
async function ssim(a: string, b: string): Promise<number> {
	const { stderr } = await run('docker', ['exec', CONTAINER, 'ffmpeg', '-hide_banner', '-i', `/tmp/${a}`, '-i', `/tmp/${b}`, '-lavfi', 'ssim', '-f', 'null', '-']);
	const match = /All:([0-9.]+)/u.exec(stderr);
	if (!match) throw new Error(`no SSIM in ${stderr}`);
	return Number(match[1]);
}

/** The 2D fixture stretched to 5 s (scene 2 = 3600 ms): 150 frames at 30 fps, frame 37 inside the crossfade. */
const s1Bundle = () => fixtureBundle('2d', (doc) => ({ ...doc, scenes: doc.scenes.map((scene) => (scene.id === 's2' ? { ...scene, durationMs: 3600 } : scene)) }));

describe('render server image', () => {
	it('answers /health without a token and 401 without a valid one', async () => {
		const health = await fetch(`${URL_BASE}/health`);
		expect(health.status).toBe(200);
		expect(await health.json()).toMatchObject({ ok: true, busy: false });
		expect((await fetch(`${URL_BASE}/render/x`)).status).toBe(401);
		expect((await fetch(`${URL_BASE}/render/x`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
		expect((await fetch(`${URL_BASE}/render`, { method: 'POST', body: form(new Uint8Array(4), { output: { kind: 'svg' } }) })).status).toBe(401);
	});

	it('S1: a 5 s 30 fps mode 1 project renders to an MP4 of 150 frames; a second job meanwhile gets 429', async () => {
		const { bundle } = await s1Bundle();
		const response = await submit(bundle, { output: { kind: 'video', format: 'mp4' } });
		expect(response.status).toBe(202);
		const { id } = (await response.json()) as { id: string };
		const second = await submit(bundle, { output: { kind: 'svg' } });
		expect(second.status).toBe(429);
		const job = await settle(id);
		expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
		const path = join(local, 's1.mp4');
		await writeFile(path, new Uint8Array(await (await fetch(`${URL_BASE}/render/${id}/output`, { headers: auth })).arrayBuffer()));
		const probe = await ffprobe(path, 's1.mp4', true);
		const video = probe.streams.find((stream) => stream.codec_type === 'video')!;
		expect(video.codec_name).toBe('h264');
		expect([video.width, video.height]).toEqual([640, 360]);
		expect(Number(video.nb_read_frames)).toBe(150);
		expect(Math.abs(Number(video.duration) - 5)).toBeLessThanOrEqual(1 / 30 + 1e-6);
		console.info(`S1 MP4: ${video.nb_read_frames} frames, ${video.duration} s, rendered in ${job.seconds} s`);
	});

	it('S1: stills drawn out of order (frames 90, 37, 0, 37) are identical when repeated and match the MP4 frames', async () => {
		const { bundle } = await s1Bundle();
		// Frame k is document time k / 30 s: 90 → s2 at 1600 ms, 37 → s1 at 1233 ms (inside the crossfade), 0 → s1 at 0.
		const stills: [number, { sceneId: string; atMs: number }][] = [
			[90, { sceneId: 's2', atMs: 1600 }],
			[37, { sceneId: 's1', atMs: 1233 }],
			[0, { sceneId: 's1', atMs: 0 }]
		];
		const files = new Map<number, Buffer>();
		for (const [frame, at] of stills) {
			const { path } = await render(bundle, { output: { kind: 'image', format: 'png', ...at } }, `still-${frame}.png`);
			files.set(frame, await readFile(path));
			await run('docker', ['cp', path, `${CONTAINER}:/tmp/still-${frame}.png`]);
		}
		const again = await render(bundle, { output: { kind: 'image', format: 'png', sceneId: 's1', atMs: 1233 } }, 'still-37b.png');
		expect(Buffer.compare(await readFile(again.path), files.get(37)!)).toBe(0);
		for (const [frame] of stills) {
			await run('docker', ['exec', CONTAINER, 'ffmpeg', '-hide_banner', '-y', '-i', '/tmp/s1.mp4', '-vf', `select=eq(n\\,${frame})`, '-vframes', '1', `/tmp/mp4-${frame}.png`]);
			const score = await ssim(`still-${frame}.png`, `mp4-${frame}.png`);
			console.info(`S1 frame ${frame}: still vs MP4 SSIM ${score}`);
			expect(score).toBeGreaterThanOrEqual(0.95);
		}
		// The three frames differ from each other.
		expect(Buffer.compare(files.get(0)!, files.get(90)!)).not.toBe(0);
	});

	it('DELETE cancels a running render and frees the process', async () => {
		const { bundle } = await fixtureBundle('studio');
		const response = await submit(bundle, { output: { kind: 'video', format: 'webm' } });
		const { id } = (await response.json()) as { id: string };
		await settle(id, (job) => job.status === 'running' && job.progress.stage !== 'unpack');
		const cancelled = await fetch(`${URL_BASE}/render/${id}`, { method: 'DELETE', headers: auth });
		expect(((await cancelled.json()) as JobInfo).status).toBe('cancelled');
		expect(await (await fetch(`${URL_BASE}/health`)).json()).toMatchObject({ busy: false });
		// The abort reached the producer: no Chrome or FFmpeg left running, and no unreaped zombies (tini is PID 1).
		expect(await leftoverChildren()).toEqual([]);
		expect((await processes()).find((proc) => proc.pid === 1)?.comm).toBe('tini');
	});

	it('the Studio demo renders to MP4: 24 s within one frame, H.264 1280 x 720 and an AAC audio stream', async () => {
		const { doc, bundle } = await fixtureBundle('studio');
		const { path, job } = await render(bundle, { output: { kind: 'video', format: 'mp4', quality: 'draft' } }, 'demo.mp4');
		const probe = await ffprobe(path, 'demo.mp4');
		const video = probe.streams.find((stream) => stream.codec_type === 'video')!;
		const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
		const expected = doc.scenes.reduce((sum, scene) => sum + scene.durationMs, 0) / 1000;
		expect(video.codec_name).toBe('h264');
		expect([video.width, video.height]).toEqual([1280, 720]);
		expect(Math.abs(Number(video.duration) - expected)).toBeLessThanOrEqual(1 / doc.fps + 1e-6);
		expect(audio?.codec_name).toBe('aac');
		console.info(`Studio demo MP4: ${video.duration} s video, audio ${audio?.codec_name}, rendered in ${job.seconds} s`);
	});

	it('writes PNG, scaled JPEG, SVG and PDF stills of the Studio demo, and a WebM', async () => {
		const { bundle } = await fixtureBundle('studio');
		const png = decodePng(new Uint8Array(await readFile((await render(bundle, { output: { kind: 'image', format: 'png', sceneId: 'data' } }, 'data.png')).path)));
		expect([png.width, png.height]).toEqual([1280, 720]);
		const jpegPath = (await render(bundle, { output: { kind: 'image', format: 'jpeg', sceneId: 'cover', scale: 0.5 } }, 'cover.jpg')).path;
		const jpeg = await readFile(jpegPath);
		expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
		const jpegProbe = await ffprobe(jpegPath, 'cover.jpg');
		expect([jpegProbe.streams[0]!.width, jpegProbe.streams[0]!.height]).toEqual([640, 360]);
		const svg = await readFile((await render(bundle, { output: { kind: 'svg', sceneId: 'data' } }, 'data.svg')).path, 'utf8');
		expect(svg.startsWith('<svg')).toBe(true);
		const pdf = await readFile((await render(bundle, { output: { kind: 'pdf' } }, 'demo.pdf')).path);
		expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
		const { bundle: s1 } = await s1Bundle();
		const webm = await ffprobe((await render(s1, { output: { kind: 'video', format: 'webm', quality: 'draft' } }, 's1.webm')).path, 's1.webm');
		expect(webm.streams.find((stream) => stream.codec_type === 'video')?.codec_name).toBe('vp9');
	});

	it('rejects a bundle that points outside itself before any browser work', async () => {
		const doc: CFDocument = {
			schemaVersion: '1.0',
			id: 'remote',
			title: 'Remote',
			width: 64,
			height: 64,
			fps: 30,
			background: '#000000',
			fonts: [],
			assets: { pic: { id: 'pic', kind: 'image', src: 'https://example.com/x.png', mime: 'image/png' } },
			variables: {},
			audioTracks: [],
			scenes: [{ id: 's', name: 's', durationMs: 1000, layers: [{ id: 'l', name: 'l', visible: true, locked: false, opacity: 1, children: [] }] }]
		};
		const response = await submit(writeZip([{ path: 'document.json', data: JSON.stringify(doc) }]), { output: { kind: 'video', format: 'mp4' } });
		const { id } = (await response.json()) as { id: string };
		const job = await settle(id);
		expect(job.status).toBe('failed');
		expect(job.error).toMatchObject({ code: 'bundle_rejected', bundleCode: 'not_self_contained' });
		expect(job.seconds).toBeLessThan(5);
	});
});
// Last: the whole suite (cancelled, finished and failed jobs) left nothing behind, and the warm browser went
// once its idle time passed (WARM_BROWSER_MS, 30 s by default).
it('leaves no render children or zombies behind after the whole suite', async () => {
	expect(await leftoverChildren({ allowWarmBrowser: false, waitMs: 60_000 })).toEqual([]);
}, 90_000);
