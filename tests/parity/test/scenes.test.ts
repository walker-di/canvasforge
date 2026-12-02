// The golden scenes of fixtures/parity (CF-407): 20 valid, self-contained documents on the 30 fps grid,
// covering what the plan lists, packed deterministically into bundles the render server accepts.
import {
	EFFECT_PHASE_PRESETS,
	EFFECT_PRESETS,
	MODEL3D_PRIMITIVES,
	TRANSITION_DIRECTIONS,
	evalEffects,
	frameToMs,
	parseDocument,
	resolveFrame,
	resolveTimeline,
	templateVariableUses,
	totalDurationMs,
	unpackBundle,
	type CFDocument,
	type Node
} from '@canvasforge/core';
import { stillFrame } from '../../../packages/render-server/src/render.js';
import { describe, expect, it } from 'vitest';
import { IMAGE_GATE, PARITY_ASSET_SOURCES, PARITY_FPS, PARITY_SCENES, PARITY_VIDEO_CHECKS, VIDEO_GATE, frameStem, isKnownDifference } from '../../../fixtures/parity/scenes.js';
import { sceneBundle, sourceBytes } from '../assets.js';
import { stillTarget } from '../server.js';

function nodes(doc: CFDocument): Node[] {
	const out: Node[] = [];
	const visit = (list: readonly Node[]): void => {
		for (const node of list) {
			out.push(node);
			if (node.type === 'group') visit(node.children);
		}
	};
	for (const scene of doc.scenes) for (const layer of scene.layers) visit(layer.children);
	return out;
}

