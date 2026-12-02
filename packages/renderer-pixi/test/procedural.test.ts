// CF-307: procedural nodes (bar chart, particles, spectrum) on the stage: drawn from core
// `proceduralPrimitives` into one reused Graphics per node, with opacity, blend, filters, masks and
// clip windows like any node, the same pixels for any seek order, and a frame budget.
import type { Node, ProceduralNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, countInk, doc, expectPixel, identity, makeRenderer, rect, scene, type RGBA } from './helpers.js';

afterEach(cleanup);

declare const __CF_CI__: boolean;
/** Median frame budget of a scene of procedural nodes (as panels-perf: doubled for CI's software GL). */
const FRAME_BUDGET_MS = __CF_CI__ ? 32 : 16;
/**
 * p95 of the frames, asserted on real GPUs only: CI draws through SwiftShader (software GL) on
 * four cores shared with the other browser test files, where single frames stall for 150 ms to
 * over a second whatever is drawn (every round of a passing median showed it). The median still
 * catches a drawing regression there.
 */
const FRAME_P95_MS = __CF_CI__ ? Number.POSITIVE_INFINITY : 50;

const BLACK: RGBA = [0, 0, 0, 255];

function proc(id: string, preset: ProceduralNode['preset'], params: ProceduralNode['params'], extra: Partial<ProceduralNode> = {}): ProceduralNode {
	return { id, type: 'procedural', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 64, height: 64, preset, seed: 3, params, ...extra };
}

/** One full-box red bar (a single value, no gap, no axis): the node's box filled once grown. */
function block(extra: Partial<ProceduralNode> = {}, params: ProceduralNode['params'] = {}): ProceduralNode {
	return proc('bar', 'bar-chart', { values: '1', colors: '#ff0000', gap: 0, radius: 0, axis: 'none', growMs: 0, ...params }, extra);
}

async function draw(nodes: Node[], ms = 0) {
	const renderer = await makeRenderer();
	renderer.setDocument(doc([scene('s', nodes, { durationMs: 3000 })]));
	await renderer.renderAt(ms);
	return { renderer, pixels: await renderer.readPixels() };
}

