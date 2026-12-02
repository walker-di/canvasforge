/**
 * Server backends of the parity suite: the render-server image over HTTP (the Docker job) or
 * `renderBundle` in this process with the real HyperFrames producer (local development), plus
 * FFmpeg in the render-server container for frame extraction and the FFmpeg `ssim` filter.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { resolveTimeline, type CFDocument } from '@canvasforge/core';

const run = promisify(execFile);

/** Environment of a run (see README): which server draws, and where FFmpeg runs. */
export const PARITY_ENV = {
	/** `http://host:port` of a running render-server container; unset = `renderBundle` in process. */
	serverUrl: process.env.CF_PARITY_SERVER_URL ?? '',
	serverToken: process.env.CF_PARITY_SERVER_TOKEN ?? '',
	/** The render-server container's name: FFmpeg (frame extraction, `ssim` filter) runs in it with `docker exec`. */
	container: process.env.CF_PARITY_CONTAINER ?? '',
	/** `1` in the Docker job: every frame must exist (nothing skipped) and committed baselines are compared. */
	docker: process.env.CF_PARITY_DOCKER === '1'
} as const;

/** Scene id and scene-local time of document time `ms` (the segment `ms` falls in; transitions belong to the outgoing scene, D6). */
export function stillTarget(doc: CFDocument, ms: number): { sceneId: string; atMs: number } {
	const segments = resolveTimeline(doc);
	const segment = segments.find((candidate) => ms >= candidate.startMs && ms < candidate.endMs) ?? segments[segments.length - 1]!;
	return { sceneId: segment.scene.id, atMs: ms - segment.startMs };
}

/** What the server is asked to draw. */
export type ServerOutput = { kind: 'image'; format: 'png'; sceneId: string; atMs: number } | { kind: 'video'; format: 'mp4' | 'webm'; quality?: 'draft' | 'standard' | 'high' };

/** Draws one output from bundle bytes; returns the output bytes. */
export interface ParityServer {
	readonly kind: 'http' | 'local';
	render(bundle: Uint8Array, output: ServerOutput): Promise<Uint8Array>;
	close(): Promise<void>;
}

