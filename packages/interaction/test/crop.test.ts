import { createStore, findNode, placeImage, type CFDocument, type ImageNode, type NormRect, type Rect, type VideoNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	CROP_LABEL,
	cropBlocker,
	cropFrameOf,
	cropFromExtent,
	cropLayout,
	cropSourceSize,
	nudgeCrop,
	panCrop,
	resetCrop,
	scaleCrop,
	tidyCrop,
	writeCrop,
	type CropFit,
	type CropFrame
} from '../src/index.js';
import { group, layer, rect, scene, single, t, doc as makeDoc } from './helpers.js';

function frame(fit: CropFit, crop?: NormRect, source = { width: 200, height: 100 }, width = 100, height = 100): CropFrame {
	return { width, height, source, fit, crop };
}

function image(id: string, extra: Partial<ImageNode> = {}): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: t(), opacity: 1, assetId: 'photo', width: 100, height: 100, fit: 'cover', ...extra };
}

function video(id: string, extra: Partial<VideoNode> = {}): VideoNode {
	return {
		id,
		type: 'video',
		visible: true,
		locked: false,
		transform: t(),
		opacity: 1,
		assetId: 'clip',
		width: 100,
		height: 100,
		trimInMs: 0,
		playbackRate: 1,
		loop: false,
		volume: 1,
		muted: false,
		...extra
	};
}

function withAssets(document: CFDocument, photo: { width?: number; height?: number } = { width: 200, height: 400 }): CFDocument {
	return {
		...document,
		assets: {
			photo: { id: 'photo', kind: 'image', src: 'asset:photo.png', mime: 'image/png', ...photo },
			clip: { id: 'clip', kind: 'video', src: 'asset:clip.mp4', mime: 'video/mp4', width: 400, height: 200 }
		}
	};
}

function expectRect(actual: Rect, expected: Rect, digits = 9): void {
	expect(actual.x).toBeCloseTo(expected.x, digits);
	expect(actual.y).toBeCloseTo(expected.y, digits);
	expect(actual.width).toBeCloseTo(expected.width, digits);
	expect(actual.height).toBeCloseTo(expected.height, digits);
}

function expectCrop(actual: NormRect, expected: NormRect, digits = 9): void {
	expect(actual.x).toBeCloseTo(expected.x, digits);
	expect(actual.y).toBeCloseTo(expected.y, digits);
	expect(actual.w).toBeCloseTo(expected.w, digits);
	expect(actual.h).toBeCloseTo(expected.h, digits);
}

/** Where `placeImage` draws the whole source for `crop` (the renderer's maths, recomputed independently). */
function rendererExtent(f: CropFrame, crop: NormRect | undefined): Rect {
	const { frame: region, dest } = placeImage(f.source.width, f.source.height, f.width, f.height, f.fit, crop);
	const sx = dest.width / region.width;
	const sy = dest.height / region.height;
	return { x: dest.x - region.x * sx, y: dest.y - region.y * sy, width: f.source.width * sx, height: f.source.height * sy };
}

