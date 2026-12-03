import { createStore, findNode, type CFDocument, type DocumentStore, type HistoryEntry, type Node } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
	GUIDE_STROKE,
	OVERLAY_HALO,
	OVERLAY_STROKE,
	createInteraction,
	planUseAsMask,
	selectionKey,
	type Interaction,
	type InteractionOptions,
	type InteractionState,
	type InteractionView,
	type SnapProposal
} from '../src/index.js';
import { ellipse, group, rect, single, text } from './helpers.js';

interface Harness {
	host: HTMLElement;
	store: DocumentStore;
	interaction: Interaction;
	states: InteractionState[];
	commits: HistoryEntry[];
	setView(patch: Partial<InteractionView>): void;
	/** Client point of a scene point. */
	client(x: number, y: number): { x: number; y: number };
	fire(type: string, x: number, y: number, init?: PointerEventInit, target?: Element): void;
	drag(from: [number, number], to: [number, number], init?: PointerEventInit, steps?: number): void;
	key(key: string, init?: KeyboardEventInit): boolean;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const fn of cleanups.splice(0)) fn();
});

/**
 * CF-201 tests assert exact unsnapped positions, so the harness turns the (default-on) smart
 * guides off unless a test passes its own options; the CF-202 tests pass `{}` to get the defaults.
 */
function setup(children: Node[] | CFDocument, scale = 0.5, options: InteractionOptions = { smartGuides: false }): Harness {
	const host = document.createElement('div');
	host.style.cssText = `position:absolute;left:20px;top:30px;width:${1280 * scale}px;height:${720 * scale}px;background:#eee;`;
	document.body.append(host);
	const store = createStore(Array.isArray(children) ? single(children) : children);
	let view: InteractionView = { sceneId: 's1', localMs: 0, displayScale: scale, enabled: true };
	const commits: HistoryEntry[] = [];
	const interaction = createInteraction({ store, viewport: host, getView: () => view, onCommit: (entry) => commits.push(entry), options });
	const states: InteractionState[] = [];
	interaction.subscribe((state) => states.push(state));
	cleanups.push(() => {
		interaction.destroy();
		host.remove();
	});
	const client = (x: number, y: number) => {
		const r = host.getBoundingClientRect();
		return { x: r.left + x * view.displayScale, y: r.top + y * view.displayScale };
	};
	const fire = (type: string, x: number, y: number, init: PointerEventInit = {}, target?: Element) => {
		const c = client(x, y);
		const on = target ?? (type === 'pointerdown' ? (document.elementFromPoint(c.x, c.y) ?? host) : host);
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
		client,
		fire,
		drag(from, to, init = {}, steps = 4) {
			fire('pointerdown', from[0], from[1], init);
			for (let i = 1; i <= steps; i++) {
				fire('pointermove', from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, init);
			}
			fire('pointerup', to[0], to[1], init);
		},
		key(key, init = {}) {
			return interaction.handleKeydown(new KeyboardEvent('keydown', { key, cancelable: true, ...init }));
		}
	};
}

/** Centre of a handle element in scene px, read from the overlay. */
function handleScene(h: Harness, handle: string): [number, number] {
	const element = h.interaction.overlay.querySelector(`[data-cf-handle="${handle}"]`) as SVGGraphicsElement | null;
	expect(element, `handle ${handle}`).not.toBeNull();
	const box = element!.getBoundingClientRect();
	const host = h.host.getBoundingClientRect();
	const scale = h.interaction.overlay.getBoundingClientRect().width / 1280;
	return [(box.left + box.width / 2 - host.left) / scale, (box.top + box.height / 2 - host.top) / scale];
}

function node(h: Harness, id: string): Node {
	return findNode(h.store.get(), id)!.node;
}

function polygon(h: Harness, attr: string, id: string): number[] {
	const element = h.interaction.overlay.querySelector(`[${attr}="${id}"]`);
	expect(element, `${attr}=${id}`).not.toBeNull();
	return element!.getAttribute('points')!.split(/[ ,]/).map(Number);
}

const twoRects = () => [rect('a', { x: 100, y: 100 }, { name: 'Box A' }), rect('b', { x: 400, y: 100 }), ellipse('e', { x: 700, y: 400 })];

