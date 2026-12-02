/**
 * Test helpers of @canvasforge/render-server: bundles of the synthetic fixture documents, a fake
 * FFmpeg / FFprobe (small Node scripts, so spawning, abort and kill are exercised for real without
 * the host's FFmpeg) and a fake frame engine. Everything is generated; no real media.
 */
import { chmod, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeDataUrl, packBundle, type AssetRef, type CFDocument } from '@canvasforge/core';
import { interFont, nodeFixtures, tableLoader } from '../../exporter-hyperframes/test/node-assets.js';
import type { EngineFrameJob, EngineVideoJob, RenderEngine } from '../src/index.js';

/** A fresh temp folder. */
export function tempDir(prefix = 'cf-render-test-'): Promise<string> {
	return mkdtemp(join(tmpdir(), prefix));
}

/** Names in `dir` (sorted). */
export async function list(dir: string): Promise<string[]> {
	return (await readdir(dir)).sort();
}

/** The named fixture of the exporter-hyperframes tests (`2d`, `media`, `studio`) as a `.cfz`. */
export async function fixtureBundle(name: '2d' | 'media' | 'studio', edit?: (doc: CFDocument) => CFDocument): Promise<{ doc: CFDocument; bundle: Uint8Array }> {
	const fixture = nodeFixtures().find((candidate) => candidate.name === name)!;
	const doc = edit ? edit(fixture.document) : fixture.document;
	return { doc, bundle: await packBundle(doc, (asset) => inlineOr(asset, () => fixture.assets.loadBytes(asset))) };
}

/** The bytes of a `data:` asset, else `load()`. */
function inlineOr(asset: AssetRef, load: () => Promise<Uint8Array>): Promise<Uint8Array> {
	const inline = asset.src.startsWith('data:') ? decodeDataUrl(asset.src) : undefined;
	return inline ? Promise.resolve(inline.bytes) : load();
}

/** The `2d` fixture with its Inter Bold as WOFF (outlinable), so SVG and PDF can draw its text. */
export async function outlinable2dBundle(edit?: (doc: CFDocument) => CFDocument): Promise<{ doc: CFDocument; bundle: Uint8Array }> {
	const fixture = nodeFixtures().find((candidate) => candidate.name === '2d')!;
	const base: CFDocument = {
		...fixture.document,
		assets: { ...fixture.document.assets, 'inter-700': { id: 'inter-700', kind: 'font', src: 'asset:inter-700.woff', mime: 'font/woff' } }
	};
	const doc = edit ? edit(base) : base;
	const loader = tableLoader({ 'inter-700': interFont('inter-latin-700-normal.woff') });
	return { doc, bundle: await packBundle(doc, (asset) => loader.loadBytes(asset)) };
}

/** What the fake FFprobe reports for a file; `durationS: null` reports no duration (`N/A`), `width` / `height` `null` no frame size. */
export interface FakeProbe {
	video?: boolean;
	audio?: boolean;
	alpha?: boolean;
	codec?: string;
	pixFmt?: string;
	tags?: Record<string, string>;
	durationS?: number | null;
	width?: number | null;
	height?: number | null;
}

/** Behaviour of {@link fakeFfmpeg}. */
export interface FakeFfmpegOptions {
	/** Streams FFprobe reports for a video source (default VP9 480 x 270, Opus, 3 s). */
	probe?: FakeProbe;
	/** What FFprobe reports for a transcoded output (`*.webm`); default `probe`. */
	resultProbe?: FakeProbe;
	/** What FFprobe reports for an audio asset (files named `audio-*`); default an Opus stream of 3 s. */
	audioProbe?: FakeProbe;
	/** FFmpeg writes its pid to `<dir>/ffmpeg.pid` and then waits this long before working (abort tests). */
	sleepMs?: number;
	/** FFmpeg exits with this code (and a stderr line) instead of working. */
	failWith?: number;
}

/**
 * Write a fake `ffmpeg` and `ffprobe` into a new folder. FFmpeg appends its argument list as one
 * JSON line to `<dir>/ffmpeg.log` and writes `FAKE:<format>:<input bytes>` to its last argument;
 * FFprobe appends its argument list to `<dir>/ffprobe.log`. A failing FFmpeg names its input file
 * on stderr, as the real one does.
 */