describe('cropLayout (source extent, consistent with placeImage)', () => {
	it('fill: the region is stretched over the box', () => {
		expect(cropLayout(frame('fill'))).toEqual({ window: { x: 0, y: 0, width: 100, height: 100 }, extent: { x: 0, y: 0, width: 100, height: 100 } });
		const cropped = cropLayout(frame('fill', { x: 0.5, y: 0, w: 0.5, h: 1 }));
		expect(cropped.extent).toEqual({ x: -100, y: 0, width: 200, height: 100 });
	});

	it('contain: the window is the letterboxed region, the extent continues it', () => {
		expect(cropLayout(frame('contain'))).toEqual({ window: { x: 0, y: 25, width: 100, height: 50 }, extent: { x: 0, y: 25, width: 100, height: 50 } });
		// A square crop of the right half: drawn 100 x 100, the whole source 200 x 100 to its left.
		const half = cropLayout(frame('contain', { x: 0.5, y: 0, w: 0.5, h: 1 }));
		expect(half.window).toEqual({ x: 0, y: 0, width: 100, height: 100 });
		expect(half.extent).toEqual({ x: -100, y: 0, width: 200, height: 100 });
	});

	it('cover: the source covers the box and is centred, also inside a crop whose aspect differs from the box', () => {
		expect(cropLayout(frame('cover')).extent).toEqual({ x: -50, y: 0, width: 200, height: 100 });
		expect(cropLayout(frame('cover', { x: 0, y: 0, w: 0.5, h: 1 })).extent).toEqual({ x: 0, y: 0, width: 200, height: 100 });
		// 160 x 100 crop at x 20: cover narrows it to the centred 100 x 100, the same as no crop.
		expect(cropLayout(frame('cover', { x: 0.1, y: 0, w: 0.8, h: 1 })).extent).toEqual({ x: -50, y: 0, width: 200, height: 100 });
		// Tall source in a wide box: centred vertically.
		expect(cropLayout(frame('cover', undefined, { width: 100, height: 400 }, 200, 100)).extent).toEqual({ x: 0, y: -350, width: 200, height: 800 });
	});

	it('matches the renderer placement for every fit and a range of crops', () => {
		const crops: (NormRect | undefined)[] = [undefined, { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, { x: 0, y: 0.5, w: 1, h: 0.5 }, { x: 0.3, y: 0, w: 0.2, h: 1 }];
		for (const fit of ['fill', 'contain', 'cover'] as const) {
			for (const crop of crops) {
				const f = frame(fit, crop, { width: 640, height: 360 }, 300, 180);
				expectRect(cropLayout(f).extent, rendererExtent(f, crop));
			}
		}
	});

	it('gives empty rects for degenerate sizes', () => {
		expect(cropLayout(frame('cover', undefined, { width: 0, height: 100 })).extent.width).toBe(0);
		expect(cropLayout(frame('fill', undefined, undefined, 0, 100)).window.width).toBe(0);
	});
});

describe('cropFromExtent round-trips through placeImage', () => {
	it('reproduces the extent for every fit (cover: the written crop is the visible region)', () => {
		const crops: (NormRect | undefined)[] = [undefined, { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }];
		for (const fit of ['fill', 'contain', 'cover'] as const) {
			for (const crop of crops) {
				const f = frame(fit, crop, { width: 640, height: 360 }, 300, 180);
				const { window, extent } = cropLayout(f);
				const next = cropFromExtent(window, extent);
				expectRect(rendererExtent(f, next), extent);
			}
		}
	});

	it('every pan and scale result round-trips (the dragged extent is what the renderer draws)', () => {
		for (const fit of ['fill', 'contain', 'cover'] as const) {
			const f = frame(fit, { x: 0.2, y: 0.1, w: 0.5, h: 0.6 }, { width: 640, height: 480 }, 320, 200);
			for (const delta of [{ x: 13, y: -7 }, { x: -500, y: 400 }]) {
				const result = panCrop(f, delta);
				expectRect(rendererExtent(f, result.crop), result.extent);
			}
			for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
				for (const fromCenter of [false, true]) {
					const result = scaleCrop(f, corner, { x: 400, y: -90 }, { fromCenter });
					expectRect(rendererExtent(f, result.crop), result.extent);
				}
			}
		}
	});
});

describe('panCrop', () => {
	it('moves the image under the frame and clamps it so the frame stays on the source', () => {
		const cover = frame('cover');
		expectCrop(panCrop(cover, { x: 30, y: 0 }).crop, { x: 0.1, y: 0, w: 0.5, h: 1 });
		expectCrop(panCrop(cover, { x: 80, y: 0 }).crop, { x: 0, y: 0, w: 0.5, h: 1 });
		expectCrop(panCrop(cover, { x: -80, y: 0 }).crop, { x: 0.5, y: 0, w: 0.5, h: 1 });
		// The source is exactly as tall as the box: no vertical travel.
		expectCrop(panCrop(cover, { x: 0, y: 10 }).crop, { x: 0.25, y: 0, w: 0.5, h: 1 });
	});

	it('pans a cropped contain image inside its letterbox and keeps its size', () => {
		const contain = frame('contain', { x: 0.25, y: 0, w: 0.5, h: 1 });
		const { crop, extent } = panCrop(contain, { x: 20, y: 0 });
		expectCrop(crop, { x: 0.15, y: 0, w: 0.5, h: 1 });
		expect(extent.width).toBeCloseTo(200, 9);
	});

	it('cannot pan an uncropped fill or contain image (the frame already shows the whole source)', () => {
		expectCrop(panCrop(frame('fill'), { x: 30, y: 30 }).crop, { x: 0, y: 0, w: 1, h: 1 });
		expectCrop(panCrop(frame('contain'), { x: -30, y: 12 }).crop, { x: 0, y: 0, w: 1, h: 1 });
	});
});