describe('createInteraction: selection', () => {
	it('selects with a real click, Shift-click toggles, a click on empty space clears; the live region announces', async () => {
		const h = setup(twoRects());
		await userEvent.click(h.host, { position: { x: 150 * 0.5, y: 125 * 0.5 } });
		expect(h.interaction.selection).toEqual(['a']);
		const live = h.host.querySelector('[data-cf-live]')!;
		expect(live.getAttribute('aria-live')).toBe('polite');
		expect(live.textContent).toBe('1 element selected: Box A');
		await userEvent.click(h.host, { position: { x: 450 * 0.5, y: 125 * 0.5 }, modifiers: ['Shift'] });
		expect(h.interaction.selection).toEqual(['a', 'b']);
		expect(live.textContent).toBe('2 elements selected');
		await userEvent.click(h.host, { position: { x: 150 * 0.5, y: 125 * 0.5 }, modifiers: ['Shift'] });
		expect(h.interaction.selection).toEqual(['b']);
		await userEvent.click(h.host, { position: { x: 5, y: 5 } });
		expect(h.interaction.selection).toEqual([]);
		expect(live.textContent).toBe('Selection cleared');
		expect(h.store.history()).toEqual([]);
		expect(h.interaction.overlay.getAttribute('aria-hidden')).toBe('true');
		expect(document.activeElement).toBe(h.host);
	});

	it('ellipses hit exactly: the box corner outside the ellipse does not select', () => {
		const h = setup(twoRects());
		h.fire('pointerdown', 703, 403);
		h.fire('pointerup', 703, 403);
		expect(h.interaction.selection).toEqual([]);
		h.fire('pointerdown', 750, 425);
		h.fire('pointerup', 750, 425);
		expect(h.interaction.selection).toEqual(['e']);
	});

	it('marquee selects intersecting nodes; Shift adds to the selection', () => {
		const h = setup(twoRects());
		h.drag([50, 50], [450, 120]);
		expect(h.interaction.selection).toEqual(['a', 'b']);
		h.fire('pointerdown', 120, 120);
		h.fire('pointerup', 120, 120);
		expect(h.interaction.selection).toEqual(['a']);
		h.drag([690, 390], [760, 430], { shiftKey: true });
		expect(h.interaction.selection).toEqual(['a', 'e']);
		expect(h.store.history()).toEqual([]);
		expect(h.states.some((s) => s.gesture === 'marquee')).toBe(true);
		expect(h.interaction.getState().gesture).toBeNull();
	});

	it('double-click enters a group and selects the child; Escape leaves the group, then clears', async () => {
		const h = setup([group('g', [rect('c1', { x: 0, y: 0 }), rect('c2', { x: 200, y: 0 })], { x: 100, y: 100 })]);
		h.fire('pointerdown', 120, 120);
		h.fire('pointerup', 120, 120);
		expect(h.interaction.selection).toEqual(['g']);
		await userEvent.dblClick(h.host, { position: { x: 320 * 0.5, y: 120 * 0.5 } });
		expect(h.interaction.enteredGroupId).toBe('g');
		expect(h.interaction.selection).toEqual(['c2']);
		h.fire('pointerdown', 120, 120);
		h.fire('pointerup', 120, 120);
		expect(h.interaction.selection).toEqual(['c1']);
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.enteredGroupId).toBeNull();
		expect(h.interaction.selection).toEqual(['g']);
		expect(h.key('Escape')).toBe(true);
		expect(h.interaction.selection).toEqual([]);
		expect(h.key('Escape')).toBe(false);
	});

	it('Ctrl/Cmd-click picks the deepest node; a press outside the entered group leaves it', () => {
		const h = setup([group('g', [rect('c1')], { x: 100, y: 100 }), rect('z', { x: 600, y: 100 })]);
		h.fire('pointerdown', 120, 120, { ctrlKey: true });
		h.fire('pointerup', 120, 120, { ctrlKey: true });
		expect(h.interaction.selection).toEqual(['c1']);
		h.interaction.enterGroup('g');
		h.fire('pointerdown', 620, 120);
		h.fire('pointerup', 620, 120);
		expect(h.interaction.enteredGroupId).toBeNull();
		expect(h.interaction.selection).toEqual(['z']);
	});

	it('the selection is pruned when nodes disappear and cleared on scene change', () => {
		const doc = single(twoRects());
		doc.scenes.push({ ...doc.scenes[0]!, id: 's2', layers: [{ ...doc.scenes[0]!.layers[0]!, id: 'l2', children: [rect('x')] }] });
		const h = setup(doc);
		h.interaction.setSelection(['a', 'b', 'x', 'nope']);
		expect(h.interaction.selection).toEqual(['a', 'b']);
		expect(h.key('Delete')).toBe(true);
		expect(h.interaction.selection).toEqual([]);
		h.store.undo();
		h.interaction.setSelection(['a']);
		h.setView({ sceneId: 's2' });
		expect(h.interaction.selection).toEqual([]);
		h.interaction.selectAll();
		expect(h.interaction.selection).toEqual(['x']);
	});
});

