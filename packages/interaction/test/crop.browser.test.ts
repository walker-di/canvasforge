import { createStore, findNode, removeNodes, type CFDocument, type DocumentStore, type HistoryEntry, type ImageNode, type Node, type NormRect } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { CROP_SHADE_OPACITY, OVERLAY_HALO, OVERLAY_STROKE, createInteraction, type Interaction, type InteractionOptions, type InteractionState, type InteractionView } from '../src/index.js';
import { doc, group, layer, rect, scene, t } from './helpers.js';

// CF-203 crop mode on the DOM layer. The image `img` is 400 x 200 at (200, 300), fit `cover`, over
// an 800 x 800 source: the source extent is (200, 200) 400 x 400 in scene px (vertical travel only),
// and the box shows source rows 200..600 (an implicit crop y of 0.25).

function image(id: string, extra: Partial<ImageNode> = {}): ImageNode {
	return { id, type: 'image', name: 'Photo', visible: true, locked: false, transform: t({ x: 200, y: 300 }), opacity: 1, assetId: 'photo', width: 400, height: 200, fit: 'cover', ...extra };
}

function makeDoc(children: Node[], photo: { width?: number; height?: number } = { width: 800, height: 800 }): CFDocument {
	return {
		...doc([scene('s1', [layer('l1', children)]), scene('s2', [layer('l2', [rect('other')])])]),
		assets: { photo: { id: 'photo', kind: 'image', src: 'asset:photo.png', mime: 'image/png', ...photo } }
	};
}

interface Harness {
	host: HTMLElement;
	store: DocumentStore;
	interaction: Interaction;
	states: InteractionState[];
	commits: HistoryEntry[];
	setView(patch: Partial<InteractionView>): void;
	fire(type: string, x: number, y: number, init?: PointerEventInit): void;
	drag(from: [number, number], to: [number, number], init?: PointerEventInit): void;
	key(key: string, init?: KeyboardEventInit): boolean;
	live(): string;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const fn of cleanups.splice(0)) fn();
});

const SCALE = 0.5;

function setup(document: CFDocument, options: InteractionOptions = { smartGuides: false }, clip = false): Harness {
	const host = window.document.createElement('div');
	host.style.cssText = `position:absolute;left:20px;top:30px;width:${1280 * SCALE}px;height:${720 * SCALE}px;background:#eee;`;
	// `clip`: the stage sits in a box that hides its overflow, like a host's stage mount.
	const wrapper = clip ? window.document.createElement('div') : null;
	if (wrapper) {
		wrapper.style.cssText = host.style.cssText + 'overflow:hidden;';
		host.style.left = host.style.top = '0px';
		wrapper.append(host);
	}
	window.document.body.append(wrapper ?? host);
	const store = createStore(document);
	let view: InteractionView = { sceneId: 's1', localMs: 0, displayScale: SCALE, enabled: true };
	const commits: HistoryEntry[] = [];
	const interaction = createInteraction({ store, viewport: host, getView: () => view, onCommit: (entry) => commits.push(entry), options });
	const states: InteractionState[] = [];
	interaction.subscribe((state) => states.push(state));
	cleanups.push(() => {
		interaction.destroy();
		host.remove();
		wrapper?.remove();
	});
	const client = (x: number, y: number) => {
		const r = host.getBoundingClientRect();
		return { x: r.left + x * SCALE, y: r.top + y * SCALE };
	};
	const fire = (type: string, x: number, y: number, init: PointerEventInit = {}) => {
		const c = client(x, y);
		const on = type === 'pointerdown' ? (window.document.elementFromPoint(c.x, c.y) ?? host) : host;
		on.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				composed: true,
				clientX: c.x,
				clientY: c.y,
				pointerId: 7,
				pointerType: 'mouse',
				isPrimary: true,
				button: type === 'pointermove' ? -1 : 0,
				buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
				...init
			})
		);
	};
	return {
		host,
		store,
		interaction,
		states,
		commits,
		setView(patch) {
			view = { ...view, ...patch };
			interaction.refresh();
		},
		fire,
		drag(from, to, init = {}) {
			fire('pointerdown', from[0], from[1], init);
			for (let i = 1; i <= 4; i++) fire('pointermove', from[0] + ((to[0] - from[0]) * i) / 4, from[1] + ((to[1] - from[1]) * i) / 4, init);
			fire('pointerup', to[0], to[1], init);
		},
		key(key, init = {}) {
			return interaction.handleKeydown(new KeyboardEvent('keydown', { key, cancelable: true, ...init }));
		},
		live: () => host.querySelector('[data-cf-live]')!.textContent ?? ''
	};
}

