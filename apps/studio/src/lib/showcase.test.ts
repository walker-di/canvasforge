/**
 * CF-503: the six-cut showcase the Studio opens is a valid document whose cuts
 * each show one area of the engine, play in with a transition of their own and
 * carry complete storyboard notes.
 */
import { CAMERA_ANGLES, CAMERA_MOVE_TYPES, SHOT_SIZES } from '@canvasforge/core';
import { cameraKeyframes, cameraPresetForMove, cameraPresetKeyframes, effectIssues, parseDocument, proceduralPrimitives, resolveAudioSchedule, sceneCameraRect, totalDurationMs, type Node, type ProceduralNode } from '@canvasforge/editor';
import { describe, expect, it } from 'vitest';
import { DEMO_AUDIO_ASSET, DEMO_MODEL_ASSET, DEMO_VIDEO_ASSET } from './demo.js';
import { SHOWCASE_CUT_MS, SHOWCASE_ICON_ASSET, SHOWCASE_ID, SHOWCASE_SCENES, showcaseDocument } from './showcase.js';

const document = showcaseDocument({ regular: 'inter-400.woff', bold: 'inter-700.woff' });

function nodes(sceneId: string): Node[] {
	const all: Node[] = [];
	const walk = (list: readonly Node[]): void => {
		for (const node of list) {
			all.push(node);
			if (node.type === 'group') walk(node.children);
		}
	};
	for (const layer of document.scenes.find((scene) => scene.id === sceneId)!.layers) walk(layer.children);
	return all;
}

