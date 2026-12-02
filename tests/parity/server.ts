/**
 * Server backends of the parity suite: the render-server image over HTTP (the Docker job) or
 * `renderBundle` in this process with the real HyperFrames producer (local development), plus
 * FFmpeg in the render-server container for frame extraction and the FFmpeg `ssim` filter.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
 * Frames `indices` of an encoded video, as PNGs, extracted by FFmpeg inside the container
 * (`select=eq(n,k)`, one frame each, RGB). Returns the PNG bytes in `indices` order.
 */
export async function extractVideoFrames(container: string, video: Uint8Array, extension: string, indices: readonly number[]): Promise<Uint8Array[]> {
	const local = await mkdtemp(join(tmpdir(), 'cf-parity-video-'));
	const remote = `/tmp/cf-parity-video-${process.pid}`;
	try {
		await writeFile(join(local, `in.${extension}`), video);
		await dockerExec(container, ['mkdir', '-p', remote]);
		await dockerCopyIn(container, join(local, `in.${extension}`), `${remote}/in.${extension}`);
		const frames: Uint8Array[] = [];
		for (const index of indices) {
			await dockerExec(container, ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', `${remote}/in.${extension}`, '-vf', `select=eq(n\\,${index})`, '-vframes', '1', '-pix_fmt', 'rgb24', `${remote}/f${index}.png`]);
			await dockerCopyOut(container, `${remote}/f${index}.png`, join(local, `f${index}.png`));
			frames.push(new Uint8Array(await readFile(join(local, `f${index}.png`))));
		}
		return frames;
	} finally {
		await dockerExec(container, ['rm', '-rf', remote]).catch(() => undefined);
		await rm(local, { recursive: true, force: true });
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