function nodeOf(h: Harness, id = 'img'): ImageNode {
	return findNode(h.store.get(), id)!.node as ImageNode;
}

function cropOf(h: Harness, id = 'img'): NormRect | undefined {
	return nodeOf(h, id).crop;
}

function expectCrop(actual: NormRect | undefined, expected: NormRect): void {
	expect(actual).toBeDefined();
	for (const key of ['x', 'y', 'w', 'h'] as const) expect(actual![key], key).toBeCloseTo(expected[key], 6);
}

function select(h: Harness, x: number, y: number): void {
	h.fire('pointerdown', x, y);
	h.fire('pointerup', x, y);
}

/** Centre of a crop handle in scene px, read from the overlay. */
function cropHandle(h: Harness, corner: string): [number, number] {
	const element = h.interaction.overlay.querySelector(`[data-cf-crop-handle="${corner}"]`);
	expect(element, corner).not.toBeNull();
	const box = element!.getBoundingClientRect();
	const host = h.host.getBoundingClientRect();
	return [(box.left + box.width / 2 - host.left) / SCALE, (box.top + box.height / 2 - host.top) / SCALE];
}

function cropElements(h: Harness): Record<string, number> {
	const count = (selector: string): number => h.interaction.overlay.querySelectorAll(selector).length;
	return {
		shade: count('[data-cf-crop-shade]'),
		extent: count('[data-cf-crop-extent]'),
		frame: count('[data-cf-crop-frame]'),
		handles: count('[data-cf-crop-handle]'),
		resize: count('[data-cf-handle]')
	};
}