describe('parity golden scenes', () => {
	it('are 20 uniquely named, valid documents with gates and reasons', () => {
		expect(PARITY_SCENES).toHaveLength(20);
		expect(new Set(PARITY_SCENES.map((scene) => scene.name)).size).toBe(20);
		for (const scene of PARITY_SCENES) {
			expect(scene.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
			const parsed = parseDocument(scene.document);
			expect(parsed.ok, `${scene.name}: ${JSON.stringify(parsed.ok ? '' : parsed.issues)}`).toBe(true);
			expect(scene.document.width % 2).toBe(0);
			expect(scene.document.height % 2).toBe(0);
			expect([IMAGE_GATE, VIDEO_GATE]).toContain(scene.gate);
			if (scene.gate !== IMAGE_GATE) expect(scene.gateReason, scene.name).toBeTruthy();
			if (scene.known) expect(scene.known.reason.length, scene.name).toBeGreaterThan(20);
		}
	});

	it('list frames on the 30 fps grid inside the document, which the server draws at the same instant', () => {
		for (const scene of PARITY_SCENES) {
			expect(scene.frames.length).toBeGreaterThan(0);
			const total = totalDurationMs(scene.document);
			for (const ms of scene.frames) {
				const frame = Math.round((ms * PARITY_FPS) / 1000);
				expect(frameToMs(frame, PARITY_FPS), `${scene.name} @ ${ms}`).toBe(ms);
				expect(ms).toBeLessThan(total);
				// The server's still: the scene the time falls in, then render-server's frame choice.
				const { sceneId, atMs } = stillTarget(scene.document, ms);
				let start = 0;
				for (const candidate of scene.document.scenes) {
					if (candidate.id === sceneId) break;
					start += candidate.durationMs;
				}
				const duration = scene.document.scenes.find((candidate) => candidate.id === sceneId)!.durationMs;
				expect(atMs).toBeLessThan(duration);
				expect(stillFrame(start, start + duration, atMs, PARITY_FPS)).toBe(frame);
			}
		}
		expect(frameStem('a', 700)).toBe('a@00700');
	});

	it('cover every drawn node type, shape kind, transition kind, filter type, blend mode and procedural preset', () => {
		const all = PARITY_SCENES.flatMap((scene) => nodes(scene.document));
		expect(new Set(all.map((node) => node.type))).toEqual(new Set(['shape', 'path', 'text', 'image', 'svg', 'video', 'model3d', 'procedural', 'group']));
		expect(new Set(all.filter((node) => node.type === 'shape').map((node) => (node as { shape: string }).shape))).toEqual(new Set(['rect', 'ellipse', 'polygon', 'star']));
		const transitions = PARITY_SCENES.flatMap((scene) => scene.document.scenes.map((s) => s.transitionIn?.kind).filter(Boolean));
		expect(new Set(transitions)).toEqual(new Set(['crossfade', 'slide', 'wipe', 'zoom', 'iris', 'glitch', 'fade_color', 'cut', 'cube3d', 'flip3d', 'door3d']));
		expect(new Set(all.flatMap((node) => (node.filters ?? []).map((filter) => filter.type)))).toEqual(new Set(['blur', 'color', 'color_matrix', 'drop_shadow', 'chroma_key']));
		expect(new Set(all.map((node) => node.blendMode).filter(Boolean))).toEqual(new Set(['multiply', 'screen', 'add', 'overlay']));
		expect(new Set(all.filter((node) => node.type === 'procedural').map((node) => (node as { preset: string }).preset))).toEqual(new Set(['bar-chart', 'particles', 'spectrum']));
		expect(all.some((node) => node.mask?.inverse)).toBe(true);
		expect(all.some((node) => node.type === 'text' && node.runs.some((run) => run.style.fontFamily === 'Noto Sans JP'))).toBe(true);
		expect(PARITY_SCENES.some((scene) => scene.document.scenes.some((s) => s.camera))).toBe(true);
		// Only the scene that decodes a lossy video asset uses the video gate.
		expect(PARITY_SCENES.filter((scene) => scene.gate === VIDEO_GATE).map((scene) => scene.name)).toEqual(['video']);
	});

	it('draw every effect preset in every phase core draws it, and a typewriter text part-way typed at a compared frame', () => {
		const pairs = new Set<string>();
		let partlyTyped = 0;
		for (const scene of PARITY_SCENES) {
			const segments = resolveTimeline(scene.document);
			for (const segment of segments) {
				for (const layer of segment.scene.layers) {
					for (const node of nodes({ ...scene.document, scenes: [{ ...segment.scene, layers: [layer] }] })) {
						for (const effect of node.effects ?? []) pairs.add(`${effect.phase}:${effect.preset}`);
						if (node.type !== 'text' || !node.effects?.some((effect) => effect.preset === 'typewriter')) continue;
						for (const ms of scene.frames) {
							if (ms < segment.startMs || ms >= segment.endMs) continue;
							const shown = evalEffects(node, ms - segment.startMs, segment.durationMs).visibleChars;
							if (shown !== undefined && shown > 0 && shown < node.text.length) partlyTyped++;
						}
					}
				}
			}
		}
		const wanted = Object.entries(EFFECT_PHASE_PRESETS).flatMap(([phase, presets]) => presets.map((preset) => `${phase}:${preset}`));
		expect([...pairs].sort()).toEqual(wanted.sort());
		expect(new Set([...pairs].map((pair) => pair.split(':')[1]))).toEqual(new Set(EFFECT_PRESETS));
		expect(partlyTyped).toBeGreaterThanOrEqual(2);
	});

	it('draw every transition direction, and every timed 2D transition mid-way and near its end', () => {
		const directions = new Set<string>();
		const progress = new Map<string, number[]>();
		for (const scene of PARITY_SCENES) {
			for (const s of scene.document.scenes) if (s.transitionIn && 'direction' in s.transitionIn) directions.add(s.transitionIn.direction);
			for (const ms of scene.frames) {
				const transition = resolveFrame(scene.document, ms).transition;
				if (!transition) continue;
				const key = `${scene.name}:${transition.toSceneIndex}:${transition.transition.kind}`;
				progress.set(key, [...(progress.get(key) ?? []), transition.progress]);
			}
		}
		expect(new Set(directions)).toEqual(new Set(TRANSITION_DIRECTIONS));
		const kinds = new Map<string, number[]>();
		for (const [key, values] of progress) {
			const kind = key.split(':')[2]!;
			kinds.set(kind, [...(kinds.get(kind) ?? []), ...values]);
		}
		// Eased progress (core resolveFrame).
		for (const kind of ['crossfade', 'slide', 'wipe', 'zoom', 'iris', 'glitch']) {
			const values = kinds.get(kind) ?? [];
			expect(values.some((p) => p >= 0.25 && p <= 0.75), `${kind} mid-way: ${values.join(', ')}`).toBe(true);
			expect(values.some((p) => p > 0.75 && p < 1), `${kind} near the end: ${values.join(', ')}`).toBe(true);
		}
		// fade_color and the 3D kinds: a third and two thirds in (linear).
		for (const kind of ['fade_color', 'cube3d', 'flip3d', 'door3d']) expect(new Set((kinds.get(kind) ?? []).map((p) => p.toFixed(3))).size, kind).toBeGreaterThanOrEqual(2);
	});

	it('draw all model3d primitives, template variables of every type with their defaults, and a guide layer with content', () => {
		const all = PARITY_SCENES.flatMap((scene) => nodes(scene.document));
		const primitives = all.flatMap((node) => (node.type === 'model3d' && node.source.kind === 'primitive' ? [node.source.shape] : []));
		expect(new Set(primitives)).toEqual(new Set(MODEL3D_PRIMITIVES));
		const used = { text: 0, image: 0, color: 0 };
		for (const scene of PARITY_SCENES) {
			for (const [name, uses] of templateVariableUses(scene.document)) {
				const declared = scene.document.variables[name];
				expect(declared, `${scene.name}: ${name} is declared`).toBeDefined();
				if (uses.text) used.text++;
				if (uses.image) used.image++;
				if (uses.color) used.color++;
			}
		}
		expect(used).toEqual({ text: expect.any(Number), image: expect.any(Number), color: expect.any(Number) });
		expect(Math.min(used.text, used.image, used.color)).toBeGreaterThan(0);
		// A colour binding whose literal is stale, so a side that ignored the binding would draw another colour.
		const stale = PARITY_SCENES.flatMap((scene) =>
			nodes(scene.document).filter((node) => (node.type === 'shape' || node.type === 'path') && node.colorVars?.fill !== undefined && node.fill !== scene.document.variables[node.colorVars.fill]?.default)
		);
		expect(stale.length).toBeGreaterThan(0);
		const guides = PARITY_SCENES.flatMap((scene) => scene.document.scenes.flatMap((s) => s.layers.filter((layer) => layer.role === 'guide' && layer.visible && layer.children.length > 0)));
		expect(guides.length).toBeGreaterThan(0);
	});

	it('draw a video with an alpha channel (the server-only libvpx decode path) over a background', () => {
		// WebM `AlphaMode` element (0x53C0) set to 1: the track carries a second, alpha VP8/VP9 stream in BlockAdditions.
		const ALPHA_MODE_1 = Buffer.from([0x53, 0xc0, 0x81, 0x01]);
		const alpha = PARITY_SCENES.flatMap((scene) =>
			nodes(scene.document)
				.filter((node) => node.type === 'video')
				.map((node) => scene.document.assets[(node as { assetId: string }).assetId]!)
				.filter((asset) => {
					const source = PARITY_ASSET_SOURCES[asset.id];
					return source !== undefined && Buffer.from(sourceBytes(source)).includes(ALPHA_MODE_1);
				})
				.map((asset) => `${scene.name}/${asset.id}`)
		);
		expect(alpha.length).toBeGreaterThan(0);
	});

	it('encoded video checks name scenes and frames of the list', () => {
		for (const check of PARITY_VIDEO_CHECKS) {
			const scene = PARITY_SCENES.find((candidate) => candidate.name === check.scene);
			expect(scene).toBeDefined();
			// Every frame is also a server still: the compare step's codec-floor row scores that still against the MP4 frame.
			for (const ms of check.frames) expect(scene!.frames).toContain(ms);
			expect(isKnownDifference(scene!, check.frames[0]!)).toBe(false);
			// Scored on the codec's own planes (VIDEO_GATE in fixtures/parity/scenes.ts): the RGB-plane SSIM of 4:2:0 frames
			// sits below the gate even for a bit-exact renderer.
			expect(check.ssimDomain).toBe('yuv420p');
			expect([scene!.document.width % 2, scene!.document.height % 2], 'yuv420p needs even sizes').toEqual([0, 0]);
		}
	});

	it('pack into self-contained bundles, byte-identical on a second pack', { timeout: 60_000 }, async () => {
		for (const scene of PARITY_SCENES) {
			const bundle = await sceneBundle(scene);
			expect(Buffer.compare(Buffer.from(bundle), Buffer.from(await sceneBundle(scene))), scene.name).toBe(0);
			const { document } = await unpackBundle(bundle);
			for (const asset of Object.values(document.assets)) expect(asset.src.startsWith('asset:assets/'), `${scene.name}/${asset.id}`).toBe(true);
		}
	});
});
