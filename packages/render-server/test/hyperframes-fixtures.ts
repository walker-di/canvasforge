/**
 * The HyperFrames fixtures of `bun run lint:hyperframes` (scripts/lint-hyperframes-fixtures.ts), exported
 * for a full `hyperframes render` (plan section 5: "`hyperframes render` succeeds on every exported fixture
 * (both modes)"): mode 1 (`exportFrameSourceProject`) of the `2d`, `media` and `studio` documents and mode 2
 * (`exportGsapProject`, the stub rasterizer) of the `editable`, `media` and `studio` ones
 * (packages/exporter-hyperframes/test/node-assets.ts), each written into a folder of its own with the frame
 * count a render must give.
 *
 * Mode 2 projects load GSAP from the pinned jsDelivr URL. Renders point the producer at the `gsap` package
 * the exporter's tests already install (`HYPERFRAMES_GSAP_VENDOR_DIR`, the same 3.15.0 as the URL), so no
 * render downloads anything and nothing GSAP is copied into a published artefact.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixedMeasurer, totalDurationMs } from '@canvasforge/core';
import { exportFrameSourceProject, exportGsapProject, GSAP_VERSION } from '@canvasforge/exporter-hyperframes';
import { editableFixtures, nodeFixtures, stubRasterizer } from '../../exporter-hyperframes/test/node-assets.js';

/** The `gsap` package's `dist` folder (version {@link GSAP_VERSION}), for `HYPERFRAMES_GSAP_VENDOR_DIR`. */
export const GSAP_VENDOR_DIR = fileURLToPath(new URL('../../exporter-hyperframes/node_modules/gsap/dist', import.meta.url));

/** One exported fixture project. */
export interface ExportedFixture {
	/** `mode1-<fixture>` or `mode2-<fixture>`. */
	name: string;
	mode: 1 | 2;
	/** The project folder (`index.html` and its files). */
	dir: string;
	fps: number;
	width: number;
	height: number;
	/** Frames a whole render must give: the document duration (sum of its scenes) at its frame rate. */
	frames: number;
	/** Seconds the document lasts. */
	durationS: number;
	/** Whether the project has video or audio, which the producer reads with FFmpeg / FFprobe. */
	media: boolean;
}

/** The fixture names per mode, as `lint:hyperframes` exports them. */
export const FIXTURE_NAMES = { 1: nodeFixtures().map((fixture) => fixture.name), 2: editableFixtures().map((fixture) => fixture.name) } as const;

/**
 * Export the fixtures (every one, or those `only` names, e.g. `mode2-editable`) into `root/<name>/`.
 * Deterministic: the same bytes on every run.
 */
export async function exportFixtures(root: string, only?: readonly string[]): Promise<ExportedFixture[]> {
	const runs = [
		...nodeFixtures().map((fixture) => ({ fixture, mode: 1 as const, project: () => exportFrameSourceProject(fixture.document, { assets: fixture.assets }) })),
		...editableFixtures().map((fixture) => ({
			fixture,
			mode: 2 as const,
			project: () => exportGsapProject(fixture.document, { assets: fixture.assets, measurer: createFixedMeasurer(), rasterize: stubRasterizer })
		}))
	];
	const out: ExportedFixture[] = [];
	for (const run of runs) {
		const name = `mode${run.mode}-${run.fixture.name}`;
		if (only && !only.includes(name)) continue;
		const dir = join(root, name);
		for (const [path, content] of await run.project()) {
			const file = join(dir, path);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, content);
		}
		const doc = run.fixture.document;
		const durationS = totalDurationMs(doc) / 1000;
		const media = Object.values(doc.assets).some((asset) => asset.kind === 'video' || asset.kind === 'audio');
		out.push({ name, mode: run.mode, dir, fps: doc.fps, width: doc.width, height: doc.height, frames: Math.round(durationS * doc.fps), durationS, media });
	}
	const vendored = (JSON.parse(readFileSync(join(GSAP_VENDOR_DIR, '..', 'package.json'), 'utf8')) as { version: string }).version;
	if (vendored !== GSAP_VERSION) throw new Error(`GSAP_VENDOR_DIR holds gsap ${vendored}, the exporter pins ${GSAP_VERSION}: bump the exporter's gsap devDependency with it`);
	return out;
}