describe('crop mode: entering and leaving', () => {
	it('double-click on the selected image enters; Enter leaves; both are announced; the overlay changes with the mode', async () => {
		const h = setup(makeDoc([image('img')]));
		select(h, 400, 400);
		expect(h.interaction.selection).toEqual(['img']);
		expect(cropElements(h)).toMatchObject({ shade: 0, extent: 0, handles: 0, resize: 9 });
		await userEvent.dblClick(h.host, { position: { x: 400 * SCALE, y: 400 * SCALE } });
		expect(h.interaction.cropTarget).toBe('img');
		expect(h.interaction.tool).toBe('crop');
		expect(h.interaction.getState()).toMatchObject({ tool: 'crop', cropTarget: 'img', selection: ['img'] });
		expect(h.live()).toMatch(/^Cropping Photo\./);
		// Shade, dashed extent and frame outline, four corner handles, no resize or rotate handles.
		expect(cropElements(h)).toEqual({ shade: 1, extent: 1, frame: 1, handles: 4, resize: 0 });
		const extent = h.interaction.overlay.querySelector('[data-cf-crop-extent]')!;
		expect(extent.getAttribute('points')).toBe('100,100 300,100 300,300 100,300');
		expect(h.interaction.overlay.querySelector('[data-cf-crop-frame]')!.getAttribute('points')).toBe('100,150 300,150 300,250 100,250');
		expect(h.key('Enter')).toBe(true);
		expect(h.interaction.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: ['img'] });
		expect(h.live()).toBe('Finished cropping Photo.');
		expect(cropElements(h)).toMatchObject({ shade: 0, extent: 0, handles: 0, resize: 9 });
		expect(h.store.history()).toEqual([]);
	});

	it('Enter enters with exactly one croppable node selected; Escape leaves and keeps the selection', () => {
		const h = setup(makeDoc([image('img'), rect('box', { x: 900, y: 50 })]));
		expect(h.key('Enter')).toBe(false);
		h.interaction.setSelection(['img', 'box']);
		expect(h.key('Enter')).toBe(false);
		h.interaction.setSelection(['box']);
		expect(h.key('Enter')).toBe(false);
		h.interaction.setSelection(['img']);
		expect(h.key('Enter')).toBe(true);
		expect(h.interaction.cropTarget).toBe('img');
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.cropTarget).toBeNull();
		expect(h.interaction.selection).toEqual(['img']);
		// The next Escape clears the selection as usual.
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.selection).toEqual([]);
	});

	it('beginCrop / setTool("crop") need one croppable selection; setTool("select"), endCrop, other selections and scenes leave', () => {
		const h = setup(makeDoc([image('img'), rect('box', { x: 900, y: 50 })]));
		h.interaction.setTool('crop');
		expect(h.interaction.tool).toBe('select');
		expect(h.interaction.beginCrop()).toBe(false);
		expect(h.interaction.beginCrop('box')).toBe(false);
		expect(h.interaction.beginCrop('img')).toBe(true);
		expect(h.interaction.selection).toEqual(['img']);
		h.interaction.setTool('select');
		expect(h.interaction.cropTarget).toBeNull();
		h.interaction.setTool('crop');
		expect(h.interaction.cropTarget).toBe('img');
		expect(h.interaction.endCrop()).toBe(true);
		expect(h.interaction.endCrop()).toBe(false);
		h.interaction.beginCrop('img');
		h.interaction.setSelection(['box']);
		expect(h.interaction.cropTarget).toBeNull();
		h.interaction.beginCrop('img');
		h.interaction.setTool('pan');
		expect(h.interaction.getState()).toMatchObject({ tool: 'pan', cropTarget: null });
		h.interaction.setTool('select');
		h.interaction.beginCrop('img');
		h.setView({ sceneId: 's2' });
		expect(h.interaction.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: [] });
	});

	it('a press outside the node leaves crop mode and acts as a normal press (it selects what it hits)', () => {
		const h = setup(makeDoc([image('img'), rect('box', { x: 900, y: 50 })]));
		h.interaction.beginCrop('img');
		select(h, 950, 75);
		expect(h.interaction.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: ['box'] });
		h.interaction.beginCrop('img');
		select(h, 1000, 650);
		expect(h.interaction.getState()).toMatchObject({ cropTarget: null, selection: [] });
	});

	it('announces the end of crop mode together with the selection when a press outside, another selection or a scene change ends it', () => {
		const h = setup(makeDoc([image('img'), rect('box', { x: 900, y: 50 })]));
		h.interaction.beginCrop('img');
		select(h, 950, 75);
		expect(h.live()).toBe('Finished cropping Photo. 1 element selected: shape');
		h.interaction.beginCrop('img');
		select(h, 1000, 650);
		expect(h.live()).toBe('Finished cropping Photo. Selection cleared');
		h.interaction.beginCrop('img');
		h.interaction.setSelection(['box']);
		expect(h.live()).toBe('Finished cropping Photo. 1 element selected: shape');
		h.interaction.beginCrop('img');
		h.setView({ sceneId: 's2' });
		expect(h.live()).toBe('Finished cropping Photo. Selection cleared');
	});

	it('returns to the tool that was active before crop mode (pan stays pan)', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.setSelection(['img']);
		h.interaction.setTool('pan');
		expect(h.key('Enter')).toBe(true);
		expect(h.interaction.getState()).toMatchObject({ tool: 'crop', cropTarget: 'img' });
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.getState()).toMatchObject({ tool: 'pan', cropTarget: null });
		expect(h.host.style.cursor).toBe('grab');
		expect(h.interaction.beginCrop()).toBe(true);
		expect(h.interaction.endCrop()).toBe(true);
		expect(h.interaction.tool).toBe('pan');
		h.interaction.setTool('select');
		h.interaction.beginCrop('img');
		h.interaction.endCrop();
		expect(h.interaction.tool).toBe('select');
	});

	it('refuses locked nodes and assets without a declared size', async () => {
		const locked = setup(makeDoc([image('img', { locked: true })]));
		locked.interaction.setSelection(['img']);
		expect(locked.interaction.beginCrop('img')).toBe(false);
		expect(locked.key('Enter')).toBe(false);
		await userEvent.dblClick(locked.host, { position: { x: 400 * SCALE, y: 400 * SCALE } });
		expect(locked.interaction.cropTarget).toBeNull();
		const lockedLayer = setup({ ...makeDoc([]), scenes: [scene('s1', [layer('l1', [image('img')], { locked: true })])] });
		expect(lockedLayer.interaction.beginCrop('img')).toBe(false);
		const unsized = setup(makeDoc([image('img')], {}));
		unsized.interaction.setSelection(['img']);
		expect(unsized.interaction.beginCrop()).toBe(false);
		expect(unsized.key('Enter')).toBe(false);
		await userEvent.dblClick(unsized.host, { position: { x: 400 * SCALE, y: 400 * SCALE } });
		expect(unsized.interaction.cropTarget).toBeNull();
	});

	it('leaves when the node is removed, locked, or the view is disabled; undo and redo keep it while the node stays croppable', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		h.drag([400, 400], [400, 450]);
		h.store.undo();
		expect(h.interaction.cropTarget).toBe('img');
		h.store.redo();
		expect(h.interaction.cropTarget).toBe('img');
		h.store.transact('lock', (draft) => {
			(findNode(draft as CFDocument, 'img')!.node as ImageNode).locked = true;
		});
		expect(h.interaction.cropTarget).toBeNull();
		h.store.undo();
		h.interaction.beginCrop('img');
		removeNodes(h.store, ['img']);
		expect(h.interaction.getState()).toMatchObject({ tool: 'select', cropTarget: null, selection: [] });
		h.store.undo();
		h.interaction.beginCrop('img');
		h.setView({ enabled: false });
		expect(h.interaction.cropTarget).toBeNull();
	});
});