describe('createInteraction: transforms', () => {
	it('drag-move is one gesture: live preview, one history entry, one undo restores the start', () => {
		const h = setup(twoRects());
		const start = h.store.get();
		const xs: number[] = [];
		h.store.subscribe((doc) => xs.push(findNode(doc, 'a')!.node.transform.x as number));
		h.drag([150, 125], [190, 155]);
		expect(xs).toEqual([110, 120, 130, 140]);
		expect(node(h, 'a').transform).toMatchObject({ x: 140, y: 130 });
		const history = h.store.history();
		expect(history).toHaveLength(1);
		expect(history[0]!.label).toBe('transform');
		expect(history[0]!.target).toBe(selectionKey(['a']));
		expect(h.commits).toEqual(history);
		expect(h.states.some((s) => s.gesture === 'move')).toBe(true);
		expect(h.store.undo()).toBe(true);
		expect(h.store.get()).toEqual(start);
		expect(h.interaction.selection).toEqual(['a']);
	});

	it('a real mouse drag (Playwright) moves the selection with pointer capture', async () => {
		const h = setup(twoRects());
		await userEvent.dragAndDrop(h.host, h.host, { sourcePosition: { x: 75, y: 62 }, targetPosition: { x: 125, y: 82 } });
		expect(node(h, 'a').transform).toMatchObject({ x: 200, y: 140 });
		expect(h.store.history()).toHaveLength(1);
	});

	it('moves the whole selection; a click without travel past 3 px commits nothing and narrows a multi-selection', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a', 'b']);
		h.drag([150, 125], [160, 125]);
		expect(node(h, 'a').transform.x).toBe(110);
		expect(node(h, 'b').transform.x).toBe(410);
		expect(h.store.history()).toHaveLength(1);
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 152, 126);
		h.fire('pointerup', 152, 126);
		expect(h.store.history()).toHaveLength(1);
		expect(h.interaction.selection).toEqual(['a']);
	});

	it('Shift on a corner handle keeps the aspect ratio', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a']);
		const se = handleScene(h, 'se');
		expect(se[0]).toBeCloseTo(200, 0);
		expect(se[1]).toBeCloseTo(150, 0);
		h.drag(se, [se[0] + 100, se[1] + 10], { shiftKey: true });
		expect(node(h, 'a')).toMatchObject({ width: 200, height: 100, transform: { x: 100, y: 100 } });
		expect(h.store.history()).toHaveLength(1);
	});

	it('the rotate handle with Shift lands on 45 degrees', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a']);
		const knob = handleScene(h, 'rotate');
		expect(knob[0]).toBeCloseTo(150, 0);
		expect(knob[1]).toBeCloseTo(100 - 24 / 0.5, 0);
		expect((h.interaction.overlay.querySelector('[data-cf-handle="rotate"]') as SVGElement).style.cursor).toBe('grab');
		// Centre (150, 125): a pointer 50 degrees clockwise from straight up.
		const to: [number, number] = [150 + 100 * Math.sin((50 * Math.PI) / 180), 125 - 100 * Math.cos((50 * Math.PI) / 180)];
		h.drag(knob, to, { shiftKey: true });
		expect(node(h, 'a').transform.rotation).toBe(45);
		expect(h.states.some((s) => s.gesture === 'rotate')).toBe(true);
	});

	it('Ctrl on an edge handle skews', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a']);
		const s = handleScene(h, 's');
		h.drag(s, [s[0] + 50, s[1]], { ctrlKey: true });
		expect(node(h, 'a').transform.skewX).toBeCloseTo(45, 0);
		expect(h.states.some((st) => st.gesture === 'skew')).toBe(true);
	});

	it('Escape cancels a drag mid-way: the exact start document, no history', () => {
		const h = setup(twoRects());
		const start = h.store.get();
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 180, 140);
		h.fire('pointermove', 220, 160);
		expect(node(h, 'a').transform.x).toBe(170);
		expect(h.interaction.getState().gesture).toBe('move');
		expect(h.key('Escape')).toBe(true);
		expect(h.store.get()).toBe(start);
		expect(h.interaction.getState().gesture).toBeNull();
		h.fire('pointermove', 260, 160);
		h.fire('pointerup', 260, 160);
		expect(h.store.get()).toBe(start);
		expect(h.store.history()).toEqual([]);
		expect(h.commits).toEqual([]);
	});

	it('pointercancel and lost capture cancel the drag', () => {
		const h = setup(twoRects());
		const start = h.store.get();
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 180, 140);
		h.fire('pointercancel', 180, 140);
		expect(h.store.get()).toBe(start);
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 180, 140);
		h.host.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 7, bubbles: true }));
		expect(h.store.get()).toBe(start);
		expect(h.store.history()).toEqual([]);
	});

	it('nothing reacts while disabled (playing); the overlay is hidden', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a']);
		h.setView({ enabled: false });
		expect(h.interaction.overlay.style.display).toBe('none');
		h.drag([450, 125], [470, 125]);
		expect(h.interaction.selection).toEqual(['a']);
		expect(node(h, 'b').transform.x).toBe(400);
		expect(h.key('ArrowLeft')).toBe(false);
		h.setView({ enabled: true });
		expect(h.interaction.overlay.style.display).toBe('');
	});

	it('pan tool scrolls the nearest scrollable ancestor', () => {
		const h = setup(twoRects(), 2);
		const scroller = document.createElement('div');
		scroller.style.cssText = 'position:absolute;left:0;top:0;width:300px;height:200px;overflow:auto;';
		document.body.append(scroller);
		scroller.append(h.host);
		cleanups.push(() => scroller.remove());
		h.interaction.setTool('pan');
		expect(h.interaction.tool).toBe('pan');
		scroller.scrollLeft = 100;
		h.fire('pointerdown', 100, 50);
		h.fire('pointermove', 80, 50);
		h.fire('pointerup', 80, 50);
		expect(scroller.scrollLeft).toBe(140);
		expect(h.interaction.selection).toEqual([]);
		expect(h.store.history()).toEqual([]);
	});
});