describe('renderer: procedural nodes', () => {
	it('draws a bar chart that grows from the node clip start', async () => {
		const { pixels } = await draw([block()]);
		expectPixel(pixels, 32, 32, [255, 0, 0, 255]);
		expectPixel(pixels, 1, 62, [255, 0, 0, 255]);
		const growing = await draw([block({ clip: { startMs: 1000, durationMs: 2000 } }, { growMs: 1000 })], 1000);
		// At the clip start nothing has grown yet.
		expect(countInk(growing.pixels, 0, 0, 64, 64, BLACK)).toBe(0);
		const later = await draw([block({ clip: { startMs: 1000, durationMs: 2000 } }, { growMs: 1000 })], 1300);
		expectPixel(later.pixels, 32, 62, [255, 0, 0, 255]);
		expectPixel(later.pixels, 32, 2, BLACK);
	});

	it('applies opacity, blend mode, filters and masks', async () => {
		const faded = await draw([block({ opacity: 0.5 })]);
		expectPixel(faded.pixels, 32, 32, [128, 0, 0, 255], 3);
		const blended = await draw([rect('under', { width: 64, height: 64, fill: '#0000ff' }), block({ blendMode: 'screen' })]);
		expectPixel(blended.pixels, 32, 32, [255, 0, 255, 255]);
		const filtered = await draw([block({ filters: [{ type: 'color', brightness: 0, contrast: 0, saturation: -1, hue: 0 }] })]);
		const [r, g, b] = filtered.pixels.pixels.subarray((32 * 64 + 32) * 4, (32 * 64 + 32) * 4 + 3);
		expect(Math.abs(r! - g!)).toBeLessThanOrEqual(3);
		expect(Math.abs(g! - b!)).toBeLessThanOrEqual(3);
		const masked = await draw([block({ mask: { nodeId: 'm' } }), rect('m', { width: 32, height: 64, fill: '#ffffff' })]);
		expectPixel(masked.pixels, 16, 32, [255, 0, 0, 255]);
		expectPixel(masked.pixels, 48, 32, BLACK);
	});

	it('hides the node outside its clip window', async () => {
		const node = block({ clip: { startMs: 1000, durationMs: 500 } });
		expect(countInk((await draw([node], 500)).pixels, 0, 0, 64, 64, BLACK)).toBe(0);
		expectPixel((await draw([node], 1200)).pixels, 32, 32, [255, 0, 0, 255]);
		expect(countInk((await draw([node], 2000)).pixels, 0, 0, 64, 64, BLACK)).toBe(0);
	});

	it('keeps particles inside the node box', async () => {
		const nodes = [proc('p', 'particles', { count: 400, size: 6, speed: 400, spread: 360, emitter: 'point', fade: 0 }, { width: 32, height: 32 })];
		const { pixels } = await draw(nodes, 1500);
		expect(countInk(pixels, 0, 0, 32, 32, BLACK)).toBeGreaterThan(20);
		expect(countInk(pixels, 33, 0, 64, 64, BLACK)).toBe(0);
		expect(countInk(pixels, 0, 33, 64, 64, BLACK)).toBe(0);
	});

	it('keeps wide chart labels and the wave caps inside the node box (CF-307 review)', async () => {
		const labelled = proc('c', 'bar-chart', { values: '1, 2, 3, 4', labels: 'January, February, March, April', labelSize: 16, growMs: 0, labelColor: '#ffffff' }, { width: 32, height: 40, transform: { ...identity, x: 16, y: 8 } });
		const chart = await draw([labelled]);
		expect(countInk(chart.pixels, 16, 8, 48, 48, BLACK)).toBeGreaterThan(20);
		expect(countInk(chart.pixels, 0, 0, 16, 64, BLACK)).toBe(0);
		expect(countInk(chart.pixels, 48, 0, 64, 64, BLACK)).toBe(0);
		const wave = proc('w', 'spectrum', { bars: 256, shape: 'wave', lineWidth: 8, colors: '#ffffff' }, { width: 32, height: 32, transform: { ...identity, x: 16, y: 16 } });
		const drawn = await draw([wave], 700);
		expect(countInk(drawn.pixels, 16, 16, 48, 48, BLACK)).toBeGreaterThan(20);
		expect(countInk(drawn.pixels, 0, 0, 16, 64, BLACK)).toBe(0);
		expect(countInk(drawn.pixels, 48, 0, 64, 64, BLACK)).toBe(0);
	});

	it('draws the same pixels for any seek order, and redraws in place', async () => {
		const nodes: Node[] = [
			proc('p', 'particles', { count: 200, size: 3 }, { width: 32, height: 32 }),
			proc('s', 'spectrum', { bars: 8, shape: 'mirror' }, { width: 32, height: 32, transform: { ...identity, x: 32 } }),
			proc('w', 'spectrum', { bars: 8, shape: 'wave' }, { width: 32, height: 32, transform: { ...identity, y: 32 } }),
			proc('c', 'bar-chart', { values: '1, 3, 2', growMs: 2000 }, { width: 32, height: 32, transform: { ...identity, x: 32, y: 32 } })
		];
		const cold = await draw(nodes, 1500);
		const expected = Array.from(cold.pixels.pixels);
		const { renderer } = await draw(nodes, 0);
		for (const ms of [2900, 300, 1499, 2200, 1500]) await renderer.renderAt(ms);
		expect(Array.from((await renderer.readPixels()).pixels)).toEqual(expected);
		// A different time draws different pixels.
		await renderer.renderAt(900);
		expect(Array.from((await renderer.readPixels()).pixels)).not.toEqual(expected);
	});

	it('renders 6 x 300 particles, a chart and spectra within the frame budget', async () => {
		const nodes: Node[] = [];
		for (let i = 0; i < 6; i++) nodes.push(proc(`p${i}`, 'particles', { count: 300 }, { seed: i, width: 200, height: 160, transform: { ...identity, x: (i % 3) * 210, y: Math.floor(i / 3) * 170 } }));
		nodes.push(proc('c', 'bar-chart', { values: '1, 4, 2, 8, 5, 7, 3, 6', labels: '' }, { width: 300, height: 160, transform: { ...identity, x: 0, y: 340 } }));
		nodes.push(proc('s1', 'spectrum', { bars: 64, shape: 'mirror' }, { width: 300, height: 160, transform: { ...identity, x: 320, y: 340 } }));
		nodes.push(proc('s2', 'spectrum', { bars: 64, shape: 'wave' }, { width: 300, height: 160, transform: { ...identity, x: 320, y: 340 } }));
		const renderer = await makeRenderer({ width: 640, height: 360 });
		renderer.setDocument(doc([scene('s', nodes, { durationMs: 10_000 })], { width: 640, height: 360 }));
		await renderer.renderAt(0);
		// Up to three rounds of 40 frames: a round passes when its median and p95 are within budget. A
		// stall from other test files sharing the browser (test:all runs them in parallel) spoils one
		// round's p95; a regression in drawing fails every round.
		let result = { median: Number.POSITIVE_INFINITY, p95: Number.POSITIVE_INFINITY };
		for (let round = 0; round < 3; round++) {
			const times: number[] = [];
			for (let frame = 1; frame <= 45; frame++) {
				const start = performance.now();
				await renderer.renderAt(round * 2000 + (frame * 1000) / 30);
				if (frame > 5) times.push(performance.now() - start);
			}
			const sorted = [...times].sort((a, b) => a - b);
			result = { median: sorted[Math.floor(sorted.length / 2)]!, p95: sorted[Math.floor(sorted.length * 0.95)]! };
			console.info(`[cf-307 perf] round ${round + 1}, 1800 particles + chart + 2 spectra: median ${result.median.toFixed(2)} ms, p95 ${result.p95.toFixed(2)} ms`);
			if (result.median <= FRAME_BUDGET_MS && result.p95 <= FRAME_P95_MS) break;
		}
		expect(result.median).toBeLessThanOrEqual(FRAME_BUDGET_MS);
		expect(result.p95).toBeLessThanOrEqual(FRAME_P95_MS);
	});
});
