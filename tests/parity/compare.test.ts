/**
 * Parity suite, compare step (CF-407): SSIM of every server frame against the client frame of the same
 * instant, gated at the scene's gate (0.99 for stills, 0.98 where a video codec is involved; plan
 * section 2.14). The score is `tests/parity/ssim.ts` (FFmpeg's algorithm on planar RGB) and, where
 * FFmpeg runs (the render-server container in the Docker job), also FFmpeg's own `ssim` filter; the
 * lower of the two is gated, together with a pixel guard (differing pixels, mean colour shift, 16 x 16
 * window shift; `pixelStats` / `frameFailures`) that catches a missing word or a colour shift SSIM averages
 * away. Known renderer differences are `it.fails` rows (so a fix shows up as a
 * failure to remove the row), never a lowered gate. In the Docker job, committed baselines (if any)
 * are compared too, to catch both sides drifting together.
 *
 * Writes `<out>/report/{report.json,report.md,index.html}` and difference pictures.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeRgbPng } from '../../apps/studio/src/lib/png.js';
import { decodePng } from '../../packages/render-server/test/png.js';
import { IMAGE_GATE, IMAGE_PIXEL_GUARD, PARITY_SCENES, PARITY_VIDEO_CHECKS, VIDEO_GATE, VIDEO_PIXEL_GUARD, frameStem, isKnownDifference, pixelGuardFor, type ParityScene } from '../../fixtures/parity/scenes.js';
import { BASELINES, OUT, OUT_DIRS } from './assets.js';
import { frameFailures, writeReport, type ParityRow } from './report.js';
import { PARITY_ENV, dockerCopyIn, dockerExec, ffmpegSsim, localFfmpegWorks } from './server.js';
import { diffImage, flatten, pixelStats, ssim, type RgbaImage } from './ssim.js';

const rows: ParityRow[] = [];
/** Folder in the container for the FFmpeg SSIM (per process: `docker cp` writes root-owned files the container user cannot always delete). */
const REMOTE = `/tmp/cf-parity-compare-${process.pid}`;
/** Where FFmpeg's `ssim` runs: the container, this machine, or nowhere. */
let ffmpegAt: 'container' | 'local' | 'none' = 'none';

function load(path: string): RgbaImage {
	const png = decodePng(new Uint8Array(readFileSync(path)));
	return flatten({ width: png.width, height: png.height, data: png.rgba });
}

const rel = (path: string): string => relative(OUT_DIRS.report, path).split('\\').join('/');

beforeAll(async () => {
	await rm(OUT_DIRS.report, { recursive: true, force: true });
	await mkdir(join(OUT_DIRS.report, 'diff'), { recursive: true });
	const wanted = process.env.CF_PARITY_FFMPEG;
	if (wanted !== 'none') {
		if (PARITY_ENV.container && wanted !== 'local') {
			ffmpegAt = 'container';
			await dockerExec(PARITY_ENV.container, ['mkdir', '-p', REMOTE]);
			for (const dir of [OUT_DIRS.client, OUT_DIRS.server, OUT_DIRS.serverVideo, join(BASELINES, 'client'), join(BASELINES, 'server')]) {
				if (existsSync(dir)) await dockerCopyIn(PARITY_ENV.container, dir, remotePath(dir));
			}
		} else if (await localFfmpegWorks()) ffmpegAt = 'local';
	}
});

afterAll(async () => {
	const meta: Record<string, string> = {
		server: PARITY_ENV.serverUrl ? 'render-server container (HTTP)' : 'renderBundle in process',
		docker: String(PARITY_ENV.docker),
		ffmpegSsim: ffmpegAt,
		imageGate: String(IMAGE_GATE),
		videoGate: String(VIDEO_GATE),
		imagePixelGuard: JSON.stringify(IMAGE_PIXEL_GUARD),
		videoPixelGuard: JSON.stringify(VIDEO_PIXEL_GUARD),
		platform: `${process.platform}-${process.arch}`
	};
	rows.sort((a, b) => a.scene.localeCompare(b.scene) || a.kind.localeCompare(b.kind) || a.ms - b.ms);
	await writeReport(OUT_DIRS.report, rows, meta);
	if (PARITY_ENV.container) await dockerExec(PARITY_ENV.container, ['rm', '-rf', REMOTE]).catch(() => undefined);
});

/** Path of `local` (inside OUT or the baselines) as the container sees it after the copy in `beforeAll`. */
function remotePath(local: string): string {
	const fromOut = relative(OUT, local);
	if (!fromOut.startsWith('..')) return `${REMOTE}/${fromOut.split('\\').join('/')}`;
	const fromBaselines = relative(BASELINES, local).split('\\').join('/');
	return `${REMOTE}/baselines-${fromBaselines}`;
}