describe('createInteraction: overlay', () => {
	it.each([0.5, 2])('outlines and handles are drawn at scene px x displayScale (%s)', (scale) => {
		const h = setup([rect('r', { x: 100, y: 50, rotation: 90, anchorX: 0.5, anchorY: 0.5 })], scale);
		h.interaction.setSelection(['r']);
		const points = polygon(h, 'data-cf-outline', 'r');
		const expected = [125, 0, 125, 100, 75, 100, 75, 0].map((v) => v * scale);
		points.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 6));
		// Rotated 90 degrees: the n handle sits on the right and points right.
		const n = h.interaction.overlay.querySelector('[data-cf-handle="n"]') as SVGElement;
		expect(n.style.cursor).toBe('ew-resize');
		const se = h.interaction.overlay.querySelector('[data-cf-handle="se"]') as SVGElement;
		expect(se.style.cursor).toBe('nesw-resize');
		h.setView({ displayScale: scale * 2 });
		const zoomed = polygon(h, 'data-cf-outline', 'r');
		expect(zoomed[0]).toBeCloseTo(125 * scale * 2, 6);
	});

	it('hover outline, locked-only selection without handles, small boxes keep only corner handles', () => {
		const h = setup([rect('a', { x: 100, y: 100 }), rect('l', { x: 400, y: 100 }, { locked: true }), rect('tiny', { x: 700, y: 100 }, { width: 10, height: 10 })]);
		h.fire('pointermove', 150, 125, { buttons: 0 });
		expect(h.interaction.getState().hoverId).toBe('a');
		expect(polygon(h, 'data-cf-hover', 'a')).toHaveLength(8);
		h.interaction.setSelection(['l']);
		expect(polygon(h, 'data-cf-outline', 'l')).toHaveLength(8);
		expect(h.interaction.overlay.querySelectorAll('[data-cf-handle]')).toHaveLength(0);
		h.interaction.setSelection(['tiny']);
		const handles = [...h.interaction.overlay.querySelectorAll('[data-cf-handle]')].map((el) => el.getAttribute('data-cf-handle'));
		expect(handles.sort()).toEqual(['ne', 'nw', 'rotate', 'se', 'sw']);
		h.interaction.setSelection(['a', 'tiny']);
		expect(h.interaction.overlay.querySelector('[data-cf-box]')).not.toBeNull();
		expect(h.interaction.overlay.querySelectorAll('[data-cf-handle]')).toHaveLength(9);
	});

	it('destroy removes the overlay and restores the viewport', () => {
		const h = setup(twoRects());
		expect(h.host.getAttribute('tabindex')).toBe('0');
		expect(h.host.getAttribute('aria-label')).toBe('Canvas editing area');
		h.interaction.destroy();
		h.interaction.destroy();
		expect(h.host.querySelector('svg')).toBeNull();
		expect(h.host.querySelector('[data-cf-live]')).toBeNull();
		expect(h.host.hasAttribute('tabindex')).toBe(false);
		expect(h.host.style.touchAction).toBe('');
		h.fire('pointerdown', 150, 125);
		expect(h.interaction.selection).toEqual([]);
	});
});

describe('createInteraction: keyboard', () => {
	it('Ctrl/Cmd-G groups and selects the group; Shift-Ctrl/Cmd-G ungroups and selects the children', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a', 'b']);
		expect(h.key('g', { ctrlKey: true })).toBe(true);
		const groupId = h.interaction.selection[0]!;
		expect(node(h, groupId).type).toBe('group');
		expect(h.store.history().map((e) => e.label)).toEqual(['group-nodes']);
		expect(h.key('G', { metaKey: true, shiftKey: true })).toBe(true);
		expect(h.interaction.selection).toEqual(['a', 'b']);
		expect(findNode(h.store.get(), groupId)).toBeUndefined();
		expect(h.store.history().map((e) => e.label)).toEqual(['group-nodes', 'ungroup']);
	});

	it('arrows nudge (Shift = 10 px), Ctrl-A selects all, Ctrl-D duplicates, brackets reorder, Delete removes', () => {
		const h = setup(twoRects());
		expect(h.key('ArrowLeft')).toBe(false);
		expect(h.key('a', { ctrlKey: true })).toBe(true);
		expect(h.interaction.selection).toEqual(['a', 'b', 'e']);
		h.interaction.setSelection(['a']);
		const event = new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, cancelable: true });
		expect(h.interaction.handleKeydown(event)).toBe(true);
		expect(event.defaultPrevented).toBe(true);
		h.key('ArrowDown');
		expect(node(h, 'a').transform).toMatchObject({ x: 110, y: 101 });
		expect(h.key('d', { ctrlKey: true })).toBe(true);
		const copy = h.interaction.selection[0]!;
		expect(copy).not.toBe('a');
		expect(node(h, copy).transform).toMatchObject({ x: 120, y: 111 });
		expect(h.key('[', { ctrlKey: true, code: 'BracketLeft' })).toBe(true);
		// The copy sat right above 'a'; one step back puts it below.
		expect(h.store.get().scenes[0]!.layers[0]!.children.map((n) => n.id)).toEqual([copy, 'a', 'b', 'e']);
		expect(h.key('Delete')).toBe(true);
		expect(findNode(h.store.get(), copy)).toBeUndefined();
		expect(h.key('z', { ctrlKey: true })).toBe(false);
	});

	it('shortcuts are swallowed during a drag, except Escape', () => {
		const h = setup(twoRects());
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 170, 125);
		expect(h.key('Delete')).toBe(true);
		expect(findNode(h.store.get(), 'a')).toBeDefined();
		h.fire('pointerup', 170, 125);
		expect(h.store.history()).toHaveLength(1);
	});
});