/** The render-server container over HTTP (`POST /render`, poll, download). */
export function httpServer(url: string, token: string): ParityServer {
	const auth = { authorization: `Bearer ${token}` };
	return {
		kind: 'http',
		async render(bundle, output) {
			const form = new FormData();
			form.set('bundle', new Blob([bundle.slice()]), 'scene.cfz');
			form.set('options', JSON.stringify({ output }));
			const response = await fetch(`${url}/render`, { method: 'POST', headers: auth, body: form });
			if (response.status !== 202) throw new Error(`POST /render: ${response.status} ${await response.text()}`);
			const { id } = (await response.json()) as { id: string };
			const deadline = Date.now() + 10 * 60_000;
			for (;;) {
				const job = (await (await fetch(`${url}/render/${id}`, { headers: auth })).json()) as { status: string; error?: unknown };
				if (job.status === 'succeeded') break;
				if (job.status === 'failed' || job.status === 'cancelled') throw new Error(`render ${job.status}: ${JSON.stringify(job.error)}`);
				if (Date.now() > deadline) throw new Error('render did not finish within 10 min');
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
			const result = await fetch(`${url}/render/${id}/output`, { headers: auth });
			if (result.status !== 200) throw new Error(`GET output: ${result.status}`);
			return new Uint8Array(await result.arrayBuffer());
		},
		async close() {}
	};
}

/** `renderBundle` of `@canvasforge/render-server` in this process (real producer and headless shell; FFmpeg from `PATH`). */
export async function localServer(): Promise<ParityServer> {
	const { renderBundle } = await import('@canvasforge/render-server');
	const workDir = await mkdtemp(join(tmpdir(), 'cf-parity-'));
	return {
		kind: 'local',
		async render(bundle, output) {
			const result = await renderBundle({ bundle, output, workDir });
			try {
				return new Uint8Array(await readFile(result.path));
			} finally {
				await rm(result.path, { force: true });
			}
		},
		async close() {
			await rm(workDir, { recursive: true, force: true });
		}
	};
}

/** Whether `ffmpeg` on this machine's `PATH` runs (the development machines may have none, or a broken one). */
export async function localFfmpegWorks(): Promise<boolean> {
	try {
		await run('ffmpeg', ['-hide_banner', '-version'], { timeout: 10_000 });
		return true;
	} catch {
		return false;
	}
}

/** Run a command in the render-server container. */
export function dockerExec(container: string, command: string[]): Promise<{ stdout: string; stderr: string }> {
	return run('docker', ['exec', container, ...command], { maxBuffer: 64 * 1024 * 1024 });
}

/** Copy a local file or folder into the container (`docker cp`). */
export async function dockerCopyIn(container: string, local: string, remote: string): Promise<void> {
	await run('docker', ['cp', local, `${container}:${remote}`]);
}

/** Copy a file out of the container. */
export async function dockerCopyOut(container: string, remote: string, local: string): Promise<void> {
	await run('docker', ['cp', `${container}:${remote}`, local]);
}

/**
 * The colour conversion the producer encodes with (BT.709 matrix, limited "tv" range, 4:2:0), as FFmpeg `scale`
 * options: decoding an MP4 frame to RGB, and encoding an RGB still to the codec's planes for the YUV-domain SSIM.
 * `accurate_rnd` and full chroma interpolation keep the conversion itself from adding error to the comparison.
 */
export const YUV_TO_RGB_FILTER = 'scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int+full_chroma_inp+bitexact,format=rgb24';
export const RGB_TO_YUV_FILTER = 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int+bitexact,format=yuv420p';

/** One frame of an encoded video: the RGB PNG (decoded BT.709 tv) and the raw `yuv420p` planes as the codec stored them. */
export interface VideoFrame {
	png: Uint8Array;
	/** `width * height` Y bytes, then the U and V planes (`ceil(w/2) * ceil(h/2)` each), no conversion. */
	yuv: Uint8Array;
}

/**
 * Frames `indices` of an encoded video, extracted by FFmpeg inside the container (`select=eq(n,k)`, one
 * frame each): an RGB PNG ({@link YUV_TO_RGB_FILTER}) and the raw yuv420p planes (no conversion), in
 * `indices` order.
 */
export async function extractVideoFrames(container: string, video: Uint8Array, extension: string, indices: readonly number[]): Promise<VideoFrame[]> {
	const local = await mkdtemp(join(tmpdir(), 'cf-parity-video-'));
	const remote = `/tmp/cf-parity-video-${process.pid}`;
	try {
		await writeFile(join(local, `in.${extension}`), video);
		await dockerExec(container, ['mkdir', '-p', remote]);
		await dockerCopyIn(container, join(local, `in.${extension}`), `${remote}/in.${extension}`);
		const frames: VideoFrame[] = [];
		const ffmpeg = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', `${remote}/in.${extension}`];
		for (const index of indices) {
			const select = `select=eq(n\\,${index})`;
			await dockerExec(container, [...ffmpeg, '-vf', `${select},${YUV_TO_RGB_FILTER}`, '-vframes', '1', `${remote}/f${index}.png`]);
			await dockerExec(container, [...ffmpeg, '-vf', select, '-vframes', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', `${remote}/f${index}.yuv`]);
			await dockerCopyOut(container, `${remote}/f${index}.png`, join(local, `f${index}.png`));
			await dockerCopyOut(container, `${remote}/f${index}.yuv`, join(local, `f${index}.yuv`));
			frames.push({ png: new Uint8Array(await readFile(join(local, `f${index}.png`))), yuv: new Uint8Array(await readFile(join(local, `f${index}.yuv`))) });
		}
		return frames;
	} finally {
		await dockerExec(container, ['rm', '-rf', remote]).catch(() => undefined);
		await rm(local, { recursive: true, force: true });
	}
}

/**
 * Raw yuv420p planes of an RGB PNG (`png`, a path inside `container`), converted by FFmpeg with the producer's
 * matrix ({@link RGB_TO_YUV_FILTER}) into `out` (a path inside the container). Then copied to `local`.
 */
export async function pngToYuvInContainer(container: string, png: string, out: string, local: string): Promise<Uint8Array> {
	await dockerExec(container, ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-vf', RGB_TO_YUV_FILTER, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', out]);
	await dockerCopyOut(container, out, local);
	return new Uint8Array(await readFile(local));
}

/** FFmpeg's `ssim` "All" of two raw yuv420p files (paths inside `container`) of `width` x `height`: the planes weighted by size, (4 Y + U + V) / 6. */
export async function ffmpegSsimYuv(a: string, b: string, width: number, height: number, container: string): Promise<number> {
	const raw = ['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${width}x${height}`];
	const { stderr } = await dockerExec(container, ['ffmpeg', '-hide_banner', '-nostats', ...raw, '-i', a, ...raw, '-i', b, '-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-']);
	const match = /All:([0-9.]+)/u.exec(stderr);
	if (!match) throw new Error(`no SSIM in FFmpeg output: ${stderr.slice(-400)}`);
	return Number(match[1]);
}

/** The Chrome build the producer launches, as `<binary> --version` prints it (e.g. "Google Chrome for Testing 158.0.8127.88"). */
export interface ServerBrowser {
	version?: string;
	path?: string;
	/** Why it could not be read. */
	error?: string;
}

/** Script that prints the headless shell the producer resolves (run with Node where `@hyperframes/engine` resolves). */
const RESOLVE_SHELL = "const { resolveHeadlessShellPath } = await import('@hyperframes/engine'); console.log('CF_PARITY_SHELL=' + (resolveHeadlessShellPath() ?? ''));";

/**
 * The producer's Chrome: in the render-server container (`container`, Node from its app folder) or, for the
 * in-process backend, here (the engine render-server depends on). Never throws: a failure is recorded as `error`.
 */
export async function serverBrowser(container?: string): Promise<ServerBrowser> {
	try {
		let path: string | undefined;
		let version: string;
		if (container) {
			const { stdout } = await run('docker', ['exec', '-w', '/app/packages/render-server', container, 'node', '--input-type=module', '-e', RESOLVE_SHELL], { maxBuffer: 4 * 1024 * 1024 });
			path = /CF_PARITY_SHELL=(.*)/u.exec(stdout)?.[1]?.trim() || undefined;
			if (!path) return { error: 'the producer resolves no headless shell in the container' };
			version = (await dockerExec(container, [path, '--version'])).stdout.trim();
		} else {
			const engine = fileURLToPath(new URL('../../packages/render-server/node_modules/@hyperframes/engine/dist/index.js', import.meta.url));
			const { resolveHeadlessShellPath } = (await import(pathToFileURL(engine).href)) as { resolveHeadlessShellPath: () => string | undefined };
			path = resolveHeadlessShellPath();
			if (!path) return { error: 'the producer resolves no headless shell (run `bunx hyperframes@0.9.107 browser ensure`)' };
			version = (await run(path, ['--version'], { timeout: 30_000 })).stdout.trim();
		}
		return { version, path };
	} catch (error) {
		return { error: error instanceof Error ? error.message.split('\n')[0]! : String(error) };
	}
}

/**
 * FFmpeg's `ssim` "All" score of two PNGs, both converted to planar RGB first (`format=gbrp`, the
 * planes `tests/parity/ssim.ts` reads). `ffmpeg` runs in `container` (paths inside it) or locally.
 */
export async function ffmpegSsim(a: string, b: string, container?: string): Promise<number> {
	const args = ['-hide_banner', '-nostats', '-i', a, '-i', b, '-lavfi', '[0:v]format=gbrp[a];[1:v]format=gbrp[b];[a][b]ssim', '-f', 'null', '-'];
	const { stderr } = container ? await dockerExec(container, ['ffmpeg', ...args]) : await run('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
	const match = /All:([0-9.]+)/u.exec(stderr);
	if (!match) throw new Error(`no SSIM in FFmpeg output: ${stderr.slice(-400)}`);
	return Number(match[1]);
}