describe('crop mode: editing', () => {
	it('a drag inside the frame pans the image: one "crop" undo entry, the box never changes', () => {
		const h = setup(makeDoc([image('img')]));
		const before = nodeOf(h);
		h.interaction.beginCrop('img');
		h.drag([400, 400], [400, 450]);
		expectCrop(cropOf(h), { x: 0, y: 0.125, w: 1, h: 0.5 });
		const after = nodeOf(h);
		expect(after.transform).toEqual(before.transform);
		expect([after.width, after.height]).toEqual([before.width, before.height]);
		expect(h.store.history().map((entry) => entry.label)).toEqual(['crop']);
		expect(h.commits).toHaveLength(1);
		expect(h.states.some((s) => s.gesture === 'crop-pan')).toBe(true);
		expect(h.interaction.cropTarget).toBe('img');
		// Clamped: the frame never shows outside the source.
		h.drag([400, 400], [400, 900]);
		expectCrop(cropOf(h), { x: 0, y: 0, w: 1, h: 0.5 });
		h.store.undo();
		expectCrop(cropOf(h), { x: 0, y: 0.125, w: 1, h: 0.5 });
		h.store.undo();
		expect(cropOf(h)).toBeUndefined();
	});

	it('a drag on the dimmed extent outside the frame pans too; a press without travel commits nothing', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		select(h, 400, 250);
		expect(h.interaction.cropTarget).toBe('img');
		expect(h.store.history()).toEqual([]);
		h.drag([400, 250], [400, 230]);
		expectCrop(cropOf(h), { x: 0, y: 0.3, w: 1, h: 0.5 });
	});

	it('Escape during a drag restores the document exactly and stays in crop mode; pointercancel too', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		const start = h.store.get();
		h.fire('pointerdown', 400, 400);
		h.fire('pointermove', 400, 430);
		h.fire('pointermove', 400, 460);
		expect(cropOf(h)).toBeDefined();
		expect(h.key('Escape')).toBe(true);
		expect(h.store.get()).toBe(start);
		expect(h.interaction.cropTarget).toBe('img');
		h.fire('pointerup', 400, 460);
		expect(h.store.history()).toEqual([]);
		h.fire('pointerdown', 400, 400);
		h.fire('pointermove', 400, 460);
		h.fire('pointercancel', 400, 460);
		expect(h.store.get()).toBe(start);
		expect(h.interaction.cropTarget).toBe('img');
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.cropTarget).toBeNull();
	});

	it('a corner handle scales the image from the opposite corner, Alt from the centre', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		const se = cropHandle(h, 'se');
		expect(se[0]).toBeCloseTo(600, 3);
		expect(se[1]).toBeCloseTo(600, 3);
		expect((h.interaction.overlay.querySelector('[data-cf-crop-handle="se"]') as SVGElement).style.cursor).toBe('nwse-resize');
		h.drag(se, [se[0] + 100, se[1] + 100]);
		// Factor 1.25 about the nw corner (200, 200): extent 500 x 500.
		expectCrop(cropOf(h), { x: 0, y: 0.2, w: 0.8, h: 0.4 });
		expect(h.states.some((s) => s.gesture === 'crop-scale')).toBe(true);
		expect(h.store.history().map((entry) => entry.label)).toEqual(['crop']);
		h.store.undo();
		h.drag(cropHandle(h, 'se'), [700, 700], { altKey: true });
		// Factor 1.5 about the centre (400, 400): extent 600 x 600 at (100, 100).
		expectCrop(cropOf(h), { x: 1 / 6, y: 1 / 3, w: 2 / 3, h: 1 / 3 });
		// Shrinking below the frame is refused (the crop never exceeds the source): nothing is written.
		h.store.undo();
		h.drag(cropHandle(h, 'se'), [300, 300]);
		expect(cropOf(h)).toBeUndefined();
		expect(h.store.canRedo()).toBe(true);
		expect(nodeOf(h).width).toBe(400);
	});

	it('arrow keys pan by 1 scene px (Shift: 10); each press is undoable', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		expect(h.key('ArrowDown')).toBe(true);
		expectCrop(cropOf(h), { x: 0, y: 0.2475, w: 1, h: 0.5 });
		expect(h.key('ArrowUp', { shiftKey: true })).toBe(true);
		expectCrop(cropOf(h), { x: 0, y: 0.2725, w: 1, h: 0.5 });
		expect(h.store.history().every((entry) => entry.label === 'crop')).toBe(true);
		expect(nodeOf(h).transform.y).toBe(300);
		// Horizontal travel is clamped (the source is exactly as wide as the frame).
		h.key('ArrowRight');
		expectCrop(cropOf(h), { x: 0, y: 0.2725, w: 1, h: 0.5 });
		while (h.store.canUndo()) h.store.undo();
		expect(cropOf(h)).toBeUndefined();
		expect(h.interaction.cropTarget).toBe('img');
	});

	it('works in node-local space for a rotated node', () => {
		// Rotated 90° about its centre (400, 300): local +y points to scene -x.
		const h = setup(makeDoc([image('img', { transform: t({ x: 400, y: 300, rotation: 90, anchorX: 0.5, anchorY: 0.5 }) })]));
		h.interaction.beginCrop('img');
		const extentPoints = (): number[] => h.interaction.overlay.querySelector('[data-cf-crop-extent]')!.getAttribute('points')!.split(/[ ,]/).map((v) => Math.round(Number(v) * 1e6) / 1e6);
		expect(extentPoints()).toEqual([300, 50, 300, 250, 100, 250, 100, 50]);
		h.drag([400, 300], [350, 300]);
		expectCrop(cropOf(h), { x: 0, y: 0.125, w: 1, h: 0.5 });
		// The image followed the pointer 50 scene px to the left.
		expect(extentPoints()).toEqual([275, 50, 275, 250, 75, 250, 75, 50]);
	});

	it('works under a mirrored parent group', () => {
		const h = setup(makeDoc([group('g', [image('img', { transform: t({ x: 0, y: 0 }) })], { x: 600, y: 300, scaleX: -1 })]));
		h.interaction.setSelection(['g']);
		expect(h.interaction.beginCrop('img')).toBe(true);
		expect(h.interaction.selection).toEqual(['img']);
		h.drag([400, 400], [400, 450]);
		expectCrop(cropOf(h), { x: 0, y: 0.125, w: 1, h: 0.5 });
	});

	it('follows the mirror horizontally: a source wider than the frame moves with the pointer under a scaleX -1 parent', () => {
		// 800 x 200 source in the 400 x 200 cover box: extent 800 x 200 (horizontal travel), implicit crop x 0.25.
		const h = setup(makeDoc([group('g', [image('img', { transform: t({ x: 0, y: 0 }) })], { x: 600, y: 300, scaleX: -1 })], { width: 800, height: 200 }));
		h.interaction.beginCrop('img');
		// 50 scene px to the right is 50 node-local px to the left: the image moves left in local space.
		h.drag([400, 400], [450, 400]);
		expectCrop(cropOf(h), { x: 0.3125, y: 0, w: 0.5, h: 1 });
	});

	it('scales from a corner handle of a rotated node in node-local space', () => {
		// Rotated 90° about its centre: local +x is scene +y, local +y is scene -x. The se corner of the
		// extent (local (400, 300)) is at scene (200, 500).
		const h = setup(makeDoc([image('img', { transform: t({ x: 400, y: 300, rotation: 90, anchorX: 0.5, anchorY: 0.5 }) })]));
		h.interaction.beginCrop('img');
		const se = cropHandle(h, 'se');
		expect(se[0]).toBeCloseTo(200, 3);
		expect(se[1]).toBeCloseTo(500, 3);
		// Local (+100, +100) along the diagonal: factor 1.25 about the nw corner, as for the unrotated node.
		h.drag(se, [se[0] - 100, se[1] + 100]);
		expectCrop(cropOf(h), { x: 0, y: 0.2, w: 0.8, h: 0.4 });
	});

	it('keeps the corner handles reachable when the corners are outside the visible stage (zoomed-in full-bleed image)', () => {
		// A 1280 x 720 full-bleed image over a 1920 x 1080 source, cropped to its middle quarter: the extent
		// is (-640, -360) 2560 x 1440 scene px, every corner far outside the clipped stage.
		const h = setup(
			makeDoc([image('img', { transform: t({ x: 0, y: 0 }), width: 1280, height: 720, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } })], { width: 1920, height: 1080 }),
			{ smartGuides: false },
			true
		);
		h.interaction.beginCrop('img');
		const stage = h.host.getBoundingClientRect();
		for (const corner of ['nw', 'ne', 'se', 'sw']) {
			const box = h.interaction.overlay.querySelector(`[data-cf-crop-handle="${corner}"]`)!.getBoundingClientRect();
			expect(box.left, corner).toBeGreaterThanOrEqual(stage.left);
			expect(box.top, corner).toBeGreaterThanOrEqual(stage.top);
			expect(box.right, corner).toBeLessThanOrEqual(stage.right);
			expect(box.bottom, corner).toBeLessThanOrEqual(stage.bottom);
		}
		// The se handle sits on the extent's diagonal from the nw corner (-640, -360), a fraction `along` of the way.
		const se = cropHandle(h, 'se');
		const along = (se[0] + 640) / 2560;
		expect((se[1] + 360) / 1440).toBeCloseTo(along, 3);
		expect(along).toBeLessThan(1);
		// It is grabbable and follows the pointer: 128 x 72 scene px inward shrinks the extent about the nw corner
		// so that the grabbed point of the image lands under the pointer.
		const target: [number, number] = [se[0] - 128, se[1] - 72];
		h.fire('pointerdown', se[0], se[1]);
		h.fire('pointermove', se[0] - 64, se[1] - 36);
		h.fire('pointermove', target[0], target[1]);
		const during = cropHandle(h, 'se');
		expect(during[0]).toBeCloseTo(target[0], 1);
		expect(during[1]).toBeCloseTo(target[1], 1);
		h.fire('pointerup', target[0], target[1]);
		const k = 1 - 0.05 / along;
		expectCrop(cropOf(h), { x: 640 / (2560 * k), y: 360 / (1440 * k), w: 1280 / (2560 * k), h: 720 / (1440 * k) });
		expect(h.store.history().map((entry) => entry.label)).toEqual(['crop']);
	});

	it('smart guides never apply to crop drags', () => {
		const h = setup(makeDoc([image('img'), rect('edge', { x: 900, y: 147 })]), {});
		h.interaction.beginCrop('img');
		h.fire('pointerdown', 400, 400);
		h.fire('pointermove', 400, 420);
		h.fire('pointermove', 400, 448);
		expect(h.interaction.overlay.querySelectorAll('[data-cf-guide]')).toHaveLength(0);
		h.fire('pointerup', 400, 448);
		expectCrop(cropOf(h), { x: 0, y: 0.13, w: 1, h: 0.5 });
	});

	it('shows a move cursor over the image and its extent', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		h.fire('pointermove', 400, 250, { buttons: 0 });
		expect(h.host.style.cursor).toBe('move');
		h.fire('pointermove', 1000, 650, { buttons: 0 });
		expect(h.host.style.cursor).toBe('');
	});

	it('dims exactly the hidden source: the extent minus the window (the letterboxed rect for contain)', () => {
		// 400 x 200 contain box over a 400 x 200 source cropped to its middle half: the window is the
		// letterboxed (100, 0) 200 x 200, the extent (0, 0) 400 x 200 equals the box.
		const h = setup(makeDoc([image('img', { fit: 'contain', crop: { x: 0.25, y: 0, w: 0.5, h: 1 } })], { width: 400, height: 200 }));
		h.interaction.beginCrop('img');
		const d = h.interaction.overlay.querySelector('[data-cf-crop-shade]')!.getAttribute('d');
		expect(d).toBe('M100,150L300,150L300,250L100,250ZM150,150L250,150L250,250L150,250Z');
		expect(h.interaction.overlay.querySelector('[data-cf-crop-frame]')!.getAttribute('points')).toBe('100,150 300,150 300,250 100,250');
	});

	it('draws the hidden part with a two-colour hatch of the overlay colours, never in the canvas', () => {
		const h = setup(makeDoc([image('img')]));
		h.interaction.beginCrop('img');
		const shade = h.interaction.overlay.querySelector('[data-cf-crop-shade]')!;
		expect(shade.getAttribute('fill-rule')).toBe('evenodd');
		const id = /url\(#([^)]+)\)/.exec(shade.getAttribute('fill')!)![1]!;
		const pattern = h.interaction.overlay.querySelector(`pattern#${id}`)!;
		const fills = [...pattern.querySelectorAll('rect')].map((r) => [r.getAttribute('fill'), Number(r.getAttribute('fill-opacity'))]);
		expect(fills).toEqual([
			[OVERLAY_HALO, CROP_SHADE_OPACITY],
			[OVERLAY_STROKE, CROP_SHADE_OPACITY]
		]);
		expect(h.host.querySelector('canvas')).toBeNull();
		expect(h.interaction.overlay.querySelector('image')).toBeNull();
	});
});