describe('createInteraction: execute and announce', () => {
	it('execute runs toolbar commands with the keyboard rules; announce: false keeps the live region empty', () => {
		const host = document.createElement('div');
		host.style.cssText = 'position:absolute;left:0;top:0;width:640px;height:360px;';
		document.body.append(host);
		const store = createStore(single(twoRects()));
		let enabled = true;
		const interaction = createInteraction({ store, viewport: host, getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 0.5, enabled }), options: { announce: false } });
		cleanups.push(() => {
			interaction.destroy();
			host.remove();
		});
		expect(interaction.execute({ type: 'group' })).toBe(false);
		interaction.setSelection(['a', 'b']);
		expect(host.querySelector('[data-cf-live]')!.textContent).toBe('');
		expect(interaction.execute({ type: 'group' })).toBe(true);
		const [groupId] = interaction.selection;
		expect(findNode(store.get(), groupId!)!.node.type).toBe('group');
		expect(interaction.execute({ type: 'ungroup' })).toBe(true);
		expect(interaction.selection).toEqual(['a', 'b']);
		enabled = false;
		expect(interaction.execute({ type: 'delete' })).toBe(false);
		enabled = true;
		expect(interaction.execute({ type: 'delete' })).toBe(true);
		expect(findNode(store.get(), 'a')).toBeUndefined();
		expect(store.history().map((entry) => entry.label)).toEqual(['group-nodes', 'ungroup', 'remove-nodes']);
		interaction.destroy();
		expect(interaction.execute({ type: 'select-all' })).toBe(false);
	});

	it('use as mask, release mask and the Ctrl+Alt+M toggle: one entry each, selection kept', () => {
		const host = document.createElement('div');
		host.style.cssText = 'position:absolute;left:0;top:0;width:640px;height:360px;';
		document.body.append(host);
		const store = createStore(single(twoRects()));
		const interaction = createInteraction({ store, viewport: host, getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 0.5, enabled: true }), options: { announce: false } });
		cleanups.push(() => {
			interaction.destroy();
			host.remove();
		});
		expect(interaction.execute({ type: 'use-as-mask' })).toBe(false);
		interaction.setSelection(['a', 'b']);
		expect(interaction.execute({ type: 'use-as-mask' })).toBe(true);
		expect(findNode(store.get(), 'a')!.node.mask).toEqual({ nodeId: 'b' });
		expect(interaction.selection).toEqual(['a', 'b']);
		expect(interaction.execute({ type: 'release-mask' })).toBe(true);
		expect(findNode(store.get(), 'a')!.node.mask).toBeUndefined();
		expect(interaction.handleKeydown(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, cancelable: true }))).toBe(true);
		expect(findNode(store.get(), 'a')!.node.mask).toEqual({ nodeId: 'b' });
		interaction.setSelection(['b']);
		expect(interaction.handleKeydown(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, cancelable: true }))).toBe(true);
		expect(findNode(store.get(), 'a')!.node.mask).toBeUndefined();
		expect(store.history().map((entry) => entry.label)).toEqual(['use-as-mask', 'release-mask', 'use-as-mask', 'release-mask']);
	});

	it('Ctrl+Alt+M does what the enabled "Use as mask" does when the selection also has masks to release', () => {
		const host = document.createElement('div');
		host.style.cssText = 'position:absolute;left:0;top:0;width:640px;height:360px;';
		document.body.append(host);
		// j is masked by s; t is masked by u.
		const store = createStore(
			single([rect('j', {}, { mask: { nodeId: 's' } }), rect('s'), text('i'), text('t', { y: 200 }, { mask: { nodeId: 'u' } }), rect('u'), rect('n', { x: 300 })])
		);
		const interaction = createInteraction({ store, viewport: host, getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 0.5, enabled: true }), options: { announce: false } });
		cleanups.push(() => {
			interaction.destroy();
			host.remove();
		});
		const toggle = () => interaction.handleKeydown(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, cancelable: true }));
		// Adding i to s's mask: the button would mask i with s, and so does the shortcut (j keeps its mask).
		interaction.setSelection(['s', 'i']);
		expect(planUseAsMask(store.get(), ['s', 'i'])).toEqual({ targetId: 's', maskedIds: ['i'] });
		expect(toggle()).toBe(true);
		expect([findNode(store.get(), 'j')!.node.mask, findNode(store.get(), 'i')!.node.mask]).toEqual([{ nodeId: 's' }, { nodeId: 's' }]);
		// Re-masking t with a new top-most shape n replaces its mask instead of releasing it.
		interaction.setSelection(['t', 'n']);
		expect(toggle()).toBe(true);
		expect(findNode(store.get(), 't')!.node.mask).toEqual({ nodeId: 'n' });
		// Pressed again on the same selection, it releases.
		expect(toggle()).toBe(true);
		expect(findNode(store.get(), 't')!.node.mask).toBeUndefined();
		expect(store.history().map((entry) => entry.label)).toEqual(['use-as-mask', 'use-as-mask', 'release-mask']);
	});
});

