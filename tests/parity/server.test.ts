/**
 * Parity suite, server side (CF-407): every golden scene's bundle is drawn by `@canvasforge/render-server`
 * as PNG stills at the listed frames (`{ kind: 'image', sceneId, atMs }`: the HyperFrames producer in
 * headless Chrome running the exported mode 1 project), written to `<out>/server/<scene>@<ms>.png`;
 * each encoded video check is rendered to MP4 and the listed frames are extracted by FFmpeg into
 * `<out>/server-video/` (an RGB PNG and the raw yuv420p planes of each). The producer's Chrome version is
 * written to `<out>/server/browser.json` for the report.
 *
 * With `CF_PARITY_SERVER_URL` the render-server container draws (the Docker job); without it
 * `renderBundle` runs in this process. Scenes that need FFmpeg (video assets, encoded video) are
 * skipped when no working FFmpeg is reachable, and listed in `<out>/server/skipped.json`; in the
 * Docker job (`CF_PARITY_DOCKER=1`) nothing may be skipped.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng } from '../../packages/render-server/test/png.js';
import { PARITY_FPS, PARITY_HEIGHT, PARITY_SCENES, PARITY_VIDEO_CHECKS, PARITY_WIDTH, frameStem, type ParityScene } from '../../fixtures/parity/scenes.js';
import { OUT_DIRS, bundlePath } from './assets.js';
import { yuv420pSize } from './ssim.js';
import { PARITY_ENV, extractVideoFrames, httpServer, localFfmpegWorks, localServer, serverBrowser, stillTarget, type ParityServer } from './server.js';

let server: ParityServer;
let ffmpeg = false;
const skipped: { scene: string; reason: string }[] = [];

beforeAll(async () => {
	server = PARITY_ENV.serverUrl ? httpServer(PARITY_ENV.serverUrl, PARITY_ENV.serverToken) : await localServer();
	// FFmpeg: always in the container; locally only when the host's works.
	ffmpeg = server.kind === 'http' ? true : await localFfmpegWorks();
	await mkdir(OUT_DIRS.server, { recursive: true });
	await mkdir(OUT_DIRS.serverVideo, { recursive: true });
});

afterAll(async () => {
	await server?.close();
	await writeFile(join(OUT_DIRS.server, 'skipped.json'), `${JSON.stringify(skipped, null, '\t')}\n`);
});

function needsFfmpeg(scene: ParityScene): boolean {
	return Object.values(scene.document.assets).some((asset) => asset.kind === 'video' || asset.kind === 'audio');
}

describe('parity server renders', () => {
	// The Chrome build the producer launches, for the report and the compare step's same-binary check.
	it('records the producer\'s Chrome', async () => {
		const browser =
			server.kind === 'local' ? await serverBrowser() : PARITY_ENV.container ? await serverBrowser(PARITY_ENV.container) : { error: 'the server is a container over HTTP and CF_PARITY_CONTAINER is not set' };
		if (PARITY_ENV.docker) expect(browser.error, 'the Docker job must read the producer\'s Chrome version').toBeUndefined();
		else expect(browser).toBeDefined();
		await writeFile(join(OUT_DIRS.server, 'browser.json'), `${JSON.stringify(browser, null, '\t')}\n`);
	});

	for (const scene of PARITY_SCENES) {
		it(`${scene.name}: stills at ${scene.frames.join(', ')} ms`, async () => {
			if (needsFfmpeg(scene) && !ffmpeg) {
				expect(PARITY_ENV.docker, 'the Docker job must render every scene').toBe(false);
				skipped.push({ scene: scene.name, reason: 'the scene has video assets, which the server transcodes with FFmpeg; no working FFmpeg here' });
				for (const ms of scene.frames) await rm(join(OUT_DIRS.server, `${frameStem(scene.name, ms)}.png`), { force: true });
				return;
			}
			const bundle = new Uint8Array(await readFile(bundlePath(scene.name)));
			for (const ms of scene.frames) {
				const target = stillTarget(scene.document, ms);
				const png = await server.render(bundle, { kind: 'image', format: 'png', ...target });
				const decoded = decodePng(png);
				expect([decoded.width, decoded.height]).toEqual([PARITY_WIDTH, PARITY_HEIGHT]);
				await writeFile(join(OUT_DIRS.server, `${frameStem(scene.name, ms)}.png`), png);
			}
		});
	}

	for (const check of PARITY_VIDEO_CHECKS) {
		it(`${check.scene}: ${check.format} frames ${check.frames.join(', ')} ms`, async () => {
			if (!PARITY_ENV.container) {
				expect(PARITY_ENV.docker, 'the Docker job must render the encoded video checks').toBe(false);
				skipped.push({ scene: `${check.scene} (${check.format})`, reason: 'encoded video frames are extracted by FFmpeg in the render-server container (CF_PARITY_CONTAINER)' });
				return;
			}
			const bundle = new Uint8Array(await readFile(bundlePath(check.scene)));
			const video = await server.render(bundle, { kind: 'video', format: check.format, quality: 'high' });
			const indices = check.frames.map((ms) => Math.round((ms * PARITY_FPS) / 1000));
			const frames = await extractVideoFrames(PARITY_ENV.container, video, check.format, indices);
			for (const [i, ms] of check.frames.entries()) {
				const decoded = decodePng(frames[i]!.png);
				expect([decoded.width, decoded.height]).toEqual([PARITY_WIDTH, PARITY_HEIGHT]);
				expect(frames[i]!.yuv.length).toBe(yuv420pSize(PARITY_WIDTH, PARITY_HEIGHT));
				await writeFile(join(OUT_DIRS.serverVideo, `${frameStem(check.scene, ms)}.${check.format}.png`), frames[i]!.png);
				await writeFile(join(OUT_DIRS.serverVideo, `${frameStem(check.scene, ms)}.${check.format}.yuv`), frames[i]!.yuv);
			}
		});
	}
});