describe('scaleCrop', () => {
	const cover = frame('cover');

	it('scales from the opposite corner, keeping the source aspect ratio', () => {
		// Extent (-50, 0) 200 x 100; the se corner (150, 100) dragged to (250, 150): factor 1.5.
		const { crop, extent } = scaleCrop(cover, 'se', { x: 250, y: 150 });
		expectRect(extent, { x: -50, y: 0, width: 300, height: 150 });
		expectCrop(crop, { x: 1 / 6, y: 0, w: 1 / 3, h: 2 / 3 });
		expect(extent.width / extent.height).toBeCloseTo(2, 9);
		// The pointer off the diagonal is projected onto it.
		expectRect(scaleCrop(cover, 'se', { x: 270, y: 110 }).extent, extent);
	});

	it('scales from the centre with fromCenter (Alt)', () => {
		const { crop, extent } = scaleCrop(cover, 'se', { x: 200, y: 125 }, { fromCenter: true });
		expectRect(extent, { x: -100, y: -25, width: 300, height: 150 });
		expectCrop(crop, { x: 1 / 3, y: 1 / 6, w: 1 / 3, h: 2 / 3 });
	});

	it('works from every corner', () => {
		// nw corner (-50, 0) pulled out to (-250, -100): anchor se (150, 100), factor 2.
		expectRect(scaleCrop(cover, 'nw', { x: -250, y: -100 }).extent, { x: -250, y: -100, width: 400, height: 200 });
		expectRect(scaleCrop(cover, 'ne', { x: 350, y: -100 }).extent, { x: -50, y: -100, width: 400, height: 200 });
		expectRect(scaleCrop(cover, 'sw', { x: -250, y: 200 }).extent, { x: -250, y: 0, width: 400, height: 200 });
	});

	it('never makes the crop larger than the source: the frame stays covered (cover, fill, contain)', () => {
		// Shrinking a cover image whose height already equals the box: refused.
		expectRect(scaleCrop(cover, 'se', { x: 100, y: 50 }).extent, { x: -50, y: 0, width: 200, height: 100 });
		// A zoomed-in crop shrinks only until the source edge reaches the frame.
		const zoomed = frame('cover', { x: 0.25, y: 0.25, w: 0.25, h: 0.5 });
		const shrunk = scaleCrop(zoomed, 'se', { x: -1000, y: -1000 });
		// Anchored at the nw corner, it stops when the bottom edge of the source meets the frame's.
		expect(shrunk.extent.y + shrunk.extent.height).toBeCloseTo(100, 9);
		expectCrop(shrunk.crop, { x: 1 / 3, y: 1 / 3, w: 1 / 3, h: 2 / 3 });
		const fill = scaleCrop(frame('fill', { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), 'nw', { x: 500, y: 500 });
		expectCrop(fill.crop, { x: 0, y: 0, w: 1, h: 1 });
		const contain = scaleCrop(frame('contain'), 'se', { x: 10, y: 30 });
		expectCrop(contain.crop, { x: 0, y: 0, w: 1, h: 1 });
	});

	it('never makes the crop region smaller than 1 source px', () => {
		const { crop } = scaleCrop(cover, 'se', { x: 1e6, y: 5e5 });
		expect(crop.w * 200).toBeCloseTo(1, 6);
		expect(crop.h * 100).toBeCloseTo(1, 6);
	});

	it('zooms a contain image and keeps its letterbox', () => {
		const contain = frame('contain');
		const { crop, extent } = scaleCrop(contain, 'se', { x: 150, y: 100 });
		expectRect(extent, { x: 0, y: 25, width: 150, height: 75 });
		expectCrop(crop, { x: 0, y: 0, w: 2 / 3, h: 2 / 3 });
		expect(placeImage(200, 100, 100, 100, 'contain', crop).dest).toEqual({ x: 0, y: 25, width: 100, height: 50 });
	});

	it('fill keeps the extent aspect (a uniform scale of the stretched source)', () => {
		const { crop, extent } = scaleCrop(frame('fill'), 'se', { x: 200, y: 200 });
		expectRect(extent, { x: 0, y: 0, width: 200, height: 200 });
		expectCrop(crop, { x: 0, y: 0, w: 0.5, h: 0.5 });
	});
});

describe('tidyCrop', () => {
	it('rounds to 6 decimals and keeps the crop inside the source', () => {
		expect(tidyCrop({ x: 0.1234567, y: -1e-12, w: 0.5, h: 1.0000001 })).toEqual({ x: 0.123457, y: 0, w: 0.5, h: 1 });
		const edge = tidyCrop({ x: 0.6666667, y: 0, w: 0.3333334, h: 1 });
		expect(edge.x + edge.w).toBeLessThanOrEqual(1);
	});

	it('keeps more places per axis when the extent is large, so rounding never moves the picture by more than 0.001 px', () => {
		expect(tidyCrop({ x: 0.1234567, y: 0.1234567, w: 0.5, h: 0.5 }, { width: 1000, height: 1000 })).toEqual({ x: 0.123457, y: 0.123457, w: 0.5, h: 0.5 });
		expect(tidyCrop({ x: 0.123456789, y: 0.123456789, w: 0.5, h: 0.5 }, { width: 1e6, height: 1000 })).toEqual({ x: 0.123456789, y: 0.123457, w: 0.5, h: 0.5 });
	});

	// 6000 x 4000 source in a 1000 x 1000 cover box, zoomed in to the 1-source-px limit: extent 6e6 x 4e6 px.
	const deep = (): CropFrame => frame('cover', { x: 0.5, y: 0.5, w: 1 / 6000, h: 1 / 4000 }, { width: 6000, height: 4000 }, 1000, 1000);

	it('a written crop round-trips at the deepest zoom (a pan moves the picture by the pan, not backwards)', () => {
		const start = cropLayout(deep()).extent;
		const { crop } = panCrop(deep(), { x: 2, y: -3 });
		const document = withAssets(single([image('img', { width: 1000, height: 1000 })]), { width: 6000, height: 4000 });
		const store = createStore(document);
		store.transact('crop', (draft) => writeCrop(draft as CFDocument, 'img', crop));
		const written = (findNode(store.get(), 'img')!.node as ImageNode).crop!;
		const after = cropLayout({ ...deep(), crop: written }).extent;
		expect(after.x - start.x).toBeCloseTo(2, 2);
		expect(after.y - start.y).toBeCloseTo(-3, 2);
		expect(after.width).toBeCloseTo(start.width, 0);
	});
});

describe('crop eligibility', () => {
	it('needs an unlocked image or video with a box and an asset that declares its size', () => {
		const document = withAssets(
			single([
				image('img'),
				video('vid'),
				rect('box'),
				image('locked', { locked: true }),
				image('flat', { width: 0 }),
				image('missing', { assetId: 'nope' }),
				image('byvar', { assetId: { var: 'hero' } })
			])
		);
		const withVariable: CFDocument = { ...document, variables: { hero: { type: 'image', default: 'photo' } } };
		expect(cropBlocker(withVariable, 'img')).toBeNull();
		expect(cropBlocker(withVariable, 'vid')).toBeNull();
		expect(cropBlocker(withVariable, 'byvar')).toBeNull();
		expect(cropBlocker(withVariable, 'box')).toBe('not-media');
		expect(cropBlocker(withVariable, 'locked')).toBe('locked');
		expect(cropBlocker(withVariable, 'flat')).toBe('empty-box');
		expect(cropBlocker(withVariable, 'missing')).toBe('no-source-size');
		expect(cropBlocker(withVariable, 'ghost')).toBe('not-found');
		// No width/height on the asset: refused.
		expect(cropBlocker(withAssets(single([image('img')]), {}), 'img')).toBe('no-source-size');
		// A locked layer or ancestor group locks it too.
		const lockedLayer = withAssets(makeDoc([scene('s1', [layer('l1', [image('img')], { locked: true })])]));
		expect(cropBlocker(lockedLayer, 'img')).toBe('locked');
		const lockedGroup = withAssets(single([group('g', [image('img')], {}, { locked: true })]));
		expect(cropBlocker(lockedGroup, 'img')).toBe('locked');
	});

	it('video has no fit and crops as fill; the source size comes from the asset', () => {
		const document = withAssets(single([video('vid')]));
		expect(cropFrameOf(document, 'vid')).toEqual({ width: 100, height: 100, source: { width: 400, height: 200 }, fit: 'fill', crop: undefined });
		expect(cropSourceSize(document, findNode(document, 'vid')!.node as VideoNode)).toEqual({ width: 400, height: 200 });
	});
});

describe('store commands', () => {
	it('resetCrop removes the crop in one "crop" entry and refuses locked nodes', () => {
		const store = createStore(withAssets(single([image('img', { crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }), image('locked', { locked: true, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } })])));
		expect(resetCrop(store, 'img')).toBe(true);
		expect((findNode(store.get(), 'img')!.node as ImageNode).crop).toBeUndefined();
		expect(store.history().at(-1)?.label).toBe(CROP_LABEL);
		expect(resetCrop(store, 'img')).toBe(false);
		expect(resetCrop(store, 'locked')).toBe(false);
		expect((findNode(store.get(), 'locked')!.node as ImageNode).crop).toBeDefined();
		store.undo();
		expect((findNode(store.get(), 'img')!.node as ImageNode).crop).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
	});

	// Source 200 x 400 in a 100 x 100 cover box: extent (0, -50) 100 x 200, vertical travel only.
	const cropOf = (store: ReturnType<typeof createStore>): NormRect | undefined => (findNode(store.get(), 'img')!.node as ImageNode).crop;

	it('nudgeCrop moves the image by scene px and coalesces repeated presses', () => {
		const store = createStore(withAssets(single([image('img')])));
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 0, y: 10 })).toBe(true);
		expect(cropOf(store)).toEqual({ x: 0, y: 0.2, w: 1, h: 0.5 });
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 0, y: 10 })).toBe(true);
		expect(cropOf(store)).toEqual({ x: 0, y: 0.15, w: 1, h: 0.5 });
		expect(store.history()).toHaveLength(1);
		// Clamped at the source edge, then nothing changes.
		nudgeCrop(store, 's1', 0, 'img', { x: 0, y: 500 });
		expect(cropOf(store)).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 0, y: 1 })).toBe(false);
		// A reset right after the pans is its own undo step.
		expect(resetCrop(store, 'img')).toBe(true);
		expect(store.history().map((entry) => entry.label)).toEqual(['crop', 'crop']);
	});

	it('nudgeCrop follows rotated and mirrored parents and the node rotation (node-local maths)', () => {
		// A parent rotated 90°: scene +x is node-local -y, so the image moves up inside the frame.
		const rotated = createStore(withAssets(single([group('g', [image('img')], { rotation: 90 })])));
		nudgeCrop(rotated, 's1', 0, 'img', { x: 10, y: 0 });
		expect(cropOf(rotated)).toEqual({ x: 0, y: 0.3, w: 1, h: 0.5 });
		// A parent mirrored vertically: scene +y is node-local -y.
		const mirrored = createStore(withAssets(single([group('g', [image('img')], { scaleY: -1 })])));
		nudgeCrop(mirrored, 's1', 0, 'img', { x: 0, y: 10 });
		expect(cropOf(mirrored)).toEqual({ x: 0, y: 0.3, w: 1, h: 0.5 });
		// The node's own rotation (-90°): scene +x is node-local +y; a 2x parent scale halves the local step.
		const own = createStore(withAssets(single([group('g', [image('img', { transform: t({ rotation: -90 }) })], { scaleX: 2, scaleY: 2 })])));
		nudgeCrop(own, 's1', 0, 'img', { x: 20, y: 0 });
		expect(cropOf(own)).toEqual({ x: 0, y: 0.2, w: 1, h: 0.5 });
	});

	it('nudgeCrop records nothing when the picture cannot move (no room to pan, or against the clamp)', () => {
		// No crop and no travel on that axis: the implicit crop is not made explicit.
		for (const fit of ['fill', 'contain', 'cover'] as const) {
			const store = createStore(withAssets(single([image('img', { fit })])));
			expect(nudgeCrop(store, 's1', 0, 'img', { x: 1, y: 0 }), fit).toBe(false);
			expect(cropOf(store), fit).toBeUndefined();
			expect(store.history(), fit).toHaveLength(0);
		}
		// A crop partly outside the source, nudged toward the edge it is already clamped against.
		const outside = createStore(withAssets(single([image('img', { fit: 'fill', crop: { x: -0.2, y: 0, w: 0.5, h: 1 } })])));
		expect(nudgeCrop(outside, 's1', 0, 'img', { x: 5, y: 0 })).toBe(false);
		expect(cropOf(outside)).toEqual({ x: -0.2, y: 0, w: 0.5, h: 1 });
		expect(outside.history()).toHaveLength(0);
	});

	it('nudgeCrop still moves the picture by 1 px at the deepest zoom', () => {
		const store = createStore(
			withAssets(single([image('img', { width: 1000, height: 1000, crop: { x: 0.5, y: 0.5, w: 1 / 6000, h: 1 / 4000 } })]), { width: 6000, height: 4000 })
		);
		const extent = (): Rect => cropLayout({ width: 1000, height: 1000, source: { width: 6000, height: 4000 }, fit: 'cover', crop: cropOf(store) }).extent;
		const before = extent();
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 1, y: 0 })).toBe(true);
		expect(extent().x - before.x).toBeCloseTo(1, 2);
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 1, y: 0 })).toBe(true);
		expect(extent().x - before.x).toBeCloseTo(2, 2);
	});

	it('nudgeCrop refuses locked nodes and nodes without a source size', () => {
		const store = createStore(withAssets(single([image('img', { locked: true })])));
		expect(nudgeCrop(store, 's1', 0, 'img', { x: 0, y: 10 })).toBe(false);
		const unsized = createStore(withAssets(single([image('img')]), {}));
		expect(nudgeCrop(unsized, 's1', 0, 'img', { x: 0, y: 10 })).toBe(false);
		expect(store.history()).toHaveLength(0);
	});
});