describe('createInteraction: review regressions', () => {
	it('a store subscriber throwing on the cancel: the drag still ends, gesture null is published, handles return', () => {
		const h = setup(twoRects());
		let explode = false;
		h.store.subscribe(() => {
			if (explode) throw new Error('subscriber failed');
		});
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 180, 125);
		expect(h.interaction.getState().gesture).toBe('move');
		explode = true;
		expect(() => h.key('Escape')).toThrow('subscriber failed');
		explode = false;
		expect(h.interaction.getState().gesture).toBeNull();
		expect(h.store.activeGesture()).toBeNull();
		expect((node(h, 'a').transform.x as number)).toBe(100);
		// The handles are drawn again (they stay hidden only during a marquee).
		expect(h.interaction.overlay.querySelectorAll('[data-cf-handle]')).toHaveLength(9);
		h.fire('pointermove', 200, 125);
		expect(h.interaction.getState().gesture).toBeNull();
	});

	it('every overlay stroke has a wider halo under it', () => {
		const h = setup(twoRects());
		h.interaction.setSelection(['a', 'b']);
		h.fire('pointermove', 720, 425, { buttons: 0 });
		const coloured = [...h.interaction.overlay.querySelectorAll(`[stroke="${OVERLAY_STROKE}"]`)].filter((el) => el.getAttribute('fill') === 'none');
		expect(coloured.length).toBeGreaterThanOrEqual(5);
		for (const element of coloured) {
			const halo = element.previousElementSibling;
			expect(halo?.hasAttribute('data-cf-halo'), element.outerHTML).toBe(true);
			expect(halo!.getAttribute('stroke')).toBe(OVERLAY_HALO);
			expect(Number(halo!.getAttribute('stroke-width'))).toBeGreaterThan(Number(element.getAttribute('stroke-width')));
			expect(halo!.getAttribute('points') ?? halo!.getAttribute('x1')).toBe(element.getAttribute('points') ?? element.getAttribute('x1'));
		}
		// The marquee too.
		h.interaction.clearSelection();
		h.fire('pointerdown', 1000, 600);
		h.fire('pointermove', 900, 500);
		const marquee = h.interaction.overlay.querySelector('[data-cf="marquee"]')!;
		expect(marquee.previousElementSibling?.getAttribute('stroke')).toBe(OVERLAY_HALO);
		expect(marquee.previousElementSibling?.getAttribute('width')).toBe(marquee.getAttribute('width'));
		h.fire('pointerup', 900, 500);
	});

	it('setMessages updates the viewport label; announcements use localised type names and groups the group name', () => {
		const h = setup([rect('a', { x: 100, y: 100 }), rect('b', { x: 400, y: 100 })]);
		expect(h.host.getAttribute('aria-label')).toBe('Canvas editing area');
		h.interaction.setMessages({ viewport: 'キャンバス', selectionOne: '選択: {name}', groupName: 'グループ', nodeTypes: { shape: '図形', group: 'グループ' } });
		expect(h.host.getAttribute('aria-label')).toBe('キャンバス');
		h.interaction.setSelection(['a']);
		const live = h.host.querySelector('[data-cf-live]')!;
		expect(live.textContent).toBe('選択: 図形');
		h.interaction.setSelection(['a', 'b']);
		expect(h.key('g', { ctrlKey: true })).toBe(true);
		const [id] = h.interaction.selection;
		expect(findNode(h.store.get(), id!)!.node.name).toBe('グループ');
		expect(live.textContent).toBe('選択: グループ');
		// A host label is left alone.
		const own = document.createElement('div');
		own.setAttribute('aria-label', 'Mine');
		document.body.append(own);
		const other = createInteraction({ store: h.store, viewport: own, getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 1, enabled: true }) });
		other.setMessages({ viewport: 'Theirs' });
		expect(own.getAttribute('aria-label')).toBe('Mine');
		other.destroy();
		own.remove();
	});

	it('refresh prunes a selection the store no longer holds, from a store listener that runs first', () => {
		const store = createStore(single(twoRects()));
		const host = document.createElement('div');
		document.body.append(host);
		const seen: (readonly string[])[] = [];
		// A host listener registered before the interaction's own one (as the editor's is).
		store.subscribe(() => {
			interaction.refresh();
			seen.push(interaction.getState().selection);
		});
		const interaction: Interaction = createInteraction({ store, viewport: host, getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 1, enabled: true }) });
		cleanups.push(() => {
			interaction.destroy();
			host.remove();
		});
		interaction.setSelection(['a', 'b']);
		store.transact('remove', (draft) => {
			draft.scenes[0]!.layers[0]!.children.splice(0, 1);
		});
		expect(seen).toEqual([['b']]);
	});
});

