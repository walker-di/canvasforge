/**
 * The exported lint fixtures (both modes) against the HyperFrames producer's media preflight
 * (`ASSET_MEDIA_TYPE_MISMATCH` of `@hyperframes/producer` 0.9.107): it probes the file of every
 * `<audio>` element for an audio stream and of every `<video>` element for a moving picture, and
 * refuses the render before drawing a frame otherwise. Lint reads markup only, so a fixture whose
 * bytes contradict its asset metadata (a silent clip declared `hasAudio: true`) lints clean and
 * then fails `hyperframes render`; this checks the same thing in Node with mediabunny.
 */
import { createFixedMeasurer } from '@canvasforge/core';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { exportFrameSourceProject, exportEditableProject, type HyperFramesProject } from '../src/index.js';
import { editableFixtures, nodeFixtures, stubRasterizer } from './node-assets.js';

/** `[tag, src]` of every `<audio>` / `<video>` element with a project-relative `src`, in every HTML file. */
function mediaElements(project: HyperFramesProject): [tag: 'audio' | 'video', src: string][] {
	const out: [tag: 'audio' | 'video', src: string][] = [];
	for (const [path, content] of project) {
		if (!path.endsWith('.html') || typeof content !== 'string') continue;
		for (const match of content.matchAll(/<(audio|video)\b[^>]*?\ssrc="([^"]+)"/gu)) {
			if (!/^[a-z]+:/u.test(match[2]!)) out.push([match[1] as 'audio' | 'video', match[2]!]);
		}
	}
	return out;
}

/** The tracks the file has, as the producer's probe sees them (audio stream, video stream). */
async function tracks(bytes: Uint8Array): Promise<{ audio: boolean; video: boolean }> {
	const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
	return { audio: (await input.getPrimaryAudioTrack()) !== null, video: (await input.getPrimaryVideoTrack()) !== null };
}

const runs = [
	...nodeFixtures().map((fixture) => ({ name: `mode1-${fixture.name}`, project: () => exportFrameSourceProject(fixture.document, { assets: fixture.assets }) })),
	...editableFixtures().map((fixture) => ({
		name: `mode2-${fixture.name}`,
		project: () => exportEditableProject(fixture.document, { assets: fixture.assets, measurer: createFixedMeasurer(), rasterize: stubRasterizer, rasterMaxFrames: 30 })
	}))
];

describe('exported fixtures: media elements point at files of their kind (producer preflight)', () => {
	for (const run of runs) {
		it(`${run.name}: every <audio> file has an audio stream, every <video> file a video stream`, async () => {
			const project = await run.project();
			const mismatches: string[] = [];
			for (const [tag, src] of mediaElements(project)) {
				const bytes = project.get(src);
				expect(bytes, `${tag} ${src} is in the project`).toBeInstanceOf(Uint8Array);
				const found = await tracks(bytes as Uint8Array);
				if (tag === 'audio' ? !found.audio : !found.video) mismatches.push(`<${tag}> ${src}`);
			}
			expect(mismatches).toEqual([]);
		}, 30_000);
	}
});