/** Compare two frames, record the row, and assert the gate: SSIM and the pixel guard of {@link pixelGuardFor} (report.ts `frameFailures`). */
async function compare(row: Omit<ParityRow, 'status' | 'ssim' | 'ffmpegSsim' | 'diffRatio' | 'meanShift' | 'tileShift' | 'failures'>, clientPath: string, serverPath: string, known: boolean): Promise<void> {
	expect(existsSync(clientPath), `client frame ${clientPath}`).toBe(true);
	expect(existsSync(serverPath), `server frame ${serverPath}`).toBe(true);
	const a = load(clientPath);
	const b = load(serverPath);
	expect([b.width, b.height]).toEqual([a.width, a.height]);
	const score = ssim(a, b).all;
	let ffmpegScore: number | undefined;
	if (ffmpegAt === 'container') ffmpegScore = await ffmpegSsim(remotePath(clientPath), remotePath(serverPath), PARITY_ENV.container);
	else if (ffmpegAt === 'local') ffmpegScore = await ffmpegSsim(clientPath, serverPath);
	const diff = diffImage(a, b);
	const diffPath = join(OUT_DIRS.report, 'diff', `${frameStem(row.scene, row.ms)}.${row.kind}.png`);
	await writeFile(diffPath, encodeRgbPng(diff.image.width, diff.image.height, (x, y) => {
		const o = (y * diff.image.width + x) * 4;
		return [diff.image.data[o]!, diff.image.data[o + 1]!, diff.image.data[o + 2]!];
	}));
	const stats = pixelStats(a, b);
	const scored = { ssim: score, ...(ffmpegScore !== undefined ? { ffmpegSsim: ffmpegScore } : {}), ...stats };
	const failures = frameFailures(scored, row.gate, pixelGuardFor(row.gate));
	const passes = failures.length === 0;
	rows.push({ ...row, ...scored, ...(passes ? {} : { failures }), client: rel(clientPath), server: rel(serverPath), diff: rel(diffPath), status: known ? (passes ? 'known-passes' : 'known') : passes ? 'pass' : 'fail' });
	console.info(
		`${row.scene}@${row.ms} ${row.kind}: SSIM ${score.toFixed(5)}${ffmpegScore !== undefined ? ` (FFmpeg ${ffmpegScore.toFixed(5)})` : ''} gate ${row.gate}; diff ${(stats.diffRatio * 100).toFixed(3)} %, mean shift ${stats.meanShift.toFixed(2)}, tile shift ${stats.tileShift.toFixed(2)}`
	);
	expect(failures, `${row.scene} @ ${row.ms} ms (${row.kind})`).toEqual([]);
}

function skippedServer(): Map<string, string> {
	const path = join(OUT_DIRS.server, 'skipped.json');
	const list = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { scene: string; reason: string }[]) : [];
	return new Map(list.map((entry) => [entry.scene, entry.reason]));
}

const skippedScenes = skippedServer();

function frameTest(scene: ParityScene, ms: number): void {
	const stem = frameStem(scene.name, ms);
	const clientPath = join(OUT_DIRS.client, `${stem}.png`);
	const serverPath = join(OUT_DIRS.server, `${stem}.png`);
	const known = isKnownDifference(scene, ms);
	const name = `${scene.name} @ ${ms} ms: server still vs client, SSIM >= ${scene.gate}${known ? ' (known difference)' : ''}`;
	const skipReason = skippedScenes.get(scene.name);
	if (skipReason && !PARITY_ENV.docker) {
		rows.push({ scene: scene.name, kind: 'still', ms, gate: scene.gate, status: 'skipped', note: skipReason });
		it.skip(`${name} (skipped: ${skipReason})`, () => {});
		return;
	}
	const note = known ? scene.known!.reason : scene.gateReason;
	const body = () => compare({ scene: scene.name, kind: 'still', ms, gate: scene.gate, ...(note ? { note } : {}) }, clientPath, serverPath, known);
	if (known) it.fails(name, body);
	else it(name, body);
}

describe('parity: server stills vs client', () => {
	for (const scene of PARITY_SCENES) for (const ms of scene.frames) frameTest(scene, ms);
});

describe('parity: encoded video frames vs client', () => {
	for (const check of PARITY_VIDEO_CHECKS) {
		const scene = PARITY_SCENES.find((candidate) => candidate.name === check.scene)!;
		for (const ms of check.frames) {
			const stem = frameStem(check.scene, ms);
			const serverPath = join(OUT_DIRS.serverVideo, `${stem}.${check.format}.png`);
			const label = `${check.scene} (${check.format})`;
			const skipReason = skippedScenes.get(label);
			const name = `${check.scene} @ ${ms} ms: ${check.format} frame vs client, SSIM >= ${VIDEO_GATE}`;
			if (skipReason && !PARITY_ENV.docker) {
				rows.push({ scene: check.scene, kind: check.format, ms, gate: VIDEO_GATE, status: 'skipped', note: skipReason });
				it.skip(`${name} (skipped: ${skipReason})`, () => {});
				continue;
			}
			const known = isKnownDifference(scene, ms);
			const body = () => compare({ scene: check.scene, kind: check.format, ms, gate: VIDEO_GATE, note: `${check.format} at quality high; lossy codec` }, join(OUT_DIRS.client, `${stem}.png`), serverPath, known);
			if (known) it.fails(`${name} (known difference)`, body);
			else it(name, body);
		}
	}
});

describe('parity: drift against committed Docker baselines', () => {
	// Baselines come from Docker only (local GPUs and fonts rasterise differently), so they are compared in the Docker job only.
	const enabled = PARITY_ENV.docker && existsSync(BASELINES);
	for (const scene of PARITY_SCENES) {
		for (const ms of scene.frames) {
			for (const side of ['client', 'server'] as const) {
				const stem = frameStem(scene.name, ms);
				const baseline = join(BASELINES, side, `${stem}.png`);
				const current = join(side === 'client' ? OUT_DIRS.client : OUT_DIRS.server, `${stem}.png`);
				if (!enabled || !existsSync(baseline)) continue;
				it(`${scene.name} @ ${ms} ms: ${side} vs its baseline, SSIM >= ${IMAGE_GATE}`, () => compare({ scene: scene.name, kind: `baseline-${side}`, ms, gate: IMAGE_GATE }, current, baseline, false));
			}
		}
	}
	it('baselines are compared in the Docker job only', () => {
		expect(enabled || !PARITY_ENV.docker || !existsSync(BASELINES)).toBe(true);
	});
});
