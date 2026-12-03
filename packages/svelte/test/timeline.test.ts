import { createEditor, findNode, type CFDocument, type Editor, type Keyframe, type Node } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ja, ptBR, en, type MessageOverrides } from '../src/index.js';
import EasingHarness from './EasingHarness.svelte';
import Harness from './Harness.svelte';
import TimelineHarness from './TimelineHarness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-306: the timeline panel (tracks, clip windows, keyframes, easing editor) and the Inspector's
// keyframe navigation, on a real editor and real DOM. Pointer drags are dispatched as pointer events
// at computed positions (the track maps 0..duration onto its width minus a 12 px pad each side).

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let editor: Editor | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.width = '800px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	editor?.destroy();
	editor = undefined;
	host.remove();
});

function rect(id: string, name: string, extra: Record<string, unknown> = {}): Node {
	return {
		id,
		name,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { x: 10, y: 10, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 20,
		height: 20,
		fill: '#4f6bed',
		...extra
	} as Node;
}

/** One 1-second scene at 25 fps (40 ms frames): Box A animates x (0 → 100 over 0..500 ms), Box B has a clip window 200..600, Box C is locked and fades out. */
function timelineDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'tl',
		title: 'Timeline',
		width: 200,
		height: 100,
		fps: 25,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [
			{
				id: 's',
				name: 'S',
				durationMs: 1000,
				layers: [
					{
						id: 'l',
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							rect('a', 'Box A', {
								transform: { x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 100 }] }, y: 10, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }
							}),
							rect('b', 'Box B', { clip: { startMs: 200, durationMs: 400 } }),
							rect('c', 'Box C', { locked: true, opacity: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1000, value: 0 }] } })
						]
					}
				]
			},
			{ id: 's2', name: 'S2', durationMs: 500, layers: [{ id: 'l2', name: 'Content', visible: true, locked: false, opacity: 1, children: [] }] }
		],
		audioTracks: []
	};
}

async function renderTimeline(options: { messages?: MessageOverrides; inspector?: boolean; document?: CFDocument } = {}): Promise<Editor> {
	const stage = document.createElement('div');
	stage.style.cssText = 'width: 200px; height: 100px';
	host.appendChild(stage);
	editor = await createEditor({ document: options.document ?? timelineDoc(), assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler(), mount: stage });
	component = mount(TimelineHarness, { target: host, props: { editor, messages: options.messages, inspector: options.inspector ?? false } });
	flushSync();
	return editor;
}

