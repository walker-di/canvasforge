// Runs the Node samples of docs/guides (CF-504): what the guides quote must still work, not only type-check.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { applyMatrix, localMatrix, nodeBounds, parseDocument, RENDER_SIGNATURE_HEADER, resolveNodeState, resolveTemplate, sceneCameraRect, verifyRenderSignature, type CFDocument } from '@canvasforge/core';
import { addEffects, addWipeScene, animateCard, cardOpacityAt, describeFrame, pushIn } from '../src/animation.ts';
import { createDocument, editWithStore, loadDocument } from '../src/document.ts';
import { bundleRoundTrip, sceneToSvg } from '../src/exporting.ts';
import { addMusicBed, soundSchedule } from '../src/media.ts';
import { blurAndShadow, fromKonvaRect, tweenLikeAnimation } from '../src/migrating.ts';
import { addSpinningCube } from '../src/model3d.ts';
import { createWorkerJob } from '../src/server.ts';
import { annotate, readDuration, shotList } from '../src/storyboard.ts';
import { fillTemplate, makeTemplate } from '../src/templates.ts';

afterEach(() => {
	vi.unstubAllGlobals();
});

const valid = (doc: CFDocument) => {
	const result = parseDocument(doc);
	expect(result.ok ? [] : result.issues).toEqual([]);
};

const node = (doc: CFDocument, id: string) => doc.scenes.flatMap((scene) => scene.layers.flatMap((layer) => layer.children)).find((child) => child.id === id);

describe('document model guide', () => {
	test('the minimal document is valid and survives JSON', () => {
		const doc = createDocument();
		valid(doc);
		expect(loadDocument(JSON.stringify(doc))).toEqual(doc);
	});

	test('loadDocument refuses what is not a document', () => {
		expect(() => loadDocument('{"schemaVersion":"1.0","scenes":[]}')).toThrow(/not a CanvasForge document/u);
	});

	test('store edits are undoable and never touch the input', () => {
		const doc = createDocument();
		const { edited, undone, labels } = editWithStore(doc);
		valid(edited);
		expect(node(edited, 'card')).toMatchObject({ fill: '#e0533d', cornerRadius: 48 });
		expect(node(edited, 'badge')?.type).toBe('shape');
		expect(node(undone, 'badge')).toBeUndefined();
		expect(node(undone, 'card')).toMatchObject({ fill: '#e0533d' });
		expect(labels).toEqual(['set-props']);
		expect(node(doc, 'card')).toMatchObject({ fill: '#4f6bed' });
	});
});