export async function fakeFfmpeg(options: FakeFfmpegOptions = {}): Promise<{ dir: string; ffmpegPath: string; ffprobePath: string; log: string; probeLog: string; pidFile: string }> {
	const dir = await tempDir('cf-fake-ffmpeg-');
	const log = join(dir, 'ffmpeg.log');
	const probeLog = join(dir, 'ffprobe.log');
	const pidFile = join(dir, 'ffmpeg.pid');
	const reply = (input: FakeProbe): string => {
		const probe = { video: true, audio: true, alpha: false, durationS: 3, width: 480, height: 270, ...input };
		const streams = [
			...(probe.video
				? [
						{
							codec_type: 'video',
							codec_name: probe.codec ?? 'vp9',
							...(probe.width !== null ? { width: probe.width } : {}),
							...(probe.height !== null ? { height: probe.height } : {}),
							pix_fmt: probe.pixFmt ?? (probe.alpha ? 'yuva420p' : 'yuv420p'),
							...(probe.tags ? { tags: probe.tags } : {})
						}
					]
				: []),
			...(probe.audio ? [{ codec_type: 'audio', codec_name: 'opus' }] : [])
		];
		return JSON.stringify({ streams, format: { duration: probe.durationS === null ? 'N/A' : String(probe.durationS) } });
	};
	const replies = {
		source: reply(options.probe ?? {}),
		result: reply(options.resultProbe ?? options.probe ?? {}),
		audio: reply({ video: false, audio: true, durationS: 3, ...options.audioProbe })
	};
	const ffprobe = `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(probeLog)}, JSON.stringify(args) + '\\n');
const file = require('node:path').basename(args[args.length - 1]);
const replies = ${JSON.stringify(replies)};
process.stdout.write(file.startsWith('audio-') ? replies.audio : file.endsWith('.webm') ? replies.result : replies.source);
`;
	const ffmpeg = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const work = () => {
	${options.failWith !== undefined ? `process.stderr.write('fake ffmpeg: refusing ' + args[args.indexOf('-i') + 1] + '\\n'); process.exit(${options.failWith});` : ''}
	const input = args[args.indexOf('-i') + 1];
	const output = args[args.length - 1];
	const format = args[args.lastIndexOf('-f') + 1];
	fs.writeFileSync(output, 'FAKE:' + format + ':' + fs.readFileSync(input).length);
};
${options.sleepMs ? `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(work, ${options.sleepMs});` : 'work();'}
`;
	const ffmpegPath = join(dir, 'ffmpeg.cjs');
	const ffprobePath = join(dir, 'ffprobe.cjs');
	await writeFile(ffmpegPath, ffmpeg);
	await writeFile(ffprobePath, ffprobe);
	await chmod(ffmpegPath, 0o755);
	await chmod(ffprobePath, 0o755);
	return { dir, ffmpegPath, ffprobePath, log, probeLog, pidFile };
}

/** A recording fake engine: writes a small file per job and remembers the project it got. */
export interface FakeEngine extends RenderEngine {
	videos: (Omit<EngineVideoJob, 'signal' | 'onProgress'> & { files: Map<string, Uint8Array> })[];
	frames: (Omit<EngineFrameJob, 'signal'> & { files: Map<string, Uint8Array> })[];
}

async function snapshot(dir: string): Promise<Map<string, Uint8Array>> {
	const { readFile } = await import('node:fs/promises');
	const files = new Map<string, Uint8Array>();
	const walk = async (sub: string): Promise<void> => {
		for (const entry of await readdir(join(dir, sub), { withFileTypes: true })) {
			const path = sub ? `${sub}/${entry.name}` : entry.name;
			if (entry.isDirectory()) await walk(path);
			else files.set(path, new Uint8Array(await readFile(join(dir, path))));
		}
	};
	await walk('');
	return files;
}

/** 1 x 1 opaque PNG. */
export const TINY_PNG = Uint8Array.from(
	Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==', 'base64')
);

/** A fake engine; `behave` can delay (honouring the signal) or throw. */
export function fakeEngine(behave: { delayMs?: number; fail?: Error } = {}): FakeEngine {
	const wait = (signal: AbortSignal): Promise<void> =>
		new Promise((resolve, reject) => {
			if (!behave.delayMs) return resolve();
			const timer = setTimeout(resolve, behave.delayMs);
			signal.addEventListener('abort', () => {
				clearTimeout(timer);
				reject(signal.reason);
			});
		});
	const engine: FakeEngine = {
		videos: [],
		frames: [],
		async renderVideo(job) {
			const { signal: _signal, onProgress, ...rest } = job;
			engine.videos.push({ ...rest, files: await snapshot(job.projectDir) });
			onProgress(0.5);
			await wait(job.signal);
			if (behave.fail) throw behave.fail;
			await writeFile(job.outputPath, `FAKE-${job.format}`);
			onProgress(1);
		},
		async renderFrame(job) {
			const { signal: _signal, ...rest } = job;
			engine.frames.push({ ...rest, files: await snapshot(job.projectDir) });
			await wait(job.signal);
			if (behave.fail) throw behave.fail;
			await writeFile(job.outputPath, TINY_PNG);
		}
	};
	return engine;
}

/** Whether a process with `pid` is still alive. */
export function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}
