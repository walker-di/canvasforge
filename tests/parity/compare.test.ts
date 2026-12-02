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
 * Encoded video frames (MP4) are gated in the codec's own domain: the MP4 frame's raw yuv420p planes
 * against the client still converted with the producer's matrix (BT.709, limited range; FFmpeg in the
 * container, else `rgbToYuv420p`), scored by `ssimPlanes` and FFmpeg's `ssim` on the same planes. Their
 * pixel guard still runs on the RGB-decoded frame (the colour-matrix detector) and their RGB SSIM is
 * reported for information. Each MP4 frame also gets an informational codec-floor row: the server
 * still against the server's own MP4 frame (VIDEO_GATE in fixtures/parity/scenes.ts).
 *
 * The browsers of both sides (client `browser.json`: user agent, WebGL renderer, pinned binary; server
 * `browser.json`: the producer's `chrome-headless-shell --version`) go into the report header; when the
 * client was pinned to the producer's binary (CF_PARITY_CHROME, the Docker job) they must be the same build.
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
import { browserMismatch, chromeVersion, frameFailures, writeReport, type ParityRow } from './report.js';
import { PARITY_ENV, dockerCopyIn, dockerExec, ffmpegSsim, ffmpegSsimYuv, localFfmpegWorks, pngToYuvInContainer, type ServerBrowser } from './server.js';
import { diffImage, flatten, parseYuv420p, pixelStats, rgbToYuv420p, ssim, ssimPlanes, type RgbaImage, type Yuv420pImage } from './ssim.js';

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

function readJson<T>(path: string): T | undefined {
	return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : undefined;
}

/** Written by the client and server steps (client.browser.test.ts, server.test.ts). */
interface ClientBrowser {
	userAgent?: string;
	webglRenderer?: string;
	executable?: string | null;
}
const clientBrowser = readJson<ClientBrowser>(join(OUT_DIRS.client, 'browser.json'));
const serverBrowserInfo = readJson<ServerBrowser>(join(OUT_DIRS.server, 'browser.json'));

beforeAll(async () => {
	await rm(OUT_DIRS.report, { recursive: true, force: true });
	await mkdir(join(OUT_DIRS.report, 'diff'), { recursive: true });
	await mkdir(join(OUT_DIRS.report, 'yuv'), { recursive: true });
	const wanted = process.env.CF_PARITY_FFMPEG;
	if (wanted !== 'none') {
		if (PARITY_ENV.container && wanted !== 'local') {
			ffmpegAt = 'container';
			await dockerExec(PARITY_ENV.container, ['mkdir', '-p', REMOTE, `${REMOTE}/yuv`]);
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
		platform: `${process.platform}-${process.arch}`,
		clientChrome: clientBrowser ? `${chromeVersion(clientBrowser.userAgent) ?? 'unknown'} (${clientBrowser.executable ? `pinned: ${clientBrowser.executable}` : 'Playwright Chromium'}; ${clientBrowser.userAgent ?? 'no user agent'})` : 'not recorded',
		clientWebgl: clientBrowser?.webglRenderer ?? 'not recorded',
		serverChrome: serverBrowserInfo ? (serverBrowserInfo.version ? `${serverBrowserInfo.version}${serverBrowserInfo.path ? ` (${serverBrowserInfo.path})` : ''}` : `unknown: ${serverBrowserInfo.error ?? ''}`) : 'not recorded',
		videoSsimDomain: 'yuv420p (encoded video checks; BT.709 limited range; pixel guard on RGB)'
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

/** Where a frame's yuv420p planes come from: a raw file (an encoded frame as the codec stored it) or an RGB PNG to convert with the producer's matrix. */
type YuvSource = { raw: string } | { png: string };

/** The yuv420p planes of `source` (`tag` names the converted file); `remote` is their path in the container, when FFmpeg runs there. */
async function yuvOf(source: YuvSource, tag: string, width: number, height: number): Promise<{ image: Yuv420pImage; remote?: string }> {
	if ('raw' in source) return { image: parseYuv420p(new Uint8Array(readFileSync(source.raw)), width, height), ...(ffmpegAt === 'container' ? { remote: remotePath(source.raw) } : {}) };
	if (ffmpegAt === 'container') {
		const remote = `${REMOTE}/yuv/${tag}.yuv`;
		const bytes = await pngToYuvInContainer(PARITY_ENV.container, remotePath(source.png), remote, join(OUT_DIRS.report, 'yuv', `${tag}.yuv`));
		return { image: parseYuv420p(bytes, width, height), remote };
	}
	return { image: rgbToYuv420p(load(source.png)) };
}

interface CompareOptions {
	/** Expected failure (`it.fails`). */
	known?: boolean;
	/** Score SSIM on these yuv420p planes instead of RGB (the pixel guard stays on RGB). */
	yuv?: { client: YuvSource; server: YuvSource };
	/** Record the row as `info` and never fail (the codec floor). */
	informational?: boolean;
}

/** Compare two frames, record the row, and assert the gate: SSIM and the pixel guard of {@link pixelGuardFor} (report.ts `frameFailures`). */
async function compare(row: Omit<ParityRow, 'status' | 'ssim' | 'ffmpegSsim' | 'diffRatio' | 'meanShift' | 'tileShift' | 'failures'>, clientPath: string, serverPath: string, options: CompareOptions = {}): Promise<void> {
	expect(existsSync(clientPath), `client frame ${clientPath}`).toBe(true);
	expect(existsSync(serverPath), `server frame ${serverPath}`).toBe(true);
	const a = load(clientPath);
	const b = load(serverPath);
	expect([b.width, b.height]).toEqual([a.width, a.height]);
	const rgbScore = ssim(a, b).all;
	let ffmpegRgbScore: number | undefined;
	if (ffmpegAt === 'container') ffmpegRgbScore = await ffmpegSsim(remotePath(clientPath), remotePath(serverPath), PARITY_ENV.container);
	else if (ffmpegAt === 'local') ffmpegRgbScore = await ffmpegSsim(clientPath, serverPath);
	let ssimScores: Pick<ParityRow, 'ssimDomain' | 'ssim' | 'ffmpegSsim' | 'rgbSsim' | 'ffmpegRgbSsim'> = { ssim: rgbScore, ...(ffmpegRgbScore !== undefined ? { ffmpegSsim: ffmpegRgbScore } : {}) };
	if (options.yuv) {
		const tag = `${frameStem(row.scene, row.ms)}.${row.kind}`;
		const client = await yuvOf(options.yuv.client, `${tag}.client`, a.width, a.height);
		const server = await yuvOf(options.yuv.server, `${tag}.server`, a.width, a.height);
		const ffmpegYuv = client.remote && server.remote ? await ffmpegSsimYuv(client.remote, server.remote, a.width, a.height, PARITY_ENV.container) : undefined;
		ssimScores = {
			ssimDomain: 'yuv420p',
			ssim: ssimPlanes(client.image, server.image).all,
			...(ffmpegYuv !== undefined ? { ffmpegSsim: ffmpegYuv } : {}),
			rgbSsim: rgbScore,
			...(ffmpegRgbScore !== undefined ? { ffmpegRgbSsim: ffmpegRgbScore } : {})
		};
	}
	const diff = diffImage(a, b);
	const diffPath = join(OUT_DIRS.report, 'diff', `${frameStem(row.scene, row.ms)}.${row.kind}.png`);
	await writeFile(diffPath, encodeRgbPng(diff.image.width, diff.image.height, (x, y) => {
		const o = (y * diff.image.width + x) * 4;
		return [diff.image.data[o]!, diff.image.data[o + 1]!, diff.image.data[o + 2]!];
	}));
	const stats = pixelStats(a, b);
	const scored = { ...ssimScores, ...stats };
	const failures = frameFailures(scored, row.gate, pixelGuardFor(row.gate));
	const passes = failures.length === 0;
	const paths = { client: rel(clientPath), server: rel(serverPath), diff: rel(diffPath) };
	const domain = ssimScores.ssimDomain === 'yuv420p' ? ` [yuv420p; RGB ${rgbScore.toFixed(5)}]` : '';
	console.info(
		`${row.scene}@${row.ms} ${row.kind}: SSIM ${scored.ssim!.toFixed(5)}${scored.ffmpegSsim !== undefined ? ` (FFmpeg ${scored.ffmpegSsim.toFixed(5)})` : ''}${domain} gate ${row.gate}; diff ${(stats.diffRatio * 100).toFixed(3)} %, mean shift ${stats.meanShift.toFixed(2)}, tile shift ${stats.tileShift.toFixed(2)}`
	);
	if (options.informational) {
		const note = [row.note, passes ? 'within the video gate and guard' : `would miss the video gate: ${failures.join('; ')}`].filter(Boolean).join('; ');
		rows.push({ ...row, ...scored, ...paths, note, status: 'info' });
		expect(Number.isFinite(scored.ssim)).toBe(true);
		return;
	}
	const known = options.known ?? false;
	rows.push({ ...row, ...scored, ...(passes ? {} : { failures }), ...paths, status: known ? (passes ? 'known-passes' : 'known') : passes ? 'pass' : 'fail' });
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
	const body = () => compare({ scene: scene.name, kind: 'still', ms, gate: scene.gate, ...(note ? { note } : {}) }, clientPath, serverPath, { known });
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
			const serverYuv = join(OUT_DIRS.serverVideo, `${stem}.${check.format}.yuv`);
			const serverStill = join(OUT_DIRS.server, `${stem}.png`);
			const label = `${check.scene} (${check.format})`;
			const skipReason = skippedScenes.get(label);
			const name = `${check.scene} @ ${ms} ms: ${check.format} frame vs client, SSIM (${check.ssimDomain}) >= ${VIDEO_GATE}`;
			if (skipReason && !PARITY_ENV.docker) {
				rows.push({ scene: check.scene, kind: check.format, ms, gate: VIDEO_GATE, status: 'skipped', note: skipReason });
				it.skip(`${name} (skipped: ${skipReason})`, () => {});
				continue;
			}
			const known = isKnownDifference(scene, ms);
			const clientPath = join(OUT_DIRS.client, `${stem}.png`);
			const yuv = { client: { png: clientPath }, server: { raw: serverYuv } };
			const body = () => compare({ scene: check.scene, kind: check.format, ms, gate: VIDEO_GATE, note: `${check.format} at quality high; lossy codec; SSIM on the codec's yuv420p planes` }, clientPath, serverPath, { known, yuv });
			if (known) it.fails(`${name} (known difference)`, body);
			else it(name, body);
			// The codec floor: the server's still against its own encoded frame (same engine, so only the codec differs).
			// Informational: it re-measures the evidence behind VIDEO_GATE's domain and VIDEO_PIXEL_GUARD on every run.
			it(`${check.scene} @ ${ms} ms: ${check.format} codec floor (server still vs its own ${check.format} frame), informational`, () =>
				compare(
					{ scene: check.scene, kind: `${check.format}-codec-floor`, ms, gate: VIDEO_GATE, note: `informational: server still vs the server's own ${check.format} frame (the codec alone)` },
					serverStill,
					serverPath,
					{ informational: true, yuv: { client: { png: serverStill }, server: { raw: serverYuv } } }
				)
			);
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
				it(`${scene.name} @ ${ms} ms: ${side} vs its baseline, SSIM >= ${IMAGE_GATE}`, () => compare({ scene: scene.name, kind: `baseline-${side}`, ms, gate: IMAGE_GATE }, current, baseline));
			}
		}
	}
	it('baselines are compared in the Docker job only', () => {
		expect(enabled || !PARITY_ENV.docker || !existsSync(BASELINES)).toBe(true);
	});
});

describe('parity: browsers', () => {
	// Plan CF-407 fix after the first Docker run: the client runs the producer's own chrome-headless-shell
	// (CF_PARITY_CHROME in tests/parity/client.Dockerfile), so Chrome builds cannot differ between the two sides.
	it('the client runs the producer\'s Chrome build when it is pinned (CF_PARITY_CHROME)', () => {
		if (PARITY_ENV.docker) {
			expect(clientBrowser, 'client/browser.json (written by the client step)').toBeDefined();
			// In the Docker job the client must be pinned: an image without CF_PARITY_CHROME (a stale cache, a reverted
			// install) would otherwise fall back to Playwright's Chromium and skip the same-build check without a word.
			expect(clientBrowser?.executable, 'the Docker client must run the producer\'s chrome-headless-shell (CF_PARITY_CHROME in client.Dockerfile)').toBeTruthy();
		}
		const mismatch = browserMismatch(clientBrowser, serverBrowserInfo);
		expect(mismatch, mismatch).toBeUndefined();
	});
});