describe('createInteraction: smart guides (CF-202)', () => {
	const guides = (h: Harness, attr = 'data-cf-guide') => [...h.interaction.overlay.querySelectorAll(`[${attr}]`)];

	it('on by default: a drag near another node snaps, draws a guide over a halo, and the guide goes on pointerup; one drag is one undo entry', () => {
		const h = setup(twoRects(), 0.5, {});
		expect(h.interaction.snapping).toBe(true);
		expect(h.interaction.getState().snapping).toBe(true);
		const start = h.store.get();
		// a (100, 100) 100 x 50 dragged by (193, 5): right edge 393 is 7 scene px (3.5 screen px) from b.left 400.
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 250, 128);
		h.fire('pointermove', 343, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		const lines = guides(h);
		const vertical = lines.find((el) => el.getAttribute('data-cf-guide') === 'x')!;
		expect(vertical, 'vertical guide').toBeDefined();
		expect(vertical.getAttribute('stroke')).toBe(GUIDE_STROKE);
		expect(GUIDE_STROKE).not.toBe(OVERLAY_STROKE);
		// Scene x 400 at display scale 0.5, spanning the dragged box and b (y 100..150).
		expect(Number(vertical.getAttribute('x1'))).toBe(200);
		expect(Number(vertical.getAttribute('y1'))).toBe(50);
		expect(Number(vertical.getAttribute('y2'))).toBe(75);
		const halo = vertical.previousElementSibling!;
		expect(halo.getAttribute('stroke')).toBe(OVERLAY_HALO);
		expect(Number(halo.getAttribute('stroke-width'))).toBeGreaterThan(Number(vertical.getAttribute('stroke-width')));
		// Top edges aligned too: a horizontal guide at y 100.
		expect(lines.some((el) => el.getAttribute('data-cf-guide') === 'y' && Number(el.getAttribute('y1')) === 50)).toBe(true);
		h.fire('pointerup', 343, 130);
		expect(guides(h)).toEqual([]);
		expect(h.interaction.overlay.querySelector('[data-cf="guides"]')!.childElementCount).toBe(0);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		expect(h.store.history()).toHaveLength(1);
		expect(h.commits).toHaveLength(1);
		expect(h.store.undo()).toBe(true);
		expect(h.store.get()).toEqual(start);
		// Guides are never announced.
		expect(h.host.querySelector('[data-cf-live]')!.textContent).toBe('1 element selected: Box A');
	});

	it('Escape cancels the drag and removes the guides', () => {
		const h = setup(twoRects(), 0.5, {});
		const start = h.store.get();
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 343, 130);
		expect(guides(h).length).toBeGreaterThan(0);
		expect(h.key('Escape')).toBe(true);
		expect(guides(h)).toEqual([]);
		expect(h.store.get()).toBe(start);
		h.fire('pointerup', 343, 130);
		expect(h.store.history()).toEqual([]);
	});

	it('a guide-free move is untouched; the threshold is 6 screen px whatever the zoom', () => {
		// At display scale 2 the threshold is 3 scene px: 7 px short of b.left does not snap.
		const h = setup(twoRects(), 2, {});
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 343, 140);
		expect(node(h, 'a').transform).toMatchObject({ x: 293, y: 115 });
		expect(guides(h)).toEqual([]);
		// 2 px short snaps.
		h.fire('pointermove', 348, 140);
		expect(node(h, 'a').transform.x).toBe(300);
		h.fire('pointerup', 348, 140);
	});

	it('Ctrl/Cmd held during the move disables snapping for that move', () => {
		const h = setup(twoRects(), 0.5, {});
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 343, 130, { ctrlKey: true });
		expect(node(h, 'a').transform).toMatchObject({ x: 293, y: 105 });
		expect(guides(h)).toEqual([]);
		h.fire('pointermove', 343, 130, { metaKey: true });
		expect(node(h, 'a').transform.x).toBe(293);
		h.fire('pointermove', 343, 130);
		expect(node(h, 'a').transform.x).toBe(300);
		h.fire('pointerup', 343, 130);
	});

	it('resizing snaps the moved edge exactly and draws its guide', () => {
		const h = setup(twoRects(), 0.5, {});
		h.interaction.setSelection(['a']);
		const e = handleScene(h, 'e');
		h.fire('pointerdown', e[0], e[1], {}, h.interaction.overlay.querySelector('[data-cf-handle="e"]')!);
		h.fire('pointermove', 300, 125);
		h.fire('pointermove', 392, 125);
		expect(node(h, 'a')).toMatchObject({ width: 300, transform: { x: 100 } });
		expect(guides(h).some((el) => el.getAttribute('data-cf-guide') === 'x' && Number(el.getAttribute('x1')) === 200)).toBe(true);
		h.fire('pointerup', 392, 125);
		expect(guides(h)).toEqual([]);
		expect(h.store.history()).toHaveLength(1);
	});

	it('draws equal-spacing markers', () => {
		// a 100..200, b 400..500 (gap 200) on y 100..150: dragging c to x 698 snaps to 700 (gap 200 after b).
		const h = setup([rect('a', { x: 100, y: 100 }), rect('b', { x: 400, y: 100 }), rect('c', { x: 700, y: 400 })], 0.5, {});
		h.fire('pointerdown', 750, 425);
		h.fire('pointermove', 748, 200);
		h.fire('pointermove', 748, 130);
		expect(node(h, 'c').transform).toMatchObject({ x: 700, y: 100 });
		const markers = guides(h, 'data-cf-spacing');
		expect(markers).toHaveLength(2);
		expect(markers.map((el) => [Number(el.getAttribute('x1')) * 2, Number(el.getAttribute('x2')) * 2])).toEqual([
			[200, 400],
			[500, 700]
		]);
		expect(markers.every((el) => el.getAttribute('stroke') === GUIDE_STROKE && el.previousElementSibling?.getAttribute('stroke') === OVERLAY_HALO)).toBe(true);
		expect(guides(h, 'data-cf-spacing-tick')).toHaveLength(4);
		h.fire('pointerup', 748, 130);
		expect(guides(h, 'data-cf-spacing')).toEqual([]);
	});

	it('setSnapping turns snapping off and on and publishes it; smartGuides: false starts off', () => {
		const h = setup(twoRects(), 0.5, {});
		h.interaction.setSnapping(false);
		expect(h.interaction.snapping).toBe(false);
		expect(h.states.at(-1)!.snapping).toBe(false);
		h.drag([150, 125], [343, 130]);
		expect(node(h, 'a').transform).toMatchObject({ x: 293, y: 105 });
		h.interaction.setSnapping(true);
		expect(h.states.at(-1)!.snapping).toBe(true);
		h.drag([343, 130], [353, 130]);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		const off = setup(twoRects(), 0.5, { smartGuides: false });
		expect(off.interaction.getState().snapping).toBe(false);
		off.drag([150, 125], [343, 130]);
		expect(node(off, 'a').transform).toMatchObject({ x: 293, y: 105 });
	});

	it('setSnapping during a drag: off clears the guides at once, on starts snapping from the next move', () => {
		const h = setup(twoRects(), 0.5, {});
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 343, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		expect(guides(h).length).toBeGreaterThan(0);
		h.interaction.setSnapping(false);
		// No stale guides, even before the pointer moves again.
		expect(guides(h)).toEqual([]);
		h.fire('pointermove', 343, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 293, y: 105 });
		expect(guides(h)).toEqual([]);
		h.fire('pointerup', 343, 130);
		expect(h.store.history()).toHaveLength(1);
		// A drag that starts with snapping off collects its targets once snapping is turned on.
		h.fire('pointerdown', 343, 130);
		h.fire('pointermove', 320, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 270, y: 105 });
		h.interaction.setSnapping(true);
		// Right edge 391 is 9 scene px (4.5 screen px) from b.left; top 105 is 5 from b.top.
		h.fire('pointermove', 341, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		expect(guides(h).length).toBeGreaterThan(0);
		h.fire('pointerup', 341, 130);
		expect(guides(h)).toEqual([]);
		expect(h.store.history()).toHaveLength(2);
	});

	it('keyboard nudges never snap', () => {
		const h = setup([rect('a', { x: 100, y: 100 }), rect('b', { x: 202, y: 300 })], 0.5, {});
		h.interaction.setSelection(['a']);
		h.key('ArrowRight');
		expect(node(h, 'a').transform.x).toBe(101);
	});

	it('a host snap hook replaces the built-in guides and follows setSnapping', () => {
		const seen: SnapProposal[] = [];
		const h = setup(twoRects(), 0.5, {
			snap: (p) => {
				seen.push(p);
				return { ...p, delta: { x: Math.round(p.delta.x / 50) * 50, y: 0 } };
			}
		});
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 343, 130);
		expect(node(h, 'a').transform).toMatchObject({ x: 300, y: 100 });
		expect(guides(h)).toEqual([]);
		h.fire('pointerup', 343, 130);
		expect(seen.length).toBeGreaterThan(0);
		h.interaction.setSnapping(false);
		const calls = seen.length;
		h.drag([350, 125], [373, 140]);
		expect(seen.length).toBe(calls);
		expect(node(h, 'a').transform).toMatchObject({ x: 323, y: 115 });
	});

	it('resets cursor and drag state when startGesture fails or the document is replaced mid-drag', () => {
		const h = setup(twoRects());
		// Active external gesture causes startGesture to fail once drag threshold passes.
		const active = h.store.beginGesture('external');
		h.host.style.cursor = 'grabbing';
		h.interaction.setSelection(['a']);
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 190, 125);
		expect(h.interaction.getState().gesture).toBeNull();
		// A subsequent pointermove does not resume a stale drag.
		h.fire('pointermove', 240, 125);
		expect(node(h, 'a').transform.x).toBe(100);
		active.cancel();
		h.host.style.cursor = '';

		// Replace mid-drag via pan/transform clears drag and cursor cleanly.
		h.interaction.setTool('pan');
		h.fire('pointerdown', 100, 100);
		h.fire('pointermove', 130, 100);
		expect(h.interaction.getState().gesture).toBe('pan');
		expect(h.host.style.cursor).toBe('grabbing');
		h.fire('pointercancel', 130, 100);
		expect(h.host.style.cursor).toBe('grab');

		h.interaction.setTool('select');
		h.interaction.setSelection(['a']);
		h.fire('pointerdown', 150, 125);
		h.fire('pointermove', 190, 125);
		expect(h.interaction.getState().gesture).toBe('move');
		h.store.replace(h.store.get());
		expect(h.interaction.getState().gesture).toBeNull();
	});
});