describe('timeline and animation guide', () => {
	test('keyframes sample like the renderers do', () => {
		const doc = animateCard(createDocument());
		valid(doc);
		expect(cardOpacityAt(doc, 0)).toBe(0);
		expect(cardOpacityAt(doc, 300)).toBeCloseTo(0.5, 5);
		expect(cardOpacityAt(doc, 2000)).toBe(1);
	});

	test('a transition plays over the tail of the previous scene and keeps the total', () => {
		const doc = addWipeScene(createDocument());
		valid(doc);
		expect(describeFrame(doc, 2750)).toBe('scene 0 at 2750 ms + wipe 50 % (of 5000 ms)');
		expect(describeFrame(doc, 3500)).toBe('scene 1 at 500 ms (of 5000 ms)');
	});

	test('the camera preset pushes in over the scene and effects validate', () => {
		const doc = pushIn(createDocument());
		valid(doc);
		expect(sceneCameraRect(doc.scenes[0]!, 0)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
		expect(sceneCameraRect(doc.scenes[0]!, 3000).w).toBeCloseTo(0.8, 5);
		const effects = addEffects(createDocument());
		valid(effects);
		expect(node(effects, 'title')?.effects?.map((effect) => effect.phase)).toEqual(['in', 'loop', 'out']);
	});
});

describe('3D, media, storyboard and template guides', () => {
	test('the spinning cube is a valid model3d node', () => {
		const doc = addSpinningCube(createDocument());
		valid(doc);
		expect(node(doc, 'cube')).toMatchObject({ type: 'model3d', autoSpin: { axis: 'y', degPerSec: 90 } });
	});

	test('the music bed is scheduled with its fades', () => {
		const doc = addMusicBed(createDocument());
		valid(doc);
		expect(soundSchedule(doc)).toEqual(['music 0-3000 ms from 0 ms']);
	});

	test('storyboard notes, cut numbers, the shot list and duration input', () => {
		const doc = annotate(addWipeScene(createDocument()));
		valid(doc);
		const { markdown, timings } = shotList(doc);
		expect(timings).toEqual(['1: 3+00 The card slides up and the title fades in.', '2: 2+00 ']);
		expect(markdown).toContain('Soft whoosh');
		expect(readDuration('3+12', doc)).toBe(3400);
		expect(readDuration('1500ms', doc)).toBe(1500);
		expect(readDuration('soon', doc)).toBeNull();
	});

	test('a template shows its defaults and applies strict values', () => {
		const template = makeTemplate(createDocument());
		valid(template);
		expect(node(template, 'title')).toMatchObject({ text: '{{headline}}' });
		expect(node(resolveTemplate(template, {}), 'title')).toMatchObject({ text: 'Hello, CanvasForge' });
		const filled = fillTemplate(template);
		expect(node(filled, 'title')).toMatchObject({ text: 'Launch day' });
		expect(node(filled, 'card')).toMatchObject({ fill: '#e0533d' });
		expect(() => fillTemplate({ ...template, variables: { ...template.variables, accent: { type: 'text', default: '' } } })).toThrow();
	});
});

describe('exporting and migration guides', () => {
	test('SVG without a browser', async () => {
		const svg = await sceneToSvg(createDocument());
		expect(svg.startsWith('<svg')).toBe(true);
		expect(svg).toContain('#4f6bed');
	});

	test('a .cfz bundle round trip gives the same document', async () => {
		const doc = createDocument();
		expect(await bundleRoundTrip(doc, () => Promise.reject(new Error('no assets')))).toEqual(doc);
	});

	test('tween and filter equivalents are valid documents', () => {
		const tween = tweenLikeAnimation(createDocument());
		valid(tween);
		expect(node(tween, 'card')?.transform.rotation).toMatchObject({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 360, easing: 'ease_in_out' }] });
		const filtered = blurAndShadow(createDocument());
		valid(filtered);
		expect(node(filtered, 'card')?.filters?.map((filter) => filter.type)).toEqual(['blur', 'drop_shadow']);
	});

	test('a converted Konva Rect validates and sits where Konva draws it (top-left corner, rotated about it)', () => {
		const doc = createDocument();
		const rect = fromKonvaRect('konva-rect', { x: 100, y: 50, width: 200, height: 80, fill: '#ffb547' });
		const turned = fromKonvaRect('konva-turned', { x: 400, y: 300, width: 200, height: 80, rotation: 90 });
		const withRects: CFDocument = {
			...doc,
			scenes: [{ ...doc.scenes[0]!, layers: [{ ...doc.scenes[0]!.layers[0]!, children: [...doc.scenes[0]!.layers[0]!.children, rect, turned] }] }, ...doc.scenes.slice(1)]
		};
		valid(withRects);
		expect(nodeBounds(rect, 0, 3000)).toEqual({ x: 100, y: 50, width: 200, height: 80 });
		// Konva rotates clockwise about (x, y): the far end of the top edge goes straight down.
		const m = localMatrix(resolveNodeState(turned, 0, 3000), 200, 80);
		const corner = applyMatrix(m, 200, 0);
		expect(corner.x).toBeCloseTo(400, 9);
		expect(corner.y).toBeCloseTo(500, 9);
		const origin = applyMatrix(m, 0, 0);
		expect([origin.x, origin.y]).toEqual([400, 300]);
	});

	test('the Worker job request is signed so the Worker accepts it', async () => {
		const sent: Request[] = [];
		vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
			sent.push(new Request(input, init));
			return new Response(null, { status: 202 });
		});
		const response = await createWorkerJob({ RENDER_URL: 'https://render.example', RENDER_SHARED_SECRET: 'example-secret-do-not-use' }, 'demo-1', 'uploads/demo-1.cfz');
		expect(response.status).toBe(202);
		const request = sent[0]!;
		const body = await request.text();
		expect(JSON.parse(body)).toEqual({ jobId: 'demo-1', inputKey: 'uploads/demo-1.cfz', output: { kind: 'video', format: 'mp4', fps: 30 } });
		const verified = await verifyRenderSignature({ secret: 'example-secret-do-not-use', header: request.headers.get(RENDER_SIGNATURE_HEADER), method: 'POST', path: '/jobs', body });
		expect(verified.ok).toBe(true);
	});
});