const node = (ed: Editor, id: string): Node => findNode(ed.getState().document, id)!.node;
const labels = (ed: Editor): string[] => ed.store.history().map((entry) => entry.label);
const row = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-cf-timeline-row="${id}"]`)!;
const track = (id: string): HTMLElement => row(id).querySelector<HTMLElement>('.cf-timeline__track')!;
const diamonds = (id: string): HTMLElement[] => [...row(id).querySelectorAll<HTMLElement>('[data-cf-keyframe]')];
const statusText = (): string => host.querySelector('[data-cf-timeline-status]')!.textContent ?? '';
const xKeyframes = (ed: Editor): Keyframe<number>[] => ((node(ed, 'a').transform.x as unknown as { keyframes: Keyframe<number>[] }).keyframes);

/** Client x of scene time `ms` on the (unzoomed, unscrolled) tracks. */
function xAt(ms: number): number {
	const ruler = host.querySelector<HTMLElement>('[data-cf-timeline-ruler]')!.getBoundingClientRect();
	return ruler.left + 12 + (ms / 1000) * (ruler.width - 24);
}

function pointer(target: Element, type: string, clientX: number, clientY: number, extra: PointerEventInit = {}): void {
	target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY, ...extra }));
	flushSync();
}

/** Press on `target` at time `from` (with `down` on the press), move to `to` in steps, release (`extra` on moves and release). */
function drag(target: HTMLElement, trackEl: HTMLElement, from: number, to: number, extra: PointerEventInit = {}, down: PointerEventInit = {}): void {
	const y = target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
	pointer(target, 'pointerdown', from, y, down);
	for (let i = 1; i <= 4; i++) pointer(trackEl, 'pointermove', from + ((to - from) * i) / 4, y, extra);
	pointer(trackEl, 'pointerup', to, y, extra);
}

function click(target: HTMLElement, extra: PointerEventInit = {}): void {
	const box = target.getBoundingClientRect();
	const x = box.left + box.width / 2;
	const y = box.top + box.height / 2;
	pointer(target, 'pointerdown', x, y, extra);
	pointer(target, 'pointerup', x, y, extra);
}

describe('Timeline rows (CF-306)', () => {
	it('lists the scene front to back with names, clip windows and keyframe diamonds; property rows open', async () => {
		const ed = await renderTimeline();
		const tree = page.getByRole('tree', { name: 'Tracks' });
		await expect.element(tree).toBeInTheDocument();
		const items = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
		expect(items.map((item) => item.dataset['cfTimelineRow'])).toEqual(['c', 'b', 'a']);
		expect(row('a').getAttribute('aria-label')).toMatch(/^Box A, rectangle, shown .+ to .+, 2 keyframes$/u);
		expect(row('b').getAttribute('aria-label')).toMatch(/^Box B, rectangle, shown 00:00\.2\d* to 00:00\.6\d*$/u);
		expect(row('c').getAttribute('aria-label')).toMatch(/, locked$/u);
		expect(diamonds('a')).toHaveLength(2);
		// One tab stop.
		expect(items.filter((item) => item.tabIndex === 0)).toHaveLength(1);
		// Clip bar spans the window.
		const bar = row('b').querySelector<HTMLElement>('[data-cf-clip]')!.getBoundingClientRect();
		expect(bar.left).toBeCloseTo(xAt(200), 0);
		expect(bar.right).toBeCloseTo(xAt(600), 0);
		// Open Box A: one property row "X of Box A".
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		expect(row('a').getAttribute('aria-expanded')).toBe('true');
		const property = row('a|transform.x');
		expect(property.getAttribute('aria-label')).toBe('X of Box A, 2 keyframes');
		expect(property.getAttribute('aria-level')).toBe('2');
		expect(diamonds('a|transform.x').map((item) => item.getBoundingClientRect().left + item.getBoundingClientRect().width / 2)).toEqual([expect.closeTo(xAt(0), 0), expect.closeTo(xAt(500), 0)]);
		// Visibility toggle: one undo step.
		await userEvent.click(row('b').querySelector<HTMLElement>('[data-cf-timeline-visible]')!);
		expect(node(ed, 'b').visible).toBe(false);
		expect(labels(ed)).toEqual(['set-visibility']);
	});

	it('is localised (ja, pt-BR)', async () => {
		await renderTimeline({ messages: ja });
		await expect.element(page.getByRole('tree', { name: 'トラック' })).toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'タイムライン' })).toBeInTheDocument();
		unmount(component!);
		component = mount(TimelineHarness, { target: host, props: { editor: editor!, messages: ptBR } });
		flushSync();
		await expect.element(page.getByRole('tree', { name: 'Faixas' })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: ptBR.timelineZoomIn })).toBeInTheDocument();
	});

	it('collapses, and virtualises long scenes (only visible rows in the DOM)', async () => {
		const doc = timelineDoc();
		const children = doc.scenes[0]!.layers[0]!.children;
		for (let i = 0; i < 200; i++) children.push(rect(`n${i}`, `Item ${i}`));
		await renderTimeline({ document: doc });
		const count = host.querySelectorAll('[role="treeitem"]').length;
		expect(count).toBeGreaterThan(5);
		expect(count).toBeLessThan(40);
		const toggle = page.getByRole('button', { name: 'Timeline' });
		await expect.element(toggle).toHaveAttribute('aria-expanded', 'true');
		await userEvent.click(toggle);
		await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(host.querySelector<HTMLElement>('.cf-timeline__body')!.hidden).toBe(true);
	});
});

describe('Timeline pointer editing (CF-306)', () => {
	it('moves and trims a clip window, each drag one undo step', async () => {
		const ed = await renderTimeline();
		const bar = row('b').querySelector<HTMLElement>('[data-cf-clip]')!;
		drag(bar, track('b'), xAt(400), xAt(500), { shiftKey: true });
		expect(node(ed, 'b').clip).toEqual({ startMs: expect.closeTo(300, -1), durationMs: 400 });
		expect(labels(ed)).toEqual(['timeline-move-clip']);
		// Trim the end edge to the scene end (clamped).
		const box = bar.getBoundingClientRect();
		drag(bar, track('b'), box.right - 2, xAt(1200));
		expect(node(ed, 'b').clip).toEqual({ startMs: expect.closeTo(300, -1), durationMs: 1000 - node(ed, 'b').clip!.startMs });
		expect(labels(ed)).toEqual(['timeline-move-clip', 'timeline-trim-clip-end']);
		ed.undo();
		ed.undo();
		expect(node(ed, 'b').clip).toEqual({ startMs: 200, durationMs: 400 });
	});

	it('snaps a clip edge to the playhead unless Shift is held', async () => {
		const ed = await renderTimeline();
		ed.timeline.seekLocal(320);
		flushSync();
		const bar = row('b').querySelector<HTMLElement>('[data-cf-clip]')!;
		// Start edge dragged to about 323 ms: snaps to the playhead at 320.
		drag(bar, track('b'), xAt(200) + 2, xAt(323) + 2);
		expect(node(ed, 'b').clip!.startMs).toBe(320);
		ed.undo();
		expect(node(ed, 'b').clip!.startMs).toBe(200);
		// The same drag with Shift held: no snapping, the edge stays where the pointer left it.
		drag(bar, track('b'), xAt(200) + 2, xAt(323) + 2, { shiftKey: true });
		expect(Math.abs(node(ed, 'b').clip!.startMs - 323)).toBeLessThanOrEqual(1);
	});

	it('drags the pressed keyframe along when Shift-pressing a selected one', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		const [first, second] = diamonds('a|transform.x');
		click(first!);
		click(second!, { shiftKey: true });
		// Shift-press on the selected 500 ms keyframe toggles it off, but a drag keeps both and moves both.
		drag(diamonds('a|transform.x')[1]!, track('a|transform.x'), xAt(500), xAt(700), { shiftKey: true }, { shiftKey: true });
		expect(xKeyframes(ed).map((frame) => Math.round(frame.atMs / 10) * 10)).toEqual([200, 700]);
		expect(diamonds('a|transform.x').every((item) => item.classList.contains('cf-timeline__diamond--selected'))).toBe(true);
		ed.undo();
		// Only the pressed keyframe selected: Shift-drag still moves it.
		click(diamonds('a|transform.x')[1]!);
		drag(diamonds('a|transform.x')[1]!, track('a|transform.x'), xAt(500), xAt(700), { shiftKey: true }, { shiftKey: true });
		expect(xKeyframes(ed).map((frame) => Math.round(frame.atMs / 10) * 10)).toEqual([0, 700]);
		expect(labels(ed)).toEqual(['timeline-move-keyframes']);
	});

	it('cancels a drag on Escape or lost pointer capture, restoring the document and the selection', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		const area = track('a|transform.x');
		const y = area.getBoundingClientRect().top + 14;
		click(diamonds('a|transform.x')[1]!);
		pointer(diamonds('a|transform.x')[1]!, 'pointerdown', xAt(500), y);
		pointer(area, 'pointermove', xAt(560), y, { shiftKey: true });
		pointer(area, 'pointermove', xAt(620), y, { shiftKey: true });
		expect(xKeyframes(ed)[1]!.atMs).toBeGreaterThan(600);
		row('a|transform.x').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		flushSync();
		pointer(area, 'pointerup', xAt(620), y);
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 500]);
		expect(labels(ed)).toEqual([]);
		expect(statusText()).toBe('Drag cancelled');
		// The selection is what it was before the drag.
		expect(diamonds('a|transform.x').map((item) => item.classList.contains('cf-timeline__diamond--selected'))).toEqual([false, true]);
		// A clip drag ends the same way when the pointer capture is lost.
		const bar = row('b').querySelector<HTMLElement>('[data-cf-clip]')!;
		const by = bar.getBoundingClientRect().top + 5;
		pointer(bar, 'pointerdown', xAt(400), by);
		pointer(track('b'), 'pointermove', xAt(450), by, { shiftKey: true });
		pointer(track('b'), 'pointermove', xAt(500), by, { shiftKey: true });
		expect(node(ed, 'b').clip!.startMs).toBeGreaterThan(250);
		track('b').dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }));
		flushSync();
		pointer(track('b'), 'pointerup', xAt(500), by);
		expect(node(ed, 'b').clip).toEqual({ startMs: 200, durationMs: 400 });
		// Escape also ends a marquee (no keyframe selected, nothing else to clear).
		const box = area.getBoundingClientRect();
		pointer(area, 'pointerdown', xAt(400), box.top + 2);
		pointer(area, 'pointermove', xAt(600), box.bottom - 2);
		expect(host.querySelector('[data-cf-timeline-marquee]')).not.toBeNull();
		row('a|transform.x').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		flushSync();
		expect(host.querySelector('[data-cf-timeline-marquee]')).toBeNull();
		pointer(area, 'pointerup', xAt(600), box.bottom - 2);
		expect(diamonds('a|transform.x').map((item) => item.classList.contains('cf-timeline__diamond--selected'))).toEqual([false, true]);
		expect(labels(ed)).toEqual([]);
	});

	it('lets a finger swipe over the tracks scroll instead of dragging', async () => {
		const ed = await renderTimeline();
		const trackEl = track('a');
		expect(getComputedStyle(trackEl).touchAction).toBe('pan-x pan-y');
		expect(getComputedStyle(diamonds('a')[0]!).touchAction).toBe('none');
		// Box A has no own clip: its bar spans the scene. A touch swipe over it neither moves it nor draws a marquee.
		const bar = row('a').querySelector<HTMLElement>('[data-cf-clip]')!;
		const y = bar.getBoundingClientRect().top + 5;
		const touch = { pointerType: 'touch' };
		pointer(bar, 'pointerdown', xAt(300), y, touch);
		pointer(trackEl, 'pointermove', xAt(500), y, touch);
		pointer(trackEl, 'pointerup', xAt(500), y, touch);
		expect(labels(ed)).toEqual([]);
		expect(node(ed, 'a').clip).toBeUndefined();
		// Box B's own (unselected) window does not move either, and an empty part of its track draws no marquee.
		const other = row('b').querySelector<HTMLElement>('[data-cf-clip]')!;
		const by = other.getBoundingClientRect().top + 5;
		pointer(other, 'pointerdown', xAt(400), by, touch);
		pointer(track('b'), 'pointermove', xAt(500), by, touch);
		pointer(track('b'), 'pointerup', xAt(500), by, touch);
		pointer(track('b'), 'pointerdown', xAt(800), by, touch);
		pointer(track('b'), 'pointermove', xAt(900), by + 8, touch);
		expect(host.querySelector('[data-cf-timeline-marquee]')).toBeNull();
		pointer(track('b'), 'pointerup', xAt(900), by + 8, touch);
		expect(node(ed, 'b').clip).toEqual({ startMs: 200, durationMs: 400 });
		expect(labels(ed)).toEqual([]);
		// A tap selects the clip window; then the finger drags it.
		pointer(bar, 'pointerdown', xAt(300), y, touch);
		pointer(bar, 'pointerup', xAt(300), y, touch);
		expect(row('a').getAttribute('aria-label')).toMatch(/clip window selected/u);
		expect(getComputedStyle(bar).touchAction).toBe('none');
		drag(bar, trackEl, xAt(0) + 2, xAt(100) + 2, { ...touch, shiftKey: true }, touch);
		expect(labels(ed)).toEqual(['timeline-trim-clip-start']);
		expect(Math.abs(node(ed, 'a').clip!.startMs - 100)).toBeLessThanOrEqual(1);
	});

	it('selects keyframes (click, Shift-click, marquee) and drags them as one undo step', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		const [first, second] = diamonds('a|transform.x');
		click(second!);
		expect(second!.classList.contains('cf-timeline__diamond--selected')).toBe(true);
		expect(statusText()).toBe('1 keyframe selected');
		click(first!, { shiftKey: true });
		expect(diamonds('a|transform.x').every((item) => item.classList.contains('cf-timeline__diamond--selected'))).toBe(true);
		// Drag the selection right by 200 ms (Shift: no snapping): both move by the pointer's distance.
		drag(diamonds('a|transform.x')[1]!, track('a|transform.x'), xAt(500), xAt(700), { shiftKey: true });
		const moved = xKeyframes(ed).map((frame) => frame.atMs);
		expect(moved[1]! - moved[0]!).toBe(500);
		expect(Math.abs(moved[0]! - 200)).toBeLessThanOrEqual(2);
		expect(statusText()).toMatch(/^2 keyframes moved; the first is at /u);
		expect(labels(ed)).toEqual(['timeline-move-keyframes']);
		ed.undo();
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 500]);
		// Marquee around the second keyframe only.
		flushSync();
		const area = track('a|transform.x');
		const box = area.getBoundingClientRect();
		pointer(area, 'pointerdown', xAt(400), box.top + 2);
		pointer(area, 'pointermove', xAt(450), box.top + 10);
		expect(host.querySelector('[data-cf-timeline-marquee]')).not.toBeNull();
		pointer(area, 'pointermove', xAt(600), box.bottom - 2);
		pointer(area, 'pointerup', xAt(600), box.bottom - 2);
		expect(diamonds('a|transform.x').map((item) => item.classList.contains('cf-timeline__diamond--selected'))).toEqual([false, true]);
	});

	it('does not edit a locked element', async () => {
		const ed = await renderTimeline();
		const [diamond] = diamonds('c');
		drag(diamond!, track('c'), xAt(0), xAt(300));
		expect(labels(ed)).toEqual([]);
		expect(statusText()).toBe('Box C is locked.');
	});

	it('scrubs the playhead on the ruler (slider)', async () => {
		const ed = await renderTimeline();
		const ruler = host.querySelector<HTMLElement>('[data-cf-timeline-ruler]')!;
		const y = ruler.getBoundingClientRect().top + 5;
		pointer(ruler, 'pointerdown', xAt(250), y);
		expect(ed.getState().sceneLocalMs).toBeCloseTo(250, -1);
		pointer(ruler, 'pointermove', xAt(750), y);
		pointer(ruler, 'pointerup', xAt(750), y);
		expect(ed.getState().sceneLocalMs).toBeCloseTo(750, -1);
		const slider = page.getByRole('slider', { name: 'Playhead in this scene' });
		await expect.element(slider).toHaveAttribute('aria-valuemax', '1000');
		await userEvent.keyboard('{Home}');
		expect(ed.getState().sceneLocalMs).toBe(0);
		await userEvent.keyboard('{ArrowRight}');
		expect(ed.getState().sceneLocalMs).toBe(40);
		expect(ed.store.history()).toHaveLength(0);
	});
});

describe('Timeline keyboard (CF-306)', () => {
	it('moves between rows, selects, nudges, adds and deletes keyframes; each command one undo step', async () => {
		const ed = await renderTimeline();
		row('c').focus();
		await userEvent.keyboard('{ArrowDown}{ArrowDown}');
		expect(document.activeElement).toBe(row('a'));
		await userEvent.keyboard('{ArrowRight}');
		expect(row('a').getAttribute('aria-expanded')).toBe('true');
		await userEvent.keyboard('{ArrowDown}');
		expect(document.activeElement).toBe(row('a|transform.x'));
		// Alt+Right: playhead to the next keyframe (500) and select it.
		await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
		expect(ed.getState().sceneLocalMs).toBe(500);
		expect(row('a|transform.x').getAttribute('aria-label')).toBe('X of Box A, 2 keyframes, 1 selected');
		// Arrows: one frame (40 ms), Shift: 10 frames; repeated nudges coalesce.
		await userEvent.keyboard('{ArrowRight}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 520]);
		await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 120]);
		expect(labels(ed)).toEqual(['timeline-nudge-keyframes']);
		// End: to the last ms the playhead reaches in this scene (999; its end belongs to the next scene).
		await userEvent.keyboard('{End}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 999]);
		// Escape clears the selection; K adds a keyframe at the playhead holding the sampled value.
		await userEvent.keyboard('{Escape}');
		ed.timeline.seekLocal(500);
		flushSync();
		await userEvent.keyboard('k');
		expect(xKeyframes(ed)).toEqual([{ atMs: 0, value: 0 }, { atMs: 500, value: expect.closeTo((100 * 500) / 999, 6) }, { atMs: 999, value: 100 }]);
		expect(labels(ed).at(-1)).toBe('timeline-add-keyframe');
		expect(statusText()).toMatch(/^Keyframe added at /u);
		// Delete removes the selected (new) keyframe.
		await userEvent.keyboard('{Delete}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 999]);
		expect(labels(ed).at(-1)).toBe('timeline-delete-keyframes');
		// Copy both (Ctrl+A selects the row's keyframes), paste at the playhead (500): the copy past the end is skipped.
		await userEvent.keyboard('{Control>}a{/Control}');
		await userEvent.keyboard('{Control>}c{/Control}');
		expect(statusText()).toBe('2 keyframes copied');
		ed.timeline.seekLocal(500);
		flushSync();
		await userEvent.keyboard('{Control>}v{/Control}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 500, 999]);
		expect(labels(ed).at(-1)).toBe('timeline-paste-keyframes');
	});

	it('keeps the tree keys on a row that holds no selected keyframe', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		click(diamonds('a|transform.x')[1]!);
		// The press focuses its row after a tick; then move the focus away.
		await new Promise((resolve) => setTimeout(resolve, 0));
		// Box C (top row, collapsed, locked but expandable): Right opens it and moves nothing.
		row('c').focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(row('c').getAttribute('aria-expanded')).toBe('true');
		await userEvent.keyboard('{ArrowLeft}');
		expect(row('c').getAttribute('aria-expanded')).toBe('false');
		await userEvent.keyboard('{Enter}');
		expect(row('c').getAttribute('aria-expanded')).toBe('true');
		expect(host.querySelector('[role="dialog"]')).toBeNull();
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 500]);
		expect(labels(ed)).toEqual([]);
		// On the row that holds it, Right moves the selected keyframe.
		row('a|transform.x').focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 520]);
	});

	it('selects a clip window with Space and moves it with the arrows, [ ] set its edges', async () => {
		const ed = await renderTimeline();
		row('c').focus();
		await userEvent.keyboard('{ArrowDown}');
		await userEvent.keyboard(' ');
		expect(row('b').getAttribute('aria-label')).toMatch(/clip window selected/u);
		await userEvent.keyboard('{ArrowRight}{ArrowRight}');
		expect(node(ed, 'b').clip).toEqual({ startMs: 280, durationMs: 400 });
		expect(labels(ed)).toEqual(['timeline-nudge-clip']);
		ed.timeline.seekLocal(800);
		flushSync();
		await userEvent.keyboard(']');
		expect(node(ed, 'b').clip).toEqual({ startMs: 280, durationMs: 520 });
		await userEvent.keyboard('{Delete}');
		expect(node(ed, 'b').clip).toBeUndefined();
		expect(statusText()).toBe('Box B shown for the whole scene');
	});
});

describe('Easing editor (CF-306)', () => {
	it('applies presets and a validated cubic-bezier, one undo step each; Escape returns focus', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		row('a|transform.x').focus();
		await userEvent.keyboard('{Control>}a{/Control}');
		await userEvent.keyboard('{Enter}');
		const dialog = page.getByRole('dialog', { name: 'Keyframe easing' });
		await expect.element(dialog).toBeVisible();
		await userEvent.click(dialog.getByRole('button', { name: 'Ease in', exact: true }));
		expect(xKeyframes(ed).map((frame) => frame.easing)).toEqual(['ease_in', 'ease_in']);
		await expect.element(dialog.getByRole('button', { name: 'Ease in', exact: true })).toHaveAttribute('aria-pressed', 'true');
		// x1 out of range: marked invalid, Apply disabled, nothing written.
		const x1 = dialog.getByRole('textbox', { name: 'x1' });
		await userEvent.fill(x1, '1.5');
		await expect.element(x1).toHaveAttribute('aria-invalid', 'true');
		await expect.element(dialog.getByText('x1 must be between 0 and 1.')).toBeVisible();
		await expect.element(dialog.getByRole('button', { name: 'Apply curve' })).toBeDisabled();
		await userEvent.fill(x1, 'abc');
		await expect.element(dialog.getByText('x1 must be a number.')).toBeVisible();
		await userEvent.fill(x1, '0.25');
		await userEvent.fill(dialog.getByRole('textbox', { name: 'y2' }), '1.4');
		await userEvent.click(dialog.getByRole('button', { name: 'Apply curve' }));
		expect(xKeyframes(ed)[0]!.easing).toEqual({ cubicBezier: [0.25, 0, 0.67, 1.4] });
		// The handles are sliders named for a11y; arrows move them (draft), Enter applies.
		const handle = dialog.getByRole('slider', { name: 'First handle' });
		await expect.element(handle).toHaveAttribute('aria-valuetext', 'x 0.25, y 0');
		(handle.element() as SVGElement).focus();
		await userEvent.keyboard('{ArrowUp}{Enter}');
		expect(xKeyframes(ed)[0]!.easing).toEqual({ cubicBezier: [0.25, 0.01, 0.67, 1.4] });
		expect(labels(ed)).toEqual(['timeline-easing', 'timeline-easing', 'timeline-easing']);
		await userEvent.keyboard('{Escape}');
		await expect.element(dialog).not.toBeInTheDocument();
		expect(document.activeElement).toBe(row('a|transform.x'));
		ed.undo();
		expect(xKeyframes(ed)[0]!.easing).toEqual({ cubicBezier: [0.25, 0, 0.67, 1.4] });
	});

	it('drags a curve handle as a draft and applies on release', async () => {
		const ed = await renderTimeline();
		ed.timeline.setEasing([{ nodeId: 'a', property: 'transform.x', atMs: 0 }], 'linear');
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		// Double-click on a keyframe opens the editor (the press captures the pointer, so the event targets the track).
		click(diamonds('a|transform.x')[0]!);
		click(diamonds('a|transform.x')[0]!);
		await new Promise((resolve) => setTimeout(resolve, 0));
		track('a|transform.x').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		flushSync();
		await expect.element(page.getByRole('dialog', { name: 'Keyframe easing' })).toBeVisible();
		// Focus starts on the current preset.
		expect(document.activeElement).toBe(host.querySelector('[data-cf-easing-preset="linear"]'));
		const handle = host.querySelector<SVGElement>('[data-cf-easing-handle="1"]')!;
		const square = host.querySelector<SVGElement>('.cf-easing__square')!.getBoundingClientRect();
		const box = handle.getBoundingClientRect();
		pointer(handle, 'pointerdown', box.left + box.width / 2, box.top + box.height / 2);
		pointer(handle, 'pointermove', square.left + square.width * 0.5, square.top + square.height * 0.5);
		pointer(handle, 'pointerup', square.left + square.width * 0.5, square.top + square.height * 0.5);
		const easing = xKeyframes(ed)[0]!.easing as { cubicBezier: number[] };
		expect(easing.cubicBezier[2]).toBeCloseTo(0.5, 1);
		expect(easing.cubicBezier[3]).toBeCloseTo(0.5, 1);
		const path = host.querySelector('[data-cf-easing-path]')!.getAttribute('d')!;
		expect(path.startsWith('M')).toBe(true);
	});
	it('keeps the easing popover inside the window when the panel sits at the bottom', async () => {
		host.style.cssText = 'position: fixed; left: 0; bottom: 0; width: 800px; max-height: 160px; overflow: hidden';
		await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		click(diamonds('a|transform.x')[0]!);
		click(diamonds('a|transform.x')[0]!);
		await new Promise((resolve) => setTimeout(resolve, 0));
		track('a|transform.x').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		flushSync();
		await expect.element(page.getByRole('dialog', { name: 'Keyframe easing' })).toBeVisible();
		await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
		const box = host.querySelector<HTMLElement>('[data-cf-timeline-popover]')!.getBoundingClientRect();
		expect(box.bottom).toBeLessThanOrEqual(window.innerHeight - 7);
		expect(box.top).toBeGreaterThanOrEqual(7);
	});
});

describe('Inspector keyframe navigation (CF-306)', () => {
	it('moves the playhead between keyframes and toggles one at the playhead', async () => {
		const ed = await renderTimeline({ inspector: true });
		ed.select(['a']);
		flushSync();
		const toggle = page.getByRole('button', { name: 'Keyframe of X at the playhead' });
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(page.getByRole('button', { name: 'Next keyframe of X' }));
		expect(ed.getState().sceneLocalMs).toBe(500);
		ed.timeline.seekLocal(250);
		flushSync();
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		await userEvent.click(toggle);
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 250, 500]);
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(toggle);
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0, 500]);
		expect(labels(ed)).toEqual(['timeline-add-keyframe', 'timeline-remove-keyframe']);
		// A static field: the toggle makes it keyframed.
		await userEvent.click(page.getByRole('button', { name: 'Keyframe of Y at the playhead' }));
		expect(node(ed, 'a').transform.y).toEqual({ keyframes: [{ atMs: 250, value: 10 }] });
		await userEvent.click(page.getByRole('button', { name: 'Previous keyframe of X' }));
		expect(ed.getState().sceneLocalMs).toBe(0);
	});
});

describe('Timeline in Studio (CF-306)', () => {
	it('sits under the stage, and fits a 375 px wide page with sideways scrolling', async () => {
		host.style.width = '375px';
		host.style.height = '900px';
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: {
				document: timelineDoc(),
				assets: noAssets,
				fonts: noFonts,
				onready: (value: Editor) => {
					box.editor = value;
				},
				options: { resolution: 1, scheduler: manualScheduler() },
				timelineOpen: true
			}
		});
		await expect.poll(() => box.editor?.overlay?.isConnected, { timeout: 10_000 }).toBe(true);
		flushSync();
		const timeline = host.querySelector<HTMLElement>('[data-cf-timeline]')!;
		expect(timeline).not.toBeNull();
		// Under the stage, above the playback bar.
		const stage = host.querySelector<HTMLElement>('.cf-studio__body')!.getBoundingClientRect();
		expect(timeline.getBoundingClientRect().top).toBeGreaterThanOrEqual(stage.bottom - 1);
		await userEvent.click(page.getByRole('button', { name: 'Zoom in' }));
		await userEvent.click(page.getByRole('button', { name: 'Zoom in' }));
		const scroller = host.querySelector<HTMLElement>('[data-cf-timeline-scroller]')!;
		expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
		expect(timeline.getBoundingClientRect().width).toBeLessThanOrEqual(375);
	});
});

/** WCAG relative luminance of an sRGB colour (channels 0..1). */
function luminance([r, g, b]: number[]): number {
	const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
}

/** A computed colour (`rgb()`, `rgba()` or `color(srgb ...)`) as [r, g, b, a], channels 0..1. */
function parseColor(text: string): number[] {
	const srgb = /color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/u.exec(text);
	if (srgb) return [Number(srgb[1]), Number(srgb[2]), Number(srgb[3]), srgb[4] === undefined ? 1 : Number(srgb[4])];
	const rgb = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/u.exec(text);
	if (!rgb) throw new Error(`unparsed colour ${text}`);
	return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, rgb[4] === undefined ? 1 : Number(rgb[4])];
}

describe('Timeline details (CF-306)', () => {
	it('puts the collapse button inside the panel heading', async () => {
		await renderTimeline();
		const heading = page.getByRole('heading', { name: 'Timeline' }).element();
		expect(heading.tagName).toBe('H3');
		const toggle = heading.querySelector('[data-cf-timeline-toggle]');
		expect(toggle?.getAttribute('aria-expanded')).toBe('true');
		expect(toggle?.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
	});

	it('zooms with Ctrl/Cmd+wheel in proportion to the wheel delta', async () => {
		await renderTimeline();
		const scroller = host.querySelector<HTMLElement>('[data-cf-timeline-scroller]')!;
		const canvasWidth = (): number => parseFloat(host.querySelector<HTMLElement>('.cf-timeline__canvas')!.style.width);
		const wheel = (init: WheelEventInit): WheelEvent => {
			const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: scroller.getBoundingClientRect().left + 300, ...init });
			scroller.dispatchEvent(event);
			flushSync();
			return event;
		};
		const fit = canvasWidth();
		// Without a modifier the wheel scrolls as usual.
		expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(false);
		expect(canvasWidth()).toBe(fit);
		// A mouse notch zooms in by about a quarter; Cmd works like Ctrl.
		expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
		const notch = canvasWidth();
		expect(notch).toBeGreaterThan(fit * 1.15);
		await userEvent.click(page.getByRole('button', { name: 'Fit' }));
		expect(canvasWidth()).toBe(fit);
		// A trackpad pinch: many small deltas zoom a little each, not a notch each.
		for (let i = 0; i < 10; i++) wheel({ deltaY: -2, metaKey: true });
		const pinch = canvasWidth();
		expect(pinch).toBeGreaterThan(fit);
		expect(pinch).toBeLessThan(fit * 1.15);
	});

	it('draws a long audio clip only inside the scene, so Fit leaves nothing to scroll; Space and arrows move a clip', async () => {
		const doc = timelineDoc();
		doc.assets = { aud: { id: 'aud', kind: 'audio', src: 'asset:a.webm', mime: 'audio/webm', durationMs: 5000 } } as CFDocument['assets'];
		doc.audioTracks = [{ id: 'music', name: 'Music', clips: [{ assetId: 'aud', startMs: 0, trimInMs: 0, durationMs: 1500, volume: 1 }] }];
		const ed = await renderTimeline({ document: doc });
		const scroller = host.querySelector<HTMLElement>('[data-cf-timeline-scroller]')!;
		expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
		const bar = row('audio|music').querySelector<HTMLElement>('[data-cf-audio-clip]')!.getBoundingClientRect();
		expect(bar.right).toBeCloseTo(xAt(1000), 0);
		expect(row('audio|music').getAttribute('aria-label')).toBe('Music, audio track, 1 clip in this scene');
		row('audio|music').focus();
		await userEvent.keyboard(' ');
		expect(row('audio|music').getAttribute('aria-label')).toMatch(/^Music, audio track, 1 clip in this scene, clip 1 selected, starts at 00:00\.0+$/u);
		await userEvent.keyboard('{ArrowRight}{Shift>}{ArrowRight}{/Shift}');
		expect(ed.getState().document.audioTracks[0]!.clips[0]!.startMs).toBe(440);
		expect(labels(ed)).toEqual(['timeline-nudge-audio-clip']);
		expect(statusText()).toMatch(/^Music: the clip starts at /u);
		await userEvent.keyboard('{ArrowLeft}');
		expect(ed.getState().document.audioTracks[0]!.clips[0]!.startMs).toBe(400);
		// Space again: past the last clip, none is selected and the arrows do nothing.
		await userEvent.keyboard(' ');
		await userEvent.keyboard('{ArrowRight}');
		expect(ed.getState().document.audioTracks[0]!.clips[0]!.startMs).toBe(400);
	});

	it('marks the part of a row that the clip window of its group hides', async () => {
		const doc = timelineDoc();
		const children = doc.scenes[0]!.layers[0]!.children;
		children.push({ id: 'g', name: 'Group', type: 'group', visible: true, locked: false, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, clip: { startMs: 0, durationMs: 300 }, children: [rect('k', 'Kid')] } as Node);
		await renderTimeline({ document: doc });
		expect(row('k').getAttribute('aria-label')).toMatch(/^Kid, rectangle, shown 00:00\.\d+ to 00:01\.\d+, its group shows it only from 00:00\.\d+ to 00:00\.3\d*$/u);
		const limited = row('k').querySelector<HTMLElement>('[data-cf-timeline-limited]')!.getBoundingClientRect();
		expect(limited.left).toBeCloseTo(xAt(300), 0);
		expect(limited.right).toBeCloseTo(xAt(1000), 0);
		expect(row('g').querySelector('[data-cf-timeline-limited]')).toBeNull();
	});

	it('outlines clip windows with at least 3:1 contrast against the panel', async () => {
		await renderTimeline();
		const panel = parseColor(getComputedStyle(host.querySelector<HTMLElement>('[data-cf-timeline-scroller]')!).backgroundColor);
		for (const id of ['a', 'b']) {
			const [r, g, b, alpha] = parseColor(getComputedStyle(row(id).querySelector<HTMLElement>('[data-cf-clip]')!).borderTopColor);
			const blended = [r!, g!, b!].map((channel, i) => channel * alpha! + panel[i]! * (1 - alpha!));
			const [hi, lo] = [luminance(blended), luminance(panel)].sort((x, y) => y - x);
			expect((hi! + 0.05) / (lo! + 0.05)).toBeGreaterThanOrEqual(3);
		}
	});

	it('shows a keyframe on the end of a scene that is not the last at the playhead’s last ms', async () => {
		const doc = timelineDoc();
		const a = doc.scenes[0]!.layers[0]!.children[0]!;
		(a.transform as unknown as Record<string, unknown>)['x'] = { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] };
		const ed = await renderTimeline({ inspector: true, document: doc });
		ed.select(['a']);
		flushSync();
		// X ends at 1000 ms, the end of a scene followed by another: the playhead stops at 999 and the toggle sees it there.
		await userEvent.click(page.getByRole('button', { name: 'Next keyframe of X' }));
		expect(ed.getState().sceneLocalMs).toBe(999);
		const toggle = page.getByRole('button', { name: 'Keyframe of X at the playhead' });
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(toggle);
		expect(xKeyframes(ed).map((frame) => frame.atMs)).toEqual([0]);
		expect(labels(ed)).toEqual(['timeline-remove-keyframe']);
	});

	it('cancels an active timeline drag on unmount and handles ruler lostpointercapture', async () => {
		const ed = await renderTimeline();
		await userEvent.click(page.getByRole('button', { name: 'Expand Box A' }));
		const area = track('a|transform.x');
		const y = area.getBoundingClientRect().top + 14;
		pointer(diamonds('a|transform.x')[1]!, 'pointerdown', xAt(500), y);
		pointer(area, 'pointermove', xAt(560), y, { shiftKey: true });
		expect(ed.store.activeGesture()).not.toBeNull();
		unmount(component!);
		component = undefined;
		expect(ed.store.activeGesture()).toBeNull();

		component = mount(TimelineHarness, { target: host, props: { editor: ed } });
		flushSync();
		const ruler = host.querySelector<HTMLElement>('[data-cf-timeline-ruler]')!;
		const rulerBox = ruler.getBoundingClientRect();
		pointer(ruler, 'pointerdown', rulerBox.left + 20, rulerBox.top + 8);
		ruler.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true }));
		const msBefore = ed.getState().sceneLocalMs;
		pointer(ruler, 'pointermove', rulerBox.right - 20, rulerBox.top + 8);
		expect(ed.getState().sceneLocalMs).toBe(msBefore);
	});

	it('EasingEditor syncs external value changes, ignores zero-width SVGs and cancels on lostpointercapture', () => {
		let setVal: ((next: 'linear' | 'ease_in') => void) | undefined;
		const applied: unknown[] = [];
		const easingHost = document.createElement('div');
		host.appendChild(easingHost);
		const easingComp = mount(EasingHarness, {
			target: easingHost,
			props: {
				initial: 'linear',
				m: en,
				onapply: (v) => applied.push(v),
				onclose: () => {},
				onready: (s) => (setVal = s as (next: 'linear' | 'ease_in') => void)
			}
		});
		try {
			flushSync();
			expect((easingHost.querySelector('[data-cf-easing-number="0"]') as HTMLInputElement).value).toBe('0');
			setVal!('ease_in');
			flushSync();
			expect((easingHost.querySelector('[data-cf-easing-number="0"]') as HTMLInputElement).value).toBe('0.33');
			const handle = easingHost.querySelector<SVGElement>('[data-cf-easing-handle="0"]')!;
			// Zero-width SVG guard: move does not produce NaN.
			const svg = easingHost.querySelector<SVGSVGElement>('[data-cf-easing-curve]')!;
			const origRect = svg.getBoundingClientRect.bind(svg);
			svg.getBoundingClientRect = () => ({ ...origRect(), width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) });
			pointer(handle, 'pointerdown', 10, 10);
			pointer(handle, 'pointermove', 20, 20);
			expect((easingHost.querySelector('[data-cf-easing-number="0"]') as HTMLInputElement).value).toBe('0.33');
			handle.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true }));
			pointer(handle, 'pointerup', 20, 20);
			expect(applied).toEqual([]);
		} finally {
			unmount(easingComp);
			easingHost.remove();
		}
	});
});