/** WCAG relative luminance of `#rrggbb`. */
function luminance(color: string): number {
	const channel = (offset: number): number => {
		const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

describe('Studio showcase (CF-503)', () => {
	it('is a valid document of six 4 s cuts, 24 s at 1280 x 720 and 30 fps', () => {
		const parsed = parseDocument(JSON.parse(JSON.stringify(document)));
		expect(parsed.ok ? [] : parsed.issues).toEqual([]);
		expect(document.id).toBe(SHOWCASE_ID);
		expect(document.scenes.map((scene) => scene.id)).toEqual([...SHOWCASE_SCENES]);
		expect(document.scenes.every((scene) => scene.durationMs === SHOWCASE_CUT_MS)).toBe(true);
		expect(totalDurationMs(document)).toBe(24000);
		expect([document.width, document.height, document.fps]).toEqual([1280, 720, 30]);
	});

	it('plays every cut after the first in with a different transition', () => {
		expect(document.scenes[0]!.transitionIn).toBeUndefined();
		const kinds = document.scenes.slice(1).map((scene) => scene.transitionIn?.kind);
		expect(kinds).toEqual(['slide', 'iris', 'cube3d', 'glitch', 'flip3d']);
		expect(new Set(kinds).size).toBe(document.scenes.length - 1);
		// Every one plays (none is a cut or 0 ms long), as the storyboard views list them.
		for (const scene of document.scenes.slice(1)) expect(scene.transitionIn && 'durationMs' in scene.transitionIn && scene.transitionIn.durationMs, scene.id).toBeGreaterThan(0);
	});

	it('moves the edge of slide and iris transitions between backgrounds that clearly differ', () => {
		for (const [index, scene] of document.scenes.entries()) {
			const kind = scene.transitionIn?.kind;
			if (kind !== 'slide' && kind !== 'wipe' && kind !== 'iris') continue;
			const [a, b] = [luminance(document.scenes[index - 1]!.background!), luminance(scene.background!)].sort((x, y) => y - x) as [number, number];
			expect((a + 0.05) / (b + 0.05), scene.id).toBeGreaterThanOrEqual(2);
		}
	});

	it('gives every cut complete storyboard notes: cut number, shot, camera, action, dialogue, sound, telop, reuse and UX', () => {
		for (const [index, scene] of document.scenes.entries()) {
			const notes = scene.storyboard!;
			expect(notes.cutNumber, scene.id).toBe(String(index + 1));
			expect(SHOT_SIZES, scene.id).toContain(notes.shotSize);
			expect(CAMERA_ANGLES, scene.id).toContain(notes.cameraAngle);
			expect(CAMERA_MOVE_TYPES, scene.id).toContain(notes.cameraMove);
			for (const field of ['action', 'dialogue', 'sound', 'telop'] as const) expect(notes[field].trim().length, `${scene.id} ${field}`).toBeGreaterThan(0);
			expect(notes.reuse, scene.id).toBe(false);
			expect(notes.ux?.stage, scene.id).toBeTruthy();
			expect(notes.ux?.emotion, scene.id).toBeTruthy();
			expect(notes.ux?.touchpoint, scene.id).toBeTruthy();
		}
		expect(new Set(document.scenes.map((scene) => scene.storyboard!.telop)).size).toBe(6);
	});

	it('plays the camera move its notes name: a matching CF-309 preset over the cut, and no camera on a static cut', () => {
		for (const scene of document.scenes) {
			const preset = cameraPresetForMove(scene.storyboard!.cameraMove);
			const keyframes = cameraKeyframes(scene);
			if (preset === null) {
				expect(scene.camera, scene.id).toBeUndefined();
				continue;
			}
			expect(keyframes, scene.id).toHaveLength(2);
			const scale = Math.min(keyframes[0]!.value.w, keyframes[1]!.value.w);
			expect(keyframes, scene.id).toEqual(cameraPresetKeyframes(preset, SHOWCASE_CUT_MS, { scale }));
		}
	});

	it('keeps every particle whole inside its node over the cut (no flat edge where the box clips them)', () => {
		const particles = document.scenes.flatMap((scene) => scene.layers.flatMap((layer) => layer.children)).filter((node): node is ProceduralNode => node.type === 'procedural' && node.preset === 'particles');
		expect(particles.length).toBeGreaterThan(0);
		for (const node of particles) {
			for (let ms = 0; ms <= SHOWCASE_CUT_MS; ms += 50) {
				for (const primitive of proceduralPrimitives(node, ms).primitives) {
					if (primitive.kind !== 'circle') continue;
					const inside = primitive.x - primitive.r >= 0 && primitive.y - primitive.r >= 0 && primitive.x + primitive.r <= node.width && primitive.y + primitive.r <= node.height;
					expect(inside, `${node.id} at ${ms} ms: circle at ${primitive.x.toFixed(1)}, ${primitive.y.toFixed(1)}`).toBe(true);
				}
			}
		}
	});

	it('C1 cover + vectors: a template title, a colour binding, an SVG drawn as vectors and a vector path', () => {
		const cover = nodes('cover');
		expect(cover.find((node) => node.id === 'cover-title')).toMatchObject({ type: 'text', text: '{{headline}}' });
		expect(cover.find((node) => node.id === 'cover-sun')).toMatchObject({ colorVars: { fill: 'accent' } });
		expect(cover.find((node) => node.type === 'svg')).toMatchObject({ assetId: SHOWCASE_ICON_ASSET, mode: 'vector' });
		expect(cover.some((node) => node.type === 'path')).toBe(true);
		expect(Object.keys(document.variables ?? {}).sort()).toEqual(['accent', 'headline', 'photo']);
		const subtitle = cover.find((node) => node.id === 'cover-subtitle');
		expect(subtitle?.type === 'text' && subtitle.runs.map((run) => subtitle.text.slice(run.start, run.end))).toEqual(['design', 'video']);
	});

	it('C2 video + filters: the looping clip, a chroma key, blur / colour / shadow filters and a mask', () => {
		const media = nodes('media');
		expect(media.find((node) => node.type === 'video')).toMatchObject({ assetId: DEMO_VIDEO_ASSET, loop: true, muted: true });
		const filters = new Set(media.flatMap((node) => (node.filters ?? []).map((filter) => filter.type)));
		expect(filters).toEqual(new Set(['drop_shadow', 'chroma_key', 'blur', 'color']));
		expect(media.find((node) => node.mask !== undefined)).toMatchObject({ assetId: { var: 'photo' }, mask: { nodeId: 'media-star' } });
	});

	it('C3 data-viz + procedural: a chart, particles and a spectrum with in, loop and out effects', () => {
		const procedural = nodes('data').filter((node) => node.type === 'procedural');
		expect(procedural.map((node) => node.type === 'procedural' && node.preset)).toEqual(['bar-chart', 'particles', 'spectrum']);
		expect(new Set(procedural.flatMap((node) => (node.effects ?? []).map((effect) => effect.phase)))).toEqual(new Set(['in', 'loop', 'out']));
	});

	it('C4 3D: primitives and the animated glTF between 2D cards', () => {
		const depth = nodes('depth');
		const models = depth.filter((node) => node.type === 'model3d');
		expect(models.map((node) => node.type === 'model3d' && (node.source.kind === 'primitive' ? node.source.shape : node.source.assetId))).toEqual(['torus', 'crystal', DEMO_MODEL_ASSET]);
		expect(depth.map((node) => node.type).indexOf('model3d')).toBeGreaterThan(depth.map((node) => node.type).indexOf('shape'));
	});

	it('C5 kinetic type + tracks: words on staggered clip windows with keyframes and effects', () => {
		const words = nodes('type').filter((node) => node.type === 'text' && node.clip !== undefined);
		expect(words.map((node) => node.type === 'text' && node.text)).toEqual(['Design.', 'Animate.', 'Export.']);
		expect(words.map((node) => node.clip!.startMs)).toEqual([0, 900, 1800]);
		for (const word of words) {
			expect(JSON.stringify(word.transform), word.id).toContain('"keyframes"');
			expect(word.effects?.length, word.id).toBe(1);
		}
	});

	it('C6 storyboard + HyperFrames: a card per cut and a scene camera push-in', () => {
		const board = nodes('storyboard');
		expect(board.filter((node) => node.id.startsWith('storyboard-card-'))).toHaveLength(6);
		expect(board.some((node) => node.type === 'text' && node.text.includes('HyperFrames'))).toBe(true);
		const scene = document.scenes.at(-1)!;
		expect(sceneCameraRect(scene, 0)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
		expect(sceneCameraRect(scene, scene.durationMs).w).toBeCloseTo(0.92, 6);
	});

	it('plays the music bed under all six cuts, every effect is valid and every asset is used', () => {
		expect(resolveAudioSchedule(document).map((event) => [event.assetId, event.startMs, event.endMs])).toEqual([[DEMO_AUDIO_ASSET, 0, 24000]]);
		for (const id of SHOWCASE_SCENES) for (const node of nodes(id)) for (const effect of node.effects ?? []) expect(effectIssues(effect), `${node.id} ${effect.preset}`).toEqual([]);
		const text = JSON.stringify(document.scenes) + JSON.stringify(document.audioTracks) + JSON.stringify(document.fonts) + JSON.stringify(document.variables);
		for (const id of Object.keys(document.assets)) expect(text, id).toContain(`"${id}"`);
	});
});
