// Plan section 5, "`hyperframes render` succeeds on every exported fixture (both modes)": every fixture
// `bun run lint:hyperframes` lints (mode 1: 2d, media, studio; mode 2 / HTML + GSAP: editable, media, studio)
// is exported here, copied into a container of the render-server image and rendered whole to an H.264 MP4 by the
// image's HyperFrames producer, chrome-headless-shell and FFmpeg (hyperframes-fixtures.mjs). FFprobe must count
// exactly the document's frames, and every decoded frame is checked for content (not blank, moving:
// frame-content.ts), since the frame count follows the declared duration even when nothing is drawn.
//
// The renders run in a second container of the same image started with `--network none` (the server container
// keeps its port): mode 2's GSAP comes from the repository's installed `gsap` package (the version the exporter
// pins), copied into the container for the producer (`HYPERFRAMES_GSAP_VENDOR_DIR`). Without network a missing
// or wrong copy cannot fall back to the producer's jsDelivr download: the mode 2 renders would lose their motion
// (or fail). The renders are deleted in the container (no artefact is uploaded).
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentProblems, frameContent } from '../frame-content.js';
import { exportFixtures, FIXTURE_NAMES, GSAP_VENDOR_DIR, type ExportedFixture } from '../hyperframes-fixtures.js';

const run = promisify(execFile);
const CONTAINER = process.env.CF_RENDER_CONTAINER ?? '';
/** The offline render container, from the same image as {@link CONTAINER}. */
const OFFLINE = `${CONTAINER}-hyperframes-offline`;
const SCRIPT = fileURLToPath(new URL('./hyperframes-fixtures.mjs', import.meta.url));
const REMOTE = '/tmp/cf-hyperframes-fixtures-in';

interface RenderResult {
	name: string;
	ok: boolean;
	message?: string;
	seconds?: number;
	streams?: string[];
	frames?: number;
	width?: number;
	height?: number;
	durationS?: number;
	/** Base64 of every frame as a 64 x 36 luma thumbnail. */
	thumbs?: string;
}

let local = '';
let started = false;
let fixtures: ExportedFixture[] = [];

beforeAll(async () => {
	if (!CONTAINER) throw new Error('set CF_RENDER_CONTAINER (see vitest.docker.config.ts)');
	local = await mkdtemp(join(tmpdir(), 'cf-hyperframes-fixtures-'));
	fixtures = await exportFixtures(join(local, 'projects'));
	const image = (await run('docker', ['inspect', '-f', '{{.Config.Image}}', CONTAINER])).stdout.trim();
	await run('docker', ['rm', '-f', OFFLINE]).catch(() => {});
	// The image's entrypoint (tini) stays PID 1 and reaps Chrome's helpers; `sleep` only keeps the container up.
	await run('docker', ['run', '-d', '--name', OFFLINE, '--network', 'none', image, 'sleep', 'infinity']);
	started = true;
	await run('docker', ['cp', join(local, 'projects'), `${OFFLINE}:${REMOTE}`]);
	await run('docker', ['cp', '-L', realpathSync(GSAP_VENDOR_DIR), `${OFFLINE}:${REMOTE}-gsap`]);
	await run('docker', ['cp', SCRIPT, `${OFFLINE}:/tmp/cf-hyperframes-fixtures.mjs`]);
});
afterAll(async () => {
	if (started) await run('docker', ['rm', '-f', OFFLINE]).catch(() => {});
	if (local) await rm(local, { recursive: true, force: true });
});

describe('hyperframes render of every exported fixture, both modes, in the image (RF-13)', () => {
	it('exports the fixtures lint:hyperframes lints', () => {
		expect(fixtures.map((fixture) => fixture.name)).toEqual([...FIXTURE_NAMES[1].map((name) => `mode1-${name}`), ...FIXTURE_NAMES[2].map((name) => `mode2-${name}`)]);
		expect(fixtures).toHaveLength(6);
	});

	it('renders in a container without network: nothing can be downloaded', async () => {
		expect((await run('docker', ['inspect', '-f', '{{.HostConfig.NetworkMode}}', OFFLINE])).stdout.trim()).toBe('none');
		// The CDN the mode 2 projects reference; the producer would fetch GSAP there if the vendored copy were missing.
		const probe = "fetch('https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js', { signal: AbortSignal.timeout(10000) }).then(() => process.exit(0), () => process.exit(3))";
		const exit = await run('docker', ['exec', OFFLINE, 'node', '-e', probe]).then(
			() => 0,
			(error: { code?: number }) => error.code
		);
		expect(exit).toBe(3);
	});

	for (const mode of [1, 2] as const) {
		for (const fixture of FIXTURE_NAMES[mode]) {
			const name = `mode${mode}-${fixture}`;
			it(`${name} renders whole to an MP4 with exactly the document's frames, not blank and moving`, async () => {
				const exported = fixtures.find((candidate) => candidate.name === name)!;
				const { stdout } = await run(
					'docker',
					['exec', '-e', `HYPERFRAMES_GSAP_VENDOR_DIR=${REMOTE}-gsap`, OFFLINE, 'node', '/tmp/cf-hyperframes-fixtures.mjs', `${REMOTE}/${name}`, String(exported.fps)],
					{ maxBuffer: 64 * 1024 * 1024 }
				);
				const { thumbs, ...result } = JSON.parse(stdout.trim().split('\n').at(-1)!) as RenderResult;
				const content = thumbs === undefined ? undefined : frameContent(new Uint8Array(Buffer.from(thumbs, 'base64')));
				console.info(`hyperframes render ${name}: ${JSON.stringify({ ...result, content })} (expected ${exported.frames} frames, ${exported.durationS} s)`);
				expect(result.ok, result.message).toBe(true);
				expect(result.streams).toContain('video:h264');
				expect([result.width, result.height]).toEqual([exported.width, exported.height]);
				expect(result.frames).toBe(exported.frames);
				expect(Math.abs(result.durationS! - exported.durationS)).toBeLessThanOrEqual(1 / exported.fps + 0.05);
				// The documents with sound (music, voice, a video with audio) keep it.
				if (exported.media) expect(result.streams).toContain('audio:aac');
				// What the frames show: one thumbnail per decoded frame, not blank, not frozen (for mode 2: its GSAP timeline ran).
				expect(content?.frames).toBe(exported.frames);
				expect(contentProblems(content!), JSON.stringify(content)).toEqual([]);
			});
		}
	}
});
