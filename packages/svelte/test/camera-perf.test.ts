import { type CFDocument, type Editor, type Node } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Harness from './Harness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-309 performance budget (the CF-201 / CF-208 drag pattern): with 300 elements in the scene and
// the whole Studio mounted (Layers panel, Inspector with the Camera section, timeline), each pointer
// move of a camera frame drag (one store gesture update, the frame and the Inspector's camera fields
// re-rendered by Svelte's synchronous flush) stays within DRAG_BUDGET_MS at the median and
// DRAG_P95_MS at the 95th percentile. A camera patch rebuilds no display object (renderer
// `planPatches`: a scene field), so the stage redraw that follows is measured too, once per update.

declare const __CF_CI__: boolean;

/** Median per-update cost (ms): one 60 Hz frame locally; CI runners are about twice as slow. */
const DRAG_BUDGET_MS = __CF_CI__ ? 32 : 16;
const DRAG_P95_MS = __CF_CI__ ? Number.POSITIVE_INFINITY : 50;
/** A whole drag frame (update, flush and the stage redraw of 300 shapes) on software WebGL. */
const FRAME_BUDGET_MS = __CF_CI__ ? 64 : 32;
const NODES = 300;
const UPDATES = 60;

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '900px';
	host.style.width = '1280px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
});

function bigDocument(): CFDocument {
	const children: Node[] = [];
	for (let i = 0; i < NODES; i++) {
		children.push({
			id: `n${i}`,
			type: 'shape',
			shape: i % 2 === 0 ? 'rect' : 'ellipse',
			name: `Item ${i}`,
			visible: true,
			locked: false,
			transform: { x: (i % 20) * 30, y: Math.floor(i / 20) * 30, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 24,
			height: 24,
			fill: '#4f6bed'
		});
	}
	return {
		schemaVersion: '1.0',
		id: 'perf',
		title: 'Perf',
		width: 640,
		height: 480,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [{ id: 's', name: 'S', durationMs: 1000, camera: { rect: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } }, layers: [{ id: 'l', name: 'Content', visible: true, locked: false, opacity: 1, children }] }],
		audioTracks: []
	};
}

const stats = (times: number[]): { median: number; p95: number } => {
	const sorted = [...times].sort((a, b) => a - b);
	return { median: sorted[Math.floor(sorted.length / 2)]!, p95: sorted[Math.floor(sorted.length * 0.95)]! };
};

function fire(target: Element, type: string, x: number, y: number): void {
	target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 31, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: 1 }));
}

describe('camera frame drag performance (CF-309)', () => {
	it(`drags the camera frame within budget with ${NODES} elements`, async () => {
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: { document: bigDocument(), assets: noAssets, fonts: noFonts, timeline: true, timelineOpen: true, onready: (editor: Editor) => (box.editor = editor), options: { resolution: 1, scheduler: manualScheduler() } }
		});
		await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
		const editor = box.editor!;
		flushSync();
		await editor.whenIdle();
		const tag = host.querySelector('[data-cf-camera-tag]')!;
		const r = tag.getBoundingClientRect();
		const x0 = r.left + r.width / 2;
		const y0 = r.top + r.height / 2;
		const before = editor.store.history().length;
		fire(tag, 'pointerdown', x0, y0);
		// Warm-up (JIT), not measured.
		for (let i = 0; i < 5; i++) {
			fire(tag, 'pointermove', x0 + i, y0);
			flushSync();
		}
		const updates: number[] = [];
		const frames: number[] = [];
		for (let i = 0; i < UPDATES; i++) {
			const start = performance.now();
			fire(tag, 'pointermove', x0 + (i % 40), y0 + (i % 20));
			flushSync();
			updates.push(performance.now() - start);
			await editor.whenIdle();
			frames.push(performance.now() - start);
		}
		fire(tag, 'pointerup', x0 + 39, y0 + 19);
		expect(editor.store.history()).toHaveLength(before + 1);
		const u = stats(updates);
		const f = stats(frames);
		console.info(`[cf-309 perf] ${NODES} nodes: camera drag update median ${u.median.toFixed(2)} / p95 ${u.p95.toFixed(2)} ms, with the stage redraw median ${f.median.toFixed(2)} / p95 ${f.p95.toFixed(2)} ms`);
		expect(u.median).toBeLessThanOrEqual(DRAG_BUDGET_MS);
		expect(u.p95).toBeLessThanOrEqual(DRAG_P95_MS);
		expect(f.median).toBeLessThanOrEqual(FRAME_BUDGET_MS);
	});
});
