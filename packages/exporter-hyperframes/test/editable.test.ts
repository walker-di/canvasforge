/**
 * CF-402 mode 2 export (editable HTML + Web Animations), in Node: the DOM written for each node
 * type, the animation tracks (their keyframes replayed with the CSS easing functions as the
 * browser evaluates them and compared with core sampling: keyframes, effects, clip windows,
 * scenes and transitions), unsupported-node detection and its typed error, the rasterize wiring,
 * zip determinism and HyperFrames' static validator.
 */
import { validateHyperframeHtmlContract } from '@hyperframes/core/compiler';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
	createFixedMeasurer,
	cubicBezier,
	ease as coreEase,
	frameToMs,
	layoutText,
	localMatrix,
	multiplyMatrix,
	nodeIntrinsicSize,
	resolveNodeState,
	resolveTimeline,
	sampleNumber,
	truncateLayout,
	type CFDocument,
	type Easing,
	type Matrix,
	type Node,
	type TextNode
} from '@canvasforge/core';
import {
	EDITABLE_PRESET_EASINGS,
	HyperFramesExportError,
	exportEditableProject,
	exportGsapProject,
	planEditableExport,
	planGsapExport,
	toZip,
	type EditableRasterRequest,
	type HyperFramesExportWarning,
	type HyperFramesProject
} from '../src/index.js';
import { videoPasses } from '../src/editable/build.js';
import { EDITABLE_PHOTO_ASSET, EDITABLE_SVG_ASSET, FONT_ASSET, MEDIA_MUSIC_ASSET, MEDIA_VIDEO_ASSET, MEDIA_VOICE_ASSET, at, fixture2d, fixtureEditable, fixtureMedia, rect, scene, text } from './fixtures.js';
import { editableFixtures, interFont, stubRasterizer, tableLoader } from './node-assets.js';
import { demoPhotoPng } from '../../../apps/studio/src/lib/demo-photo.js';
import { DEMO_MODEL_ASSET } from '../../../apps/studio/src/lib/demo.js';

const font = interFont('inter-latin-700-normal.woff2');
const measurer = createFixedMeasurer();
const editableAssets = () => tableLoader({ [FONT_ASSET]: font, [EDITABLE_PHOTO_ASSET]: demoPhotoPng() });
const scratch = mkdtempSync(join(tmpdir(), 'cf-editable-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function writeProject(project: HyperFramesProject, name: string): string {
	const dir = join(scratch, name);
	for (const [path, content] of project) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	return dir;
}

async function exportEditable(doc: CFDocument = fixtureEditable()): Promise<{ project: HyperFramesProject; html: string; warnings: HyperFramesExportWarning[] }> {
	const warnings: HyperFramesExportWarning[] = [];
	const project = await exportEditableProject(doc, { assets: editableAssets(), measurer, onWarning: (warning) => warnings.push(warning) });
	return { project, html: project.get('index.html') as string, warnings };
}

/** Attributes of the element with `id` (its opening tag). */
function element(html: string, id: string): { tag: string; attrs: Record<string, string>; markup: string } {
	const match = new RegExp(`<([a-z]+)\\b[^>]*\\bid="${id}"[^>]*>`, 'u').exec(html);
	if (!match) throw new Error(`no element #${id}`);
	const attrs: Record<string, string> = {};
	for (const [, name, value] of match[0].matchAll(/([a-z-]+)="([^"]*)"/gu)) attrs[name as string] = value as string;
	return { tag: match[1] as string, attrs, markup: match[0] };
}

/** The markup inside the element with `id` (balanced `<div>`s). */
function inner(html: string, id: string): string {
	const start = html.indexOf(element(html, id).markup);
	let depth = 0;
	const re = /<(\/?)div\b[^>]*>/gu;
	re.lastIndex = start;
	for (let m = re.exec(html); m; m = re.exec(html)) {
		depth += m[1] ? -1 : 1;
		if (depth === 0) return html.slice(start, m.index + m[0].length);
	}
	throw new Error('unbalanced');
}

// ----------------------------------------------------------------- track replay

/**
 * A CSS easing function evaluated as the browser does: `linear`, `cubic-bezier()` (the curve's
 * y at x = p) and `linear()` with evenly spaced or positioned points. Independent of the exporter's own code.
 */
function cssEase(text: string, p: number): number {
	const t = Math.min(1, Math.max(0, p));
	if (text === 'linear') return t;
	const bezier = /^cubic-bezier\(([^)]+)\)$/u.exec(text);
	if (bezier) {
		const [x1, y1, x2, y2] = bezier[1]!.split(',').map(Number) as [number, number, number, number];
		return cubicBezier(x1, y1, x2, y2, t);
	}
	const points = /^linear\(([^)]+)\)$/u.exec(text);
	if (points) {
		const stops = points[1]!.split(',').map((stop) => {
			const match = /^\s*(-?[\d.e-]+)(?:\s+(-?[\d.e-]+)%)?\s*$/u.exec(stop);
			if (!match) throw new Error(`bad linear() stop ${stop}`);
			return { value: Number(match[1]), input: match[2] === undefined ? undefined : Number(match[2]) / 100 };
		});
		const positioned = stops.some((stop) => stop.input !== undefined);
		if (!positioned) {
			const values = stops.map((stop) => stop.value);
			const position = t * (values.length - 1);
			const index = Math.min(values.length - 2, Math.floor(position));
			return values[index]! + (values[index + 1]! - values[index]!) * (position - index);
		}
		// Positioned stops (as the exporter writes them: every stop has one, ascending from 0 to 1).
		for (const stop of stops) expect(stop.input, 'every linear() stop has a position').toBeTypeOf('number');
		let index = 0;
		while (index < stops.length - 2 && stops[index + 1]!.input! <= t) index++;
		const a = stops[index]!;
		const b = stops[index + 1]!;
		return b.input! > a.input! ? a.value + (b.value - a.value) * ((t - a.input!) / (b.input! - a.input!)) : b.value;
	}
	throw new Error(`unknown easing ${text}`);
}

type Frame = [ms: number, value: number | string, easing?: number];

interface Replay {
	durationMs: number;
	easings: string[];
	tracks: { id: string; property: string; frames: Frame[] }[];
	/** The value of a track at document `t` s, as Web Animations computes it (`undefined` without a track). */
	value(target: string, property: string, t: number): number | string | undefined;
}

/** Track names of the transform values (short names used in the assertions below). */
const PROPERTY: Record<string, string> = { x: '--cf-x', y: '--cf-y', rotation: '--cf-r', scale: '--cf-s', scaleX: '--cf-sx', scaleY: '--cf-sy' };

/** Parse the composition script's tracks and evaluate them like `element.animate(keyframes, { fill: 'both' })`. */
function replay(html: string): Replay {
	const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
	const source = scripts[scripts.length - 1]?.[1];
	if (!source) throw new Error('no animation script');
	expect(source).toMatch(/element\.animate\(keyframes, \{ delay: startMs, duration: durationMs, fill: 'both', iterations: 1 \}\)\.pause\(\);/u);
	const durationMs = Number(/const durationMs = ([\d.]+);/u.exec(source)![1]);
	const easings = JSON.parse(/const easings = (\[.*\]);/u.exec(source)![1]!) as string[];
	const rows = JSON.parse(/const tracks = (\[[\s\S]*?\n\s*\]);/u.exec(source)![1]!) as [string, string, Frame[]][];
	const tracks = rows.map(([id, property, frames]) => ({ id, property, frames }));
	for (const { frames } of tracks) {
		expect(frames[0]![0]).toBe(0);
		expect(frames[frames.length - 1]![0]).toBe(durationMs);
		for (let i = 1; i < frames.length; i++) expect(frames[i]![0]).toBeGreaterThanOrEqual(frames[i - 1]![0]);
	}
	const value = (target: string, property: string, t: number): number | string | undefined => {
		const name = PROPERTY[property] ?? property;
		const track = tracks.find((item) => `#${item.id}` === target && item.property === name);
		if (!track) return undefined;
		const ms = t * 1000;
		const frames = track.frames;
		// The last keyframe at or before `ms` (later keyframes win at equal offsets), then the segment to the next.
		let index = 0;
		for (let i = 0; i < frames.length; i++) if (frames[i]![0] <= ms) index = i;
		const from = frames[index]!;
		const to = frames[index + 1];
		if (!to || typeof from[1] !== 'number' || typeof to[1] !== 'number') return from[1];
		const p = (ms - from[0]) / (to[0] - from[0]);
		return from[1] + (to[1] - from[1]) * cssEase(easings[from[2] ?? 0]!, p);
	};
	return { durationMs, easings, tracks, value };
}

type M = [number, number, number, number, number, number];
const DEG = Math.PI / 180;

/** The matrix and opacity of an animated chain element: `translate() rotate() scale()` of its custom properties at `t` s. */
function animatedElement(r: Replay, id: string, style: string, t: number): { matrix: M; opacity: number } {
	const n = (name: string, fallback: number): number => {
		const tracked = r.value(`#${id}`, name, t);
		if (typeof tracked === 'number') return tracked;
		const inline = new RegExp(`(?:^|;)${name}:([-\\d.e]+)`, 'u').exec(style);
		return inline ? Number(inline[1]) : fallback;
	};
	const transform = /transform:([^;]*)/u.exec(style)?.[1] ?? '';
	let matrix: M = [1, 0, 0, 1, 0, 0];
	if (transform.includes('translate(calc(var(--cf-x)')) matrix = multiplyMatrix(matrix, [1, 0, 0, 1, n('--cf-x', 0), n('--cf-y', 0)]) as M;
	if (transform.includes('rotate(calc(var(--cf-r)')) {
		const rot = n('--cf-r', 0) * DEG;
		matrix = multiplyMatrix(matrix, [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), 0, 0]) as M;
	}
	if (transform.includes('scale(var(--cf-s))')) matrix = multiplyMatrix(matrix, [n('--cf-s', 1), 0, 0, n('--cf-s', 1), 0, 0]) as M;
	if (transform.includes('scale(var(--cf-sx), var(--cf-sy))')) matrix = multiplyMatrix(matrix, [n('--cf-sx', 1), 0, 0, n('--cf-sy', 1), 0, 0]) as M;
	return { matrix, opacity: n('opacity', 1) };
}

/** The composed matrix and opacity of a node's transform chain (`cf-n-<id>`, `-2`, …) at `t` s. */
function chainState(html: string, r: Replay, nodeId: string, t: number): { matrix: Matrix; opacity: number } {
	let matrix: Matrix = [1, 0, 0, 1, 0, 0];
	let opacity = 1;
	let id = `cf-n-${nodeId}`;
	for (let k = 2; ; k++) {
		const el = element(html, id);
		const style = el.attrs.style ?? '';
		const staticMatrix = /transform:matrix\(([-\d.e, ]+)\)/u.exec(style);
		const vars = /--cf-kx:([-\d.]+);--cf-ky:([-\d.]+)/u.exec(style);
		if (vars) {
			const kxValue = r.value(`#${id}`, '--cf-kx', t);
			const kyValue = r.value(`#${id}`, '--cf-ky', t);
			const kx = (typeof kxValue === 'number' ? kxValue : Number(vars[1])) * DEG;
			const ky = (typeof kyValue === 'number' ? kyValue : Number(vars[2])) * DEG;
			matrix = multiplyMatrix(matrix, [Math.cos(ky), Math.sin(ky), Math.sin(kx), Math.cos(kx), 0, 0]);
		} else if (staticMatrix) {
			matrix = multiplyMatrix(matrix, staticMatrix[1]!.split(',').map(Number) as M);
			const o = /opacity:([\d.]+)/u.exec(style);
			if (o) opacity *= Number(o[1]);
		} else {
			const state = animatedElement(r, id, style, t);
			matrix = multiplyMatrix(matrix, state.matrix);
			opacity *= state.opacity;
		}
		const next = `cf-n-${nodeId}-${k}`;
		if (!html.includes(`id="${next}"`)) break;
		id = next;
	}
	return { matrix, opacity };
}

function expectMatrixClose(actual: Matrix, expected: Matrix, label: string, tolerance = 1e-3): void {
	for (let i = 0; i < 6; i++) {
		const scale = i < 4 ? 1 : Math.max(1, Math.abs(expected[i] as number));
		expect(Math.abs((actual[i] as number) - (expected[i] as number)) / scale, `${label}: matrix[${i}] ${actual[i]} vs ${expected[i]}`).toBeLessThan(tolerance);
	}
}

/** Core's local matrix of the node without the pivot (the content box sits at -pivot) and its opacity. */
function coreState(node: Node, localMs: number, sceneDurationMs: number, textHeight: (node: TextNode) => number): { matrix: Matrix; opacity: number } {
	const state = resolveNodeState(node, localMs, sceneDurationMs);
	const size = nodeIntrinsicSize(node, textHeight);
	const m = localMatrix(state, size.width, size.height);
	const px = state.anchorX * size.width;
	const py = state.anchorY * size.height;
	// localMatrix = L · T(-pivot): undo the pivot to compare with the chain.
	return { matrix: [m[0], m[1], m[2], m[3], m[4] + px * m[0] + py * m[2], m[5] + px * m[1] + py * m[3]], opacity: state.opacity };
}

const textHeight = (node: TextNode): number => node.base.fontSize * 1.2 * Math.max(1, node.text.split('\n').length);

// ----------------------------------------------------------------- tests

describe('CSS easings of mode 2', () => {
	it('match the core easing presets exactly (ease_in_out as two halves)', () => {
		for (const name of ['linear', 'ease_in', 'ease_out'] as const) {
			for (let p = 0; p <= 1.0001; p += 0.05) expect(cssEase(EDITABLE_PRESET_EASINGS[name], p), `${name} at ${p}`).toBeCloseTo(coreEase(name as Easing, p), 8);
		}
		const [first, second] = EDITABLE_PRESET_EASINGS.ease_in_out;
		for (let p = 0; p <= 1.0001; p += 0.05) {
			const split = p < 0.5 ? 0.5 * cssEase(first, 2 * p) : 0.5 + 0.5 * cssEase(second, 2 * p - 1);
			expect(split, `ease_in_out at ${p}`).toBeCloseTo(coreEase('ease_in_out', p), 8);
		}
	});

	it('write core cubic-bezier easings as CSS cubic-bezier() and split ease_in_out keyframes', async () => {
		const curve: [number, number, number, number] = [0.68, -0.55, 0.27, 1.55];
		const doc: CFDocument = {
			...fixtureEditable(),
			scenes: [
				scene('e', 1000, '#000000', [
					rect('r', 0, 0, 10, 10, '#ffffff', {
						transform: {
							...at(0, 0),
							x: { keyframes: [{ atMs: 0, value: 0, easing: { cubicBezier: curve } }, { atMs: 500, value: 100, easing: 'ease_in_out' }, { atMs: 1000, value: 300 }] }
						}
					})
				])
			]
		};
		const { html } = await exportEditable(doc);
		const r = replay(html);
		expect(r.easings).toContain('cubic-bezier(0.68, -0.55, 0.27, 1.55)');
		for (let ms = 0; ms <= 1000; ms += 10) {
			const core = resolveNodeState(doc.scenes[0]!.layers[0]!.children[0]!, ms, 1000).x;
			expect(r.value('#cf-n-r', 'x', ms / 1000) as number, `x at ${ms} ms`).toBeCloseTo(core, 6);
		}
	});
	it('cut a segment short at the document end with the exact sub-curve (steep and overshooting cubic-bezier)', async () => {
		// Keyframes running 0..3000 ms in a 1000 ms document: the end cuts both segments at a third.
		const steep: [number, number, number, number] = [0, 0, 0.05, 1];
		const overshoot: [number, number, number, number] = [0.9, -1.5, 0.1, 2.5];
		const node = rect('r', 0, 0, 10, 10, '#ffffff', {
			transform: {
				...at(0, 0),
				x: { keyframes: [{ atMs: 0, value: 0, easing: { cubicBezier: overshoot } }, { atMs: 3000, value: 1500 }] },
				rotation: { keyframes: [{ atMs: 0, value: 0, easing: { cubicBezier: steep } }, { atMs: 3000, value: 720 }] }
			}
		});
		const doc: CFDocument = { ...fixtureEditable(), scenes: [scene('c', 1000, '#000000', [node])] };
		const r = replay((await exportEditable(doc)).html);
		let worstX = 0;
		let worstR = 0;
		for (let ms = 0; ms <= 1000; ms += 1000 / 600) {
			const core = resolveNodeState(node, ms, 1000);
			worstX = Math.max(worstX, Math.abs((r.value('#cf-n-r', 'x', ms / 1000) as number) - core.x));
			worstR = Math.max(worstR, Math.abs((r.value('#cf-n-r', 'rotation', ms / 1000) as number) - core.rotation));
		}
		// The keyframe values are written to 6 decimals: a thousandth of a pixel / degree is exact.
		expect(worstX, 'largest x error (px)').toBeLessThan(1e-3);
		expect(worstR, 'largest rotation error (deg)').toBeLessThan(1e-3);
	});

	it('cut a sampled linear() easing at its own breakpoints (the bounce in-effect cut by the scene end)', async () => {
		const bounce = () => rect('b', 0, 0, 10, 10, '#ffffff', { transform: at(0, 0), effects: [{ phase: 'in', preset: 'bounce', durationMs: 900, delayMs: 0, amount: 80 }] });
		const whole = replay((await exportEditable({ ...fixtureEditable(), scenes: [scene('w', 1200, '#000000', [bounce()])] })).html);
		const cut = replay((await exportEditable({ ...fixtureEditable(), scenes: [scene('c', 437, '#000000', [bounce()])] })).html);
		const tracks = cut.tracks.filter((track) => track.id.startsWith('cf-n-b'));
		expect(tracks.length).toBeGreaterThan(0);
		expect(cut.easings.some((easing) => /^linear\(.*%/u.test(easing)), 'the cut bounce is a positioned linear()').toBe(true);
		for (const { id, property } of tracks) {
			for (let ms = 0; ms <= 437; ms += 0.5) {
				const a = cut.value(`#${id}`, property, ms / 1000);
				const b = whole.value(`#${id}`, property, ms / 1000);
				expect(Math.abs((a as number) - (b as number)), `${property} at ${ms} ms`).toBeLessThan(1e-4);
			}
		}
	});
});

describe('exportEditableProject (mode 2, RF-13)', () => {
	it('writes index.html and only the files it references, with no runtime', async () => {
		const { project, html } = await exportEditable();
		const paths = [...project.keys()];
		expect(paths[0]).toBe('index.html');
		expect(paths.some((path) => path.startsWith('runtime/') || path === 'document.json')).toBe(false);
		for (const path of paths.slice(1)) {
			expect(path).toMatch(/^assets\/[0-9a-f]{64}\.(woff2|png|svg)$/u);
			expect(html).toContain(path);
		}
		// No third-party script: one inline script creates the Web Animations.
		expect(html).not.toMatch(/<script [^>]*src=/u);
		expect(html.match(/<script>/gu)).toHaveLength(1);
		expect(html).not.toMatch(/gsap|__timelines|cdn\.jsdelivr/iu);
		expect(html).not.toMatch(/canvasforge-runtime|registerFrameSource/u);
		const root = element(html, 'cf-root');
		expect(root.attrs).toMatchObject({ 'data-composition-id': 'cf-fixture-editable', 'data-start': '0', 'data-duration': '4', 'data-width': '640', 'data-height': '360', 'data-fps': '30' });
		// No timeline registration, so the producer must not wait for one.
		expect(root.markup).toMatch(/ data-no-timeline>$/u);
		const r = replay(html);
		// Every animation spans the whole document (HyperFrames infers a duration floor from their end).
		expect(r.durationMs).toBe(4000);
		expect(r.tracks.length).toBeGreaterThan(10);
		// Animated custom properties are registered numbers, so they interpolate.
		for (const property of new Set(r.tracks.map((track) => track.property).filter((name) => name.startsWith('--')))) {
			expect(html).toMatch(new RegExp(`@property ${property} \\{ syntax: "<number>"; inherits: (true|false); initial-value: 0; \\}`, 'u'));
		}
	});

	it('maps each node type to DOM', async () => {
		const { project, html } = await exportEditable();
		// A static node: one element with its exact matrix.
		expect(element(html, 'cf-n-bar').attrs.style).toBe('transform:matrix(1, 0, 0, 1, 0, 300)');
		// Gradient fill: an inline SVG with a userSpaceOnUse linear gradient.
		expect(inner(html, 'cf-n-bar')).toMatch(/<linearGradient id="[^"]+" gradientUnits="userSpaceOnUse" x1="320" y1="0" x2="320" y2="60">/u);
		// Stroked star: an SVG polygon.
		expect(inner(html, 'cf-n-star')).toMatch(/<polygon points="[^"]+" fill="#facc15" stroke="#78350f" stroke-width="4" stroke-miterlimit="10">/u);
		// Blurred ellipse: an SVG filter with the exporter-svg calibration (sigma = 1.39 x strength).
		expect(inner(html, 'cf-n-soft')).toContain('filter:url(#cf-f-soft)');
		expect(html).toContain('<filter id="cf-f-soft" filterUnits="userSpaceOnUse"');
		expect(html).toContain('<feGaussianBlur in="SourceGraphic" stdDeviation="4.17"');
		// Path.
		expect(inner(html, 'cf-n-wave')).toMatch(/<path d="M0 20C40 -10 80 50 120 20[^"]*" fill="none" stroke="#f97316" stroke-width="6" stroke-linecap="round"/u);
		// Cropped image masked by an ellipse: a clip-path wrapper and a crop box.
		const masked = inner(html, 'cf-m-photo-node');
		expect(element(html, 'cf-m-photo-node').attrs.style).toMatch(/^clip-path:path\('M610 75C/u);
		expect(masked).toMatch(/<div class="cf-crop" [^>]*><img class="cf-media" src="assets\/[0-9a-f]{64}\.png"/u);
		// The mask target itself is never drawn.
		expect(html).not.toContain('cf-n-photo-mask');
		// Group opacity on the group, children nested.
		expect(element(html, 'cf-n-pulse-group').attrs.style).toContain('opacity:0.5');
		expect(inner(html, 'cf-n-pulse-group')).toContain('id="cf-n-pulse"');
		// Text: positioned spans in the document font.
		expect(inner(html, 'cf-n-headline')).toMatch(/<span class="cf-run" style="left:0px;top:[\d.]+px;font-family:&quot;Inter&quot;, sans-serif;font-size:30px;font-weight:700;line-height:[\d.]+px;color:#ffffff">Editable export<\/span>/u);
		expect(html).toMatch(/@font-face \{ font-family: "Inter"; src: url\("assets\/[0-9a-f]{64}\.woff2"\) format\("woff2"\); font-weight: 700;/u);
		// Typewriter: one span per grapheme, hidden until revealed.
		expect(inner(html, 'cf-n-typed').match(/class="cf-run" id="cf-ch-typed/gu)).toHaveLength('Typed out'.length);
		// SVG node: an <img> of the recoloured asset file.
		const badge = /<img class="cf-media" src="(assets\/[0-9a-f]{64}\.svg)"/u.exec(inner(html, 'cf-n-badge'))![1]!;
		const svg = new TextDecoder().decode(project.get(badge) as Uint8Array);
		expect(svg).toContain('#10b981');
		expect(svg).not.toContain('#ff0000');
		// Blend mode on the outermost element.
		expect(element(html, 'cf-n-multiply').attrs.style).toContain('mix-blend-mode:multiply');
		// Drop shadow.
		expect(html).toMatch(/<feDropShadow in="SourceGraphic" dx="6" dy="8" stdDeviation="6.32" flood-color="#000000" flood-opacity="0.5"/u);
		// Every scene is a sibling container; scenes after the first start hidden.
		expect(element(html, 'cf-scene-e1').attrs.style ?? '').not.toContain('visibility:hidden');
		expect(element(html, 'cf-scene-e2').attrs.style).toContain('visibility:hidden');
		expect(element(html, 'cf-scene-e3').attrs.style).toContain('visibility:hidden');
		void EDITABLE_SVG_ASSET;
	});

	it('animates keyframes and effects like core sampling', async () => {
		const doc = fixtureEditable();
		const { html } = await exportEditable(doc);
		const r = replay(html);
		const segments = resolveTimeline(doc);
		const nodes: [string, number][] = [
			['mover', 0],
			['pulse', 0],
			['headline', 0],
			['badge', 1],
			['spinner', 2]
		];
		for (const [id, sceneIndex] of nodes) {
			const segment = segments[sceneIndex]!;
			const find = (list: readonly Node[]): Node | undefined => {
				for (const node of list) {
					if (node.id === id) return node;
					if (node.type === 'group') {
						const found = find(node.children);
						if (found) return found;
					}
				}
				return undefined;
			};
			const node = find(segment.scene.layers[0]!.children)!;
			for (let local = 0; local < segment.scene.durationMs; local += 70) {
				const t = (segment.startMs + local) / 1000;
				const dom = chainState(html, r, id, t);
				const core = coreState(node, local, segment.scene.durationMs, textHeight);
				expectMatrixClose(dom.matrix, core.matrix, `${id} at ${local} ms`);
				expect(dom.opacity, `${id} opacity at ${local} ms`).toBeCloseTo(core.opacity, 3);
			}
		}
		// The bounce in-effect follows its sampled curve to within a fraction of a pixel.
		const third = segments[2]!;
		const bounced = third.scene.layers[0]!.children.find((node) => node.id === 'bounced')!;
		for (let local = 0; local <= 700; local += 13) {
			const dom = chainState(html, r, 'bounced', (third.startMs + local) / 1000);
			const core = coreState(bounced, local, third.scene.durationMs, textHeight);
			expect(Math.abs((dom.matrix[5] as number) - (core.matrix[5] as number)), `bounce at ${local} ms`).toBeLessThan(0.5);
		}
	});

	it('writes skew, scale and rotation keyframes in the renderer order', async () => {
		const skewed = rect('skewed', 0, 0, 120, 60, '#ff8800', {
			transform: {
				...at(200, 120, { anchorX: 0.25, anchorY: 0.75 }),
				rotation: { keyframes: [{ atMs: 0, value: -20, easing: 'ease_out' }, { atMs: 800, value: 35 }] },
				skewX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 25, easing: 'ease_in' }] },
				skewY: 10,
				scaleX: { keyframes: [{ atMs: 100, value: 1, easing: { cubicBezier: [0.3, 0.1, 0.3, 1] } }, { atMs: 900, value: 1.8 }] },
				scaleY: 0.6
			},
			opacity: { keyframes: [{ atMs: 0, value: 0.2 }, { atMs: 600, value: 1 }] },
			effects: [{ phase: 'loop', preset: 'orbit', durationMs: 700, amount: 12 }]
		});
		const statics = rect('static-skew', 0, 0, 80, 40, '#2288ff', { transform: at(40, 40, { rotation: 30, skewX: 15, skewY: -5, scaleX: 1.5, scaleY: 0.5, anchorX: 0.5, anchorY: 0.5 }), opacity: 0.4 });
		const doc: CFDocument = { ...fixtureEditable(), scenes: [scene('k', 1200, '#000000', [skewed, statics])] };
		const { html } = await exportEditable(doc);
		const r = replay(html);
		for (let local = 0; local < 1200; local += 37) {
			for (const node of [skewed, statics]) {
				const dom = chainState(html, r, node.id, local / 1000);
				const core = coreState(node, local, 1200, textHeight);
				expectMatrixClose(dom.matrix, core.matrix, `${node.id} at ${local} ms`, 2e-3);
				expect(dom.opacity).toBeCloseTo(core.opacity, 3);
			}
		}
		// The skew element is a matrix of its two custom properties.
		expect(html).toMatch(/--cf-kx:0;--cf-ky:10;transform:matrix\(cos\(var\(--cf-ky\) \* 1deg\)/u);
	});

	it('times scenes, transitions and clip windows on the timeline', async () => {
		const doc = fixtureEditable();
		doc.scenes[0]!.layers[0]!.children.push(rect('windowed', 10, 10, 30, 30, '#ffffff', { clip: { startMs: 300, durationMs: 500 } }));
		const { html } = await exportEditable(doc);
		const r = replay(html);
		const visible = (id: string, t: number): boolean => {
			const style = element(html, id).attrs.style ?? '';
			const v = r.value(`#${id}`, 'visibility', t);
			return v === undefined ? !style.includes('visibility:hidden') : v === 'inherit';
		};
		// Frame times: an event at a whole ms flips between the frames before and at it.
		const at = (ms: number): number => ms / 1000;
		expect(visible('cf-n-windowed', at(299))).toBe(false);
		expect(visible('cf-n-windowed', at(300))).toBe(true);
		expect(visible('cf-n-windowed', at(799))).toBe(true);
		expect(visible('cf-n-windowed', at(800))).toBe(false);
		// Scene 2 enters with a 400 ms wipe over the tail of scene 1 (1100..1500 ms); scene 1 leaves at 1500.
		expect(visible('cf-scene-e2', at(1099))).toBe(false);
		expect(visible('cf-scene-e2', at(1100))).toBe(true);
		expect(visible('cf-scene-e1', at(1499))).toBe(true);
		expect(visible('cf-scene-e1', at(1500))).toBe(false);
		// The transition progress is core's eased progress (ease_in_out for a wipe).
		for (const ms of [1100, 1200, 1300, 1450]) {
			expect(r.value('#cf-stage', '--cf-t1', at(ms)) as number).toBeCloseTo(coreEase('ease_in_out', (ms - 1100) / 400), 5);
		}
		expect(html).toContain('clip-path:inset(0 0 0 calc(640px - (var(--cf-t1) * 643px - 1.5px)))');
		// The 3D cube: perspective at 1.5 x the larger side, both faces rotating about the frame's centre.
		expect(element(html, 'cf-scene-e3').attrs.style).toContain('transform:perspective(960px) translateZ(-320px) rotateY(calc(90deg - 90deg * var(--cf-t2))) translateZ(320px)');
		// Exactly every frame of the 4 s at 30 fps: discrete changes (visibility, bar widths) never sit on a frame time.
		let jumps = 0;
		for (const { frames } of r.tracks) {
			for (let i = 1; i < frames.length; i++) {
				if (typeof frames[i]![1] !== 'string' || frames[i]![0] !== frames[i - 1]![0] || frames[i]![0] === r.durationMs) continue;
				jumps++;
				for (let k = 0; k <= 120; k++) expect(Math.abs(frames[i]![0] - frameToMs(k, 30))).toBeGreaterThan(0.1);
			}
		}
		expect(jumps).toBeGreaterThan(5);
	});

	it('animates a keyframed blur as a CSS blur() of a registered property between the SVG filters around it', async () => {
		const strength = { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in' as const }, { atMs: 800, value: 8 }] };
		const node = {
			...rect('soft', 200, 100, 120, 80, '#f97316'),
			filters: [
				{ type: 'color' as const, brightness: 1.2, saturation: 0.5 },
				{ type: 'blur' as const, strength },
				{ type: 'drop_shadow' as const, color: '#000000', blur: 4, offsetX: 6, offsetY: 9, alpha: 0.6 }
			]
		} as Node;
		const doc: CFDocument = { ...fixtureEditable(), scenes: [scene('s', 1000, '#000000', [node])] };
		const { html } = await exportEditable(doc);
		// The filter chain keeps the node's order: the colour adjustment, the animated blur, the drop shadow.
		const content = element(html, 'cf-c-soft');
		const style = content.attrs.style!;
		const chain = /filter:url\(#([\w-]+)\) blur\(calc\(var\(--cf-b1\) \* 1px\)\) url\(#([\w-]+)\)$/u.exec(style);
		expect(chain, style).not.toBeNull();
		const filterMarkup = (id: string): string => {
			const match = new RegExp(`<filter id="${id}" [^>]*>([\\s\\S]*?)</filter>`, 'u').exec(html);
			if (!match) throw new Error(`no filter ${id}`);
			return match[0];
		};
		const before = filterMarkup(chain![1]!);
		const after = filterMarkup(chain![2]!);
		expect(before).toMatch(/<feColorMatrix in="SourceGraphic"/u);
		expect(before).not.toMatch(/feGaussianBlur|feDropShadow/u);
		expect(after).toMatch(/<feDropShadow in="SourceGraphic" dx="6" dy="9"/u);
		expect(after).not.toMatch(/feGaussianBlur|feColorMatrix/u);
		// The variable starts at the first keyframe's sigma and is a registered <number> that does not inherit.
		expect(style).toMatch(/(?:^|;)--cf-b1:0;/u);
		expect(html).toContain('@property --cf-b1 { syntax: "<number>"; inherits: false; initial-value: 0; }');
		// Both filter regions cover the content grown by the largest blur's reach (3 sigma at strength 8) and the shadow's.
		const sigmaMax = 8 * 1.39;
		const shadowReach = 3 * (4 * 1.33 + 1) + 9;
		for (const markup of [before, after]) {
			const region = /x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/u.exec(markup)!.slice(1).map(Number) as [number, number, number, number];
			expect(region[0]).toBeLessThanOrEqual(-(3 * sigmaMax + shadowReach));
			expect(region[1]).toBeLessThanOrEqual(-(3 * sigmaMax + shadowReach));
			expect(region[0] + region[2]).toBeGreaterThanOrEqual(120 + 3 * sigmaMax + shadowReach);
			expect(region[1] + region[3]).toBeGreaterThanOrEqual(80 + 3 * sigmaMax + shadowReach);
		}
		// The track is the blur's sigma (1.39 x core's sampled strength) at every time.
		const r = replay(html);
		expect(r.tracks.filter((track) => track.property === '--cf-b1').map((track) => track.id)).toEqual(['cf-c-soft']);
		for (let ms = 0; ms <= 1000; ms += 10) {
			expect(r.value('#cf-c-soft', '--cf-b1', ms / 1000) as number, `sigma at ${ms} ms`).toBeCloseTo(1.39 * sampleNumber(strength, ms), 6);
		}
	});

	it('writes each animated value as one keyframe list over the whole document, created paused', async () => {
		const plain = (await exportEditable({ ...fixtureEditable(), scenes: [scene('p', 1000, '#000000', [rect('r', 0, 0, 10, 10, '#ffffff', { transform: { ...at(0, 0), x: { keyframes: [{ atMs: 0, value: 0, easing: 'ease_in' }, { atMs: 1000, value: 100 }] } } })])] })).html;
		expect(plain).toContain('const durationMs = 1000;');
		expect(plain).toContain('const easings = ["linear", "cubic-bezier(0.333333333, 0, 0.666666667, 0.333333333)"];');
		expect(plain).toContain('["cf-n-r", "--cf-x", [[0, 0, 1], [1000, 100]]]');
		expect(element(plain, 'cf-n-r').attrs.style).toBe(
			'--cf-x:0;--cf-y:0;--cf-r:0;--cf-sx:1;--cf-sy:1;transform:translate(calc(var(--cf-x) * 1px), calc(var(--cf-y) * 1px)) rotate(calc(var(--cf-r) * 1deg)) scale(var(--cf-sx), var(--cf-sy));opacity:1'
		);
		// A static document has no animation at all.
		const still = (await exportEditable({ ...fixtureEditable(), scenes: [scene('p', 1000, '#000000', [rect('r', 0, 0, 10, 10, '#ffffff')])] })).html;
		expect(still).toContain('// No animated values.');
		expect(still).not.toContain('animate(');
	});

	it('keeps the deprecated GSAP-era names as aliases of the editable API', () => {
		expect(exportGsapProject).toBe(exportEditableProject);
		expect(planGsapExport).toBe(planEditableExport);
	});

	it('lists unsupported nodes and fails with a typed error without rasterize', async () => {
		const plan = planEditableExport(fixture2d());
		expect(plan.unsupported).toEqual([{ nodeId: 'chart', sceneId: 's2', type: 'procedural', reasons: ['procedural'], animated: true }]);
		const error = await exportEditableProject(fixture2d(), { assets: tableLoader({ [FONT_ASSET]: font }), measurer }).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(HyperFramesExportError);
		expect(error).toMatchObject({ code: 'unsupported', unsupported: plan.unsupported });
		expect((error as Error).message).toContain('chart (procedural)');

		// Chroma key, a mask with a stroked target (static: one raster), a cropped video of unknown size; glitch falls back.
		const doc = fixtureEditable();
		const layer = doc.scenes[0]!.layers[0]!;
		const photo = layer.children.find((node) => node.id === 'photo-node')!;
		photo.filters = [{ type: 'chroma_key', color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.2 } as never];
		const target = layer.children.find((node) => node.id === 'photo-mask') as Extract<Node, { type: 'shape' }>;
		target.stroke = { width: 2, color: '#000000' };
		doc.scenes[1]!.transitionIn = { kind: 'glitch', durationMs: 300 } as never;
		doc.scenes[2]!.transitionIn = { kind: 'door3d', durationMs: 300 } as never;
		const plan2 = planEditableExport(doc);
		expect(plan2.unsupported).toEqual([{ nodeId: 'photo-node', sceneId: 'e1', type: 'image', reasons: ['chroma_key', 'mask'], animated: false }]);
		expect(plan2.transitionFallbacks).toEqual([{ sceneId: 'e2', kind: 'glitch', fallback: 'crossfade' }]);
		const media = fixtureMedia();
		const video = media.scenes[0]!.layers[0]!.children[0] as Extract<Node, { type: 'video' }>;
		video.crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
		delete media.assets[MEDIA_VIDEO_ASSET]!.width;
		expect(planEditableExport(media).unsupported).toMatchObject([{ nodeId: 'video-sound', reasons: ['media_size'] }]);
	});

	it('requires a measurer when the document draws text', async () => {
		await expect(exportEditableProject(fixtureEditable(), { assets: editableAssets() })).rejects.toMatchObject({ code: 'measurer_required' });
		const noText: CFDocument = { ...fixtureEditable(), scenes: [scene('n', 500, '#000000', [rect('r', 0, 0, 10, 10, '#ffffff')])] };
		await expect(exportEditableProject(noText, { assets: editableAssets() })).resolves.toBeInstanceOf(Map);
	});

	it('draws unsupported nodes from rasters: per frame when animated, once when static, with the mask', async () => {
		const requests: EditableRasterRequest[] = [];
		const warnings: HyperFramesExportWarning[] = [];
		const rasterize = async (request: EditableRasterRequest): Promise<Uint8Array> => {
			requests.push(request);
			return stubRasterizer(request);
		};
		const doc = fixture2d();
		doc.scenes[0]!.layers[0]!.children.push({ ...rect('keyed', 300, 20, 100, 60, '#00ff00'), filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.2 } as never] });
		const project = await exportEditableProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }), measurer, rasterize, rasterMaxFrames: 20, onWarning: (w) => warnings.push(w) });
		const html = project.get('index.html') as string;
		// The static chroma-keyed rect: one raster at time 0, shown always.
		const keyed = requests.filter((request) => request.nodeId === 'keyed');
		expect(keyed).toHaveLength(1);
		expect(keyed[0]).toMatchObject({ sceneId: 's1', localMs: 0, mask: null, reasons: ['chroma_key'], box: { x: 0, y: 0, width: 100, height: 60 } });
		expect(inner(html, 'cf-n-keyed')).toMatch(/<img class="cf-media" src="assets\/[0-9a-f]{64}\.png" alt="" style="left:0px;top:0px;width:100px;height:60px" \/>/u);
		// The chart: at most 20 frames over its visible span (from the crossfade at 900 ms to the end), timed clips.
		const chart = requests.filter((request) => request.nodeId === 'chart');
		expect(chart.length).toBeGreaterThan(1);
		expect(chart.length).toBeLessThanOrEqual(20);
		expect(chart[0]!.localMs).toBe(0);
		const clips = [...inner(html, 'cf-n-chart').matchAll(/<img class="cf-media clip" id="[^"]+" src="[^"]+" alt="" data-start="([\d.]+)" data-duration="([\d.]+)"/gu)];
		expect(clips.length).toBe(chart.length);
		expect(Number(clips[0]![1])).toBeCloseTo(0.8995, 6);
		const last = clips[clips.length - 1]!;
		expect(Number(last[1]) + Number(last[2])).toBeCloseTo(3.9995, 6);
		expect(warnings.map((w) => w.code)).toEqual(['rasterized']);
		expect(warnings[0]!.nodeIds).toEqual(['keyed', 'chart']);

		// A mask the clip-path cannot follow: the raster request carries the target in the node's own px.
		requests.length = 0;
		const masked = fixtureEditable();
		const layer = masked.scenes[0]!.layers[0]!;
		(layer.children.find((node) => node.id === 'photo-mask') as Extract<Node, { type: 'shape' }>).stroke = { width: 2, color: '#000000' };
		await exportEditableProject(masked, { assets: editableAssets(), measurer, rasterize, rasterMaxFrames: 3 });
		const photo = requests.filter((request) => request.nodeId === 'photo-node');
		expect(photo.length).toBeGreaterThan(0);
		expect(photo[0]!.mask).toMatchObject({ inverse: false, target: { id: 'photo-mask', transform: { x: 10, y: 5, scaleX: 1, scaleY: 1, rotation: 0, anchorX: 0, anchorY: 0 } } });
	});

	it('splits looping video into passes timed by HyperFrames', async () => {
		const passes = videoPasses(fixtureMedia().scenes[0]!.layers[0]!.children[0] as never, { start: 200, end: 2600 }, 1500);
		expect(passes).toEqual([
			{ startMs: 200, endMs: 1700, mediaMs: 0 },
			{ startMs: 1700, endMs: 2600, mediaMs: 0 }
		]);
		const project = await exportEditableProject(fixtureMedia(), { assets: tableLoader({ [FONT_ASSET]: font, [MEDIA_VIDEO_ASSET]: new Uint8Array([1]), [MEDIA_MUSIC_ASSET]: new Uint8Array([2]), [MEDIA_VOICE_ASSET]: new Uint8Array([3]) }), measurer });
		const html = project.get('index.html') as string;
		const videos = [...html.matchAll(/<video [^>]*>/gu)].map((m) => m[0]);
		expect(videos).toHaveLength(4);
		expect(videos[0]).toMatch(/id="cf-v-video-sound" src="assets\/[0-9a-f]{64}\.webm" data-start="0.1995" data-duration="1.5" data-media-start="0" muted playsinline preload="auto"/u);
		// Sound comes from the <audio> elements of mode 1, never from the video elements.
		expect(html.match(/<audio /gu)?.length).toBeGreaterThan(0);
	});

	it('is deterministic (same files, byte-identical zip)', async () => {
		const a = await exportEditable();
		const b = await exportEditable();
		expect([...a.project.keys()]).toEqual([...b.project.keys()]);
		expect(toZip(a.project)).toEqual(toZip(b.project));
	}, 30_000);

	it('checks its options and honours an abort', async () => {
		await expect(exportEditableProject(fixtureEditable(), { assets: editableAssets(), measurer, fps: 29 })).rejects.toMatchObject({ code: 'invalid' });
		await expect(exportEditableProject(fixtureEditable(), { assets: editableAssets(), measurer, rasterMaxFrames: 0 })).rejects.toMatchObject({ code: 'invalid' });
		const controller = new AbortController();
		controller.abort();
		await expect(exportEditableProject(fixtureEditable(), { assets: editableAssets(), measurer, signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
	});

	it('does not load the assets of rasterized and 3D nodes', async () => {
		const studio = editableFixtures().find((fixture) => fixture.name === 'studio')!;
		studio.assets.calls.length = 0;
		await exportEditableProject(studio.document, { assets: studio.assets, measurer, rasterize: stubRasterizer, rasterMaxFrames: 2 });
		expect(studio.assets.calls).not.toContain(DEMO_MODEL_ASSET);
	});
});

describe('exportEditableProject (mode 2): review fixes', () => {
	const shapesDoc = (scenes: CFDocument['scenes']): CFDocument => ({ ...fixtureEditable(), scenes });

	it('paints the fade_color overlay over the incoming scene', async () => {
		const { html } = await exportEditable(
			shapesDoc([scene('a', 800, '#ff0000', [rect('ra', 10, 10, 50, 50, '#00ff00')]), scene('b', 800, '#0000ff', [rect('rb', 10, 10, 50, 50, '#ffff00')], { transitionIn: { kind: 'fade_color', color: '#ffffff', durationMs: 400 } })])
		);
		// Siblings paint in tree order (no z-index without a door3d): the overlay must come after scene b.
		expect(html.indexOf('id="cf-fade-b"')).toBeGreaterThan(html.indexOf('id="cf-scene-b"'));
		expect(html.indexOf('id="cf-scene-b"')).toBeGreaterThan(html.indexOf('id="cf-scene-a"'));
		expect(html).not.toMatch(/z-index/u);
	});

	it('leaves opaque black behind the scenes, like the mode 1 canvas, where a 3D transition uncovers the frame', async () => {
		const { html } = await exportEditable(
			shapesDoc([scene('a', 800, '#ff0000', []), scene('b', 800, '#0000ff', [], { transitionIn: { kind: 'flip3d', durationMs: 400 } })])
		);
		expect(html).toMatch(/#cf-root \{[^}]*background: #000;/u);
	});

	it('sizes the filter region of a group over the whole scene when its children move', async () => {
		const child = rect('c', 0, 0, 40, 40, '#ffffff', { transform: { ...at(0, 0), x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 500 }] } } });
		const group = { id: 'g', type: 'group', visible: true, locked: false, transform: at(100, 100), opacity: 1, filters: [{ type: 'blur', strength: 2 }], children: [child] } as Node;
		const { html } = await exportEditable(shapesDoc([scene('s', 1000, '#000000', [group])]));
		const [, x, y, width, height] = /<filter id="cf-f-g" filterUnits="userSpaceOnUse" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/u.exec(html)!.map(Number) as number[];
		// The child covers x 0..540 over the scene (group px), y 0..40.
		expect(x).toBeLessThan(0);
		expect(x! + width!).toBeGreaterThan(540);
		expect(y).toBeLessThan(0);
		expect(y! + height!).toBeGreaterThan(40);
	});

	it('reveals typewriter backgrounds and decorations with the text, like truncateLayout', async () => {
		const node = { ...text('tw', 'Hello', 20, 20, 40), effects: [{ phase: 'in', preset: 'typewriter', durationMs: 900, delayMs: 100 }] } as TextNode;
		node.base = { ...node.base, underline: true, strike: true, background: '#ff0000' };
		const doc = shapesDoc([scene('s', 1500, '#000000', [node])]);
		const { html } = await exportEditable(doc);
		const r = replay(html);
		const layout = layoutText({ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width }, measurer);
		// Background, underline and strike of the one run.
		const bars = ['cf-bar-tw', 'cf-bar-tw-2', 'cf-bar-tw-3'];
		for (const id of bars) expect(element(html, id).attrs.style).toContain('visibility:hidden');
		for (let local = 0; local <= 1200; local += 17) {
			const visibleChars = resolveNodeState(node, local, 1500).visibleChars ?? Infinity;
			const run = truncateLayout(layout, visibleChars).lines[0]!.runs[0];
			for (const id of bars) {
				const style = element(html, id).attrs.style ?? '';
				const visibility = r.value(`#${id}`, 'visibility', local / 1000) ?? (style.includes('visibility:hidden') ? 'hidden' : 'inherit');
				expect(visibility, `${id} at ${local} ms`).toBe(run ? 'inherit' : 'hidden');
				if (!run) continue;
				const width = (r.value(`#${id}`, 'width', local / 1000) as string | undefined) ?? /width:([\d.]+)px/u.exec(style)![1];
				expect(Number.parseFloat(String(width)), `${id} width at ${local} ms`).toBeCloseTo(run.width, 3);
			}
		}
	});

	it('gives rasterize the document with its own asset sources', async () => {
		const doc = fixtureEditable();
		const png = demoPhotoPng();
		const dataSrc = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
		doc.assets[EDITABLE_PHOTO_ASSET] = { ...doc.assets[EDITABLE_PHOTO_ASSET]!, src: dataSrc };
		const layer = doc.scenes[0]!.layers[0]!;
		const photo = layer.children.find((node) => node.id === 'photo-node')!;
		layer.children.push({ ...photo, id: 'photo-keyed', mask: undefined, filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.2 } as never] } as Node);
		const requests: EditableRasterRequest[] = [];
		await exportEditableProject(doc, {
			assets: editableAssets(),
			measurer,
			rasterize: async (request) => {
				requests.push(request);
				return stubRasterizer(request);
			}
		});
		expect(requests.map((request) => request.nodeId)).toEqual(['photo-keyed']);
		// Sources (and so the caller's loader and font registrations) are the document's own, not the project's paths.
		expect(requests[0]!.doc.assets[EDITABLE_PHOTO_ASSET]).toEqual(doc.assets[EDITABLE_PHOTO_ASSET]);
		expect(requests[0]!.doc.assets[FONT_ASSET]).toEqual(doc.assets[FONT_ASSET]);
	});

	it('rasterizes a node with a static unsupported mask once, and per frame when the mask moves', async () => {
		const masked = (moving: boolean): CFDocument =>
			shapesDoc([
				scene('s', 10_000, '#000000', [
					rect('red', 0, 0, 100, 100, '#ff0000', { mask: { nodeId: 'm' } }),
					rect('m', 10, 10, 50, 50, '#ffffff', { stroke: { width: 2, color: '#000000' }, ...(moving ? { transform: { ...at(10, 10), x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 50 }] } } } : {}) })
				])
			]);
		expect(planEditableExport(masked(false)).unsupported).toEqual([{ nodeId: 'red', sceneId: 's', type: 'shape', reasons: ['mask'], animated: false }]);
		expect(planEditableExport(masked(true)).unsupported).toMatchObject([{ nodeId: 'red', reasons: ['mask'], animated: true }]);
		let calls = 0;
		const project = await exportEditableProject(masked(false), {
			assets: editableAssets(),
			measurer,
			rasterize: async (request) => {
				calls++;
				expect(request.mask).not.toBeNull();
				return stubRasterizer(request);
			}
		});
		expect(calls).toBe(1);
		expect((project.get('index.html') as string).match(/class="cf-media clip"/gu)).toBeNull();
	});

	it('keeps blend modes reaching behind static translated groups and reports the ones a group or layer isolates', async () => {
		const group = (id: string, extra: Partial<Extract<Node, { type: 'group' }>>, child: Node): Node => ({ id, type: 'group', visible: true, locked: false, transform: at(50, 40), opacity: 1, children: [child], ...extra }) as Node;
		const doc = shapesDoc([
			scene('s', 1000, '#000000', [
				rect('back', 0, 0, 640, 360, '#3366ff'),
				group('plain', {}, rect('screened', 0, 0, 60, 60, '#ff0000', { blendMode: 'screen' })),
				group('turned', { transform: at(200, 40, { rotation: 10 }) }, rect('multiplied', 0, 0, 60, 60, '#ff0000', { blendMode: 'multiply' })),
				group('blurred', { transform: at(300, 40, { rotation: 10 }), filters: [{ type: 'blur', strength: 1 }] }, rect('inside-filter', 0, 0, 60, 60, '#ff0000', { blendMode: 'multiply' }))
			])
		]);
		doc.scenes[0]!.layers.push({ id: 'faded', name: 'Faded', visible: true, locked: false, opacity: 0.5, children: [rect('top-blend', 400, 200, 60, 60, '#00ff00', { blendMode: 'multiply' })] });
		const plan = planEditableExport(doc);
		expect(plan.unsupported).toEqual([]);
		expect(plan.blendIsolated).toEqual([
			{ nodeId: 'multiplied', sceneId: 's', isolatedBy: 'turned' },
			{ nodeId: 'top-blend', sceneId: 's', isolatedBy: 'faded' }
		]);
		const { html, warnings } = await exportEditable(doc);
		// No CSS transform on the translated group: it is no stacking context.
		expect(element(html, 'cf-n-plain').attrs.style).toBe('left:50px;top:40px');
		expect(element(html, 'cf-n-turned').attrs.style).toMatch(/^transform:matrix\(/u);
		expect(warnings.filter((warning) => warning.code === 'blend_isolated').map((warning) => warning.nodeIds)).toEqual([['multiplied', 'top-blend']]);
	});

	it('draws door3d as two hinged halves of the outgoing scene above the incoming one', async () => {
		const doc = shapesDoc([
			scene('a', 800, '#ff0000', [rect('ra', 10, 10, 50, 50, '#00ff00', { effects: [{ phase: 'loop', preset: 'spin', durationMs: 800 }] })]),
			scene('b', 800, '#0000ff', [rect('rb', 10, 10, 50, 50, '#ffff00')], { transitionIn: { kind: 'door3d', durationMs: 400 } }),
			scene('c', 800, '#00ff00', [rect('rc', 10, 10, 50, 50, '#ff00ff')], { transitionIn: { kind: 'crossfade', durationMs: 400 } })
		]);
		expect(planEditableExport(doc).transitionFallbacks).toEqual([]);
		const { html, warnings } = await exportEditable(doc);
		expect(warnings.map((warning) => warning.code)).not.toContain('transition_fallback');
		const a = inner(html, 'cf-scene-a');
		const halves = [...a.matchAll(/<div class="cf-scene-out" style="([^"]+)">/gu)].map((m) => m[1]!);
		expect(halves).toHaveLength(2);
		expect(halves[0]).toBe('clip-path:inset(0 50% 0 0);transform:perspective(960px) translateX(-320px) rotateY(calc(-90deg * var(--cf-t1))) translateX(320px);filter:brightness(calc(1 - 0.3 * (1 - cos(calc(90deg * var(--cf-t1))))))');
		expect(halves[1]).toBe('clip-path:inset(0 0 0 50%);transform:perspective(960px) translateX(320px) rotateY(calc(90deg * var(--cf-t1))) translateX(-320px);filter:brightness(calc(1 - 0.3 * (1 - cos(calc(90deg * var(--cf-t1))))))');
		// The second copy has ids of its own, animated like the first.
		expect(a).toContain('id="cf-n-ra"');
		expect(a).toContain('id="cf-door-n-ra"');
		const r = replay(html);
		for (const t of [0.1, 0.5]) expect(r.value('#cf-door-n-ra', 'rotation', t)).toBeCloseTo(r.value('#cf-n-ra', 'rotation', t) as number, 6);
		expect(r.value('#cf-n-ra', 'rotation', 0.5)).toBeCloseTo(225, 6);
		// a above b during the door; c above b during the crossfade.
		const z = (id: string): number => Number(/z-index:(\d+)/u.exec(element(html, id).attrs.style ?? '')![1]);
		expect(z('cf-scene-a')).toBeGreaterThan(z('cf-scene-b'));
		expect(z('cf-scene-c')).toBeGreaterThan(z('cf-scene-b'));
		// B lies still under the doors.
		expect(element(html, 'cf-scene-b').attrs.style).not.toMatch(/transform|opacity|clip-path/u);
	});

	it('animates out effects, loop fades, zoom in-effects and effects in a clip window like core sampling', async () => {
		const centred = (id: string, x: number, effects: Node['effects'], extra: Partial<Extract<Node, { type: 'shape' }>> = {}): Node => rect(id, x, 100, 60, 60, '#ffffff', { transform: at(x, 100, { anchorX: 0.5, anchorY: 0.5 }), effects, ...extra });
		const nodes: Node[] = [
			centred('out-fade', 20, [{ phase: 'out', preset: 'fade', durationMs: 400 }]),
			centred('out-slide', 90, [{ phase: 'out', preset: 'slide_up', durationMs: 500, delayMs: 100 }]),
			centred('out-zoom', 160, [{ phase: 'out', preset: 'zoom', durationMs: 300 }]),
			centred('out-spin', 230, [{ phase: 'out', preset: 'spin', durationMs: 600 }]),
			centred('in-zoom', 300, [{ phase: 'in', preset: 'zoom', durationMs: 400, delayMs: 200 }]),
			centred('loop-fade', 370, [{ phase: 'loop', preset: 'fade', durationMs: 700, amount: 0.6 }]),
			centred(
				'windowed-fx',
				440,
				[
					{ phase: 'in', preset: 'fade', durationMs: 300 },
					{ phase: 'out', preset: 'slide_up', durationMs: 300 },
					{ phase: 'loop', preset: 'pulse', durationMs: 400, amount: 0.2 }
				],
				{ clip: { startMs: 500, durationMs: 1000 } }
			)
		];
		const duration = 2000;
		const { html } = await exportEditable(shapesDoc([scene('fx', duration, '#000000', nodes)]));
		const r = replay(html);
		for (const node of nodes) {
			const start = node.clip?.startMs ?? 0;
			const end = node.clip ? node.clip.startMs + node.clip.durationMs : duration;
			for (let local = start; local < end; local += 23) {
				const dom = chainState(html, r, node.id, local / 1000);
				const core = coreState(node, local, duration, textHeight);
				expectMatrixClose(dom.matrix, core.matrix, `${node.id} at ${local} ms`);
				expect(dom.opacity, `${node.id} opacity at ${local} ms`).toBeCloseTo(core.opacity, 3);
			}
		}
	});
});

describe('HyperFrames validator (@hyperframes/core 0.9.107), mode 2', () => {
	for (const fixture of editableFixtures()) {
		it(`accepts the ${fixture.name} fixture`, async () => {
			const project = await exportEditableProject(fixture.document, { assets: fixture.assets, measurer, rasterize: stubRasterizer, rasterMaxFrames: 30 });
			const dir = writeProject(project, `editable-${fixture.name}`);
			const result = await validateHyperframeHtmlContract(project.get('index.html') as string, { dir });
			expect(result).toEqual({ isValid: true, missingKeys: [], failureReason: null });
		});
	}
});

describe('regression fixes (mode 2)', () => {
	it('sanitizes hostile font family names in @font-face to prevent <style> breakout XSS', async () => {
		const hostileFamily = '</style><script>alert(1)</script>"\'\\;{}';
		const node = text('t', 'Hi', 10, 10, 20);
		node.base = { ...node.base, fontFamily: hostileFamily };
		const doc: CFDocument = {
			...fixtureEditable(),
			fonts: [{ family: hostileFamily, weight: 700, style: 'normal', assetId: FONT_ASSET }],
			scenes: [scene('s', 500, '#000000', [node])]
		};
		const { html } = await exportEditable(doc);
		expect(html).not.toContain('</style><script>alert(1)</script>');
		expect(html.match(/<script>/gu)).toHaveLength(1);
		expect(html).toContain('@font-face { font-family: "/style script alert(1) /script";');
		expect(html).toContain('font-family:&quot;/style script alert(1) /script&quot;, sans-serif');
	});

	it('holds local time 0 during incoming transition for out effects that start before local time 0', async () => {
		const node = rect('early-out', 40, 40, 60, 60, '#ffffff', {
			effects: [{ phase: 'out', preset: 'fade', durationMs: 500 }]
		});
		const doc: CFDocument = {
			...fixtureEditable(),
			scenes: [
				scene('a', 600, '#000000', [rect('ra', 0, 0, 20, 20, '#ff0000')]),
				scene('b', 300, '#111111', [node], { transitionIn: { kind: 'crossfade', durationMs: 200 } })
			]
		};
		const { html } = await exportEditable(doc);
		const r = replay(html);
		// Incoming scene b starts at document 600 ms, visible from 400 ms (transition 400..600 ms).
		// During 400..600 ms, core holds scene b at local time 0, so opacity must stay at core(0).
		const opacityAtZero = resolveNodeState(node, 0, 300).opacity;
		for (const docMs of [400, 450, 500, 599]) {
			const actual = chainState(html, r, 'early-out', docMs / 1000).opacity;
			expect(actual, `opacity at doc ${docMs} ms`).toBeCloseTo(opacityAtZero, 4);
		}
		for (let local = 0; local <= 300; local += 25) {
			const actual = chainState(html, r, 'early-out', (600 + local) / 1000).opacity;
			const expected = resolveNodeState(node, local, 300).opacity;
			expect(actual, `opacity at local ${local} ms`).toBeCloseTo(expected, 4);
		}
	});

	it('matches font families case-insensitively and trimmed, and bounds tiny-period loop effects', async () => {
		const node = text('t', 'Case match', 10, 10, 20);
		node.base = { ...node.base, fontFamily: ' inter ' };
		const doc: CFDocument = {
			...fixtureEditable(),
			fonts: [{ family: 'Inter', weight: 700, style: 'normal', assetId: FONT_ASSET }],
			scenes: [
				scene('s', 1000, '#000000', [
					node,
					rect('fast', 0, 0, 10, 10, '#ffffff', { effects: [{ phase: 'loop', preset: 'spin', durationMs: 1 }] })
				])
			]
		};
		const { html } = await exportEditable(doc);
		expect(html).toContain('Case match');
		const r = replay(html);
		expect(r.tracks.length).toBeGreaterThan(0);
	});

	it('skips unloaded fonts in hidden layers, guide layers, and hidden nodes while requiring them for visible text', async () => {
		const missingText = (id: string, visible = true, family = 'Unloaded Display'): TextNode => {
			const node = text(id, 'Hidden text', 10, 10, 20);
			node.visible = visible;
			node.base = { ...node.base, fontFamily: family };
			return node;
		};
		const doc: CFDocument = {
			...fixtureEditable(),
			scenes: [
				{
					id: 's',
					name: 's',
					background: '#000000',
					durationMs: 1000,
					layers: [
						{
							id: 'visible-layer',
							name: 'Visible',
							visible: true,
							locked: false,
							opacity: 1,
							children: [
								text('drawn-text', 'Visible Inter', 10, 10, 20),
								missingText('hidden-text', false, 'Unloaded Hidden'),
								{
									id: 'hidden-group',
									type: 'group',
									visible: false,
									locked: false,
									transform: at(0, 0),
									opacity: 1,
									children: [missingText('in-hidden-group', true, 'Unloaded Group')]
								} as Node
							]
						},
						{
							id: 'hidden-layer',
							name: 'Hidden Layer',
							visible: false,
							locked: false,
							opacity: 1,
							children: [missingText('in-hidden-layer', true, 'Unloaded Layer')]
						},
						{
							id: 'guide-layer',
							name: 'Guide Layer',
							visible: true,
							locked: false,
							opacity: 1,
							role: 'guide',
							children: [missingText('in-guide-layer', true, 'Unloaded Guide')]
						}
					]
				}
			]
		};
		const project = await exportEditableProject(doc, { assets: tableLoader({ [FONT_ASSET]: font }), measurer, fonts: 'require' });
		const html = project.get('index.html') as string;
		expect(html).toContain('Visible Inter');
		expect(html).not.toContain('Hidden text');

		// Visible drawn text still rejects with missing_fonts.
		const failing: CFDocument = {
			...doc,
			scenes: [scene('s', 1000, '#000000', [missingText('visible-missing', true, 'Missing Visible Font')])]
		};
		await expect(exportEditableProject(failing, { assets: tableLoader({ [FONT_ASSET]: font }), measurer, fonts: 'require' })).rejects.toMatchObject({
			code: 'missing_fonts',
			families: ['Missing Visible Font']
		});
	});

	it('does not load image, svg, video, model3d, or audio assets referenced only by hidden layers, guide layers, or hidden nodes', async () => {
		const hiddenNodes = (prefix: string): Node[] => [
			{
				id: `${prefix}-img`,
				type: 'image',
				visible: true,
				locked: false,
				transform: at(0, 0),
				opacity: 1,
				width: 50,
				height: 50,
				assetId: 'hidden-img',
				fit: 'contain'
			} as Node,
			{
				id: `${prefix}-svg`,
				type: 'svg',
				visible: true,
				locked: false,
				transform: at(0, 0),
				opacity: 1,
				width: 50,
				height: 50,
				assetId: 'hidden-svg',
				mode: 'vector'
			} as Node,
			{
				id: `${prefix}-video`,
				type: 'video',
				visible: true,
				locked: false,
				transform: at(0, 0),
				opacity: 1,
				width: 50,
				height: 50,
				assetId: 'hidden-video',
				trimInMs: 0,
				playbackRate: 1,
				loop: false,
				volume: 1,
				muted: false
			} as Node,
			{
				id: `${prefix}-model`,
				type: 'model3d',
				visible: true,
				locked: false,
				transform: at(0, 0),
				opacity: 1,
				width: 50,
				height: 50,
				source: { kind: 'asset', assetId: 'hidden-model' },
				rotX: 0,
				rotY: 0,
				rotZ: 0,
				camera: { fov: 35, distance: 4 },
				environment: 'room'
			} as Node,
			{
				id: `${prefix}-audio`,
				type: 'audio',
				visible: true,
				locked: false,
				transform: at(0, 0),
				opacity: 1,
				assetId: 'hidden-audio',
				trimInMs: 0,
				volume: 1
			} as Node
		];

		const baseDoc = fixtureEditable();
		const doc: CFDocument = {
			...baseDoc,
			assets: {
				...baseDoc.assets,
				'hidden-img': { id: 'hidden-img', kind: 'image', src: 'asset:hidden.png', mime: 'image/png', width: 50, height: 50 },
				'hidden-svg': { id: 'hidden-svg', kind: 'svg', src: 'asset:hidden.svg', mime: 'image/svg+xml' },
				'hidden-video': { id: 'hidden-video', kind: 'video', src: 'asset:hidden.webm', mime: 'video/webm', width: 50, height: 50, durationMs: 1000, hasAudio: true },
				'hidden-model': { id: 'hidden-model', kind: 'model3d', src: 'asset:hidden.glb', mime: 'model/gltf-binary' },
				'hidden-audio': { id: 'hidden-audio', kind: 'audio', src: 'asset:hidden.webm', mime: 'audio/webm', durationMs: 1000 },
				'hidden-var-img': { id: 'hidden-var-img', kind: 'image', src: 'asset:hidden-var.png', mime: 'image/png', width: 50, height: 50 },
				'drawn-img': { id: 'drawn-img', kind: 'image', src: 'asset:drawn.png', mime: 'image/png', width: 50, height: 50 },
				'drawn-audio': { id: 'drawn-audio', kind: 'audio', src: 'asset:drawn.webm', mime: 'audio/webm', durationMs: 1000 },
				'track-audio': { id: 'track-audio', kind: 'audio', src: 'asset:track.webm', mime: 'audio/webm', durationMs: 1000 }
			},
			variables: {
				hiddenImageVar: { type: 'image', default: 'hidden-var-img' }
			},
			audioTracks: [
				{ id: 'bg', name: 'BG', clips: [{ assetId: 'track-audio', startMs: 0, trimInMs: 0, durationMs: 1000, volume: 0.5, fadeInMs: 0, fadeOutMs: 0 }] }
			],
			scenes: [
				{
					id: 's',
					name: 's',
					background: '#000000',
					durationMs: 1000,
					layers: [
						{
							id: 'visible-layer',
							name: 'Visible',
							visible: true,
							locked: false,
							opacity: 1,
							children: [
								{
									id: 'drawn-img-node',
									type: 'image',
									visible: true,
									locked: false,
									transform: at(0, 0),
									opacity: 1,
									width: 50,
									height: 50,
									assetId: 'drawn-img',
									fit: 'contain',
									clip: { startMs: 100, durationMs: 500 }
								} as Node,
								{
									id: 'drawn-audio-node',
									type: 'audio',
									visible: true,
									locked: false,
									transform: at(0, 0),
									opacity: 1,
									assetId: 'drawn-audio',
									trimInMs: 0,
									volume: 1
								} as Node,
								...hiddenNodes('hidden').map((node) => ({ ...node, visible: false }) as Node),
								{
									id: 'hidden-var-node',
									type: 'image',
									visible: false,
									locked: false,
									transform: at(0, 0),
									opacity: 1,
									width: 50,
									height: 50,
									assetId: { var: 'hiddenImageVar' },
									fit: 'contain'
								} as Node,
								{
									id: 'hidden-group',
									type: 'group',
									visible: false,
									locked: false,
									transform: at(0, 0),
									opacity: 1,
									children: hiddenNodes('group')
								} as Node
							]
						},
						{
							id: 'hidden-layer',
							name: 'Hidden',
							visible: false,
							locked: false,
							opacity: 1,
							children: hiddenNodes('layer')
						},
						{
							id: 'guide-layer',
							name: 'Guide',
							visible: true,
							locked: false,
							opacity: 1,
							role: 'guide',
							children: hiddenNodes('guide')
						}
					]
				}
			]
		};

		const loader = tableLoader({
			'drawn-img': demoPhotoPng(),
			'drawn-audio': new Uint8Array([1, 2, 3]),
			'track-audio': new Uint8Array([4, 5, 6])
		});
		const project = await exportEditableProject(doc, { assets: loader, measurer });
		expect(loader.calls.sort()).toEqual(['drawn-audio', 'drawn-img', 'track-audio']);
		expect(loader.calls).not.toContain('hidden-img');
		expect(loader.calls).not.toContain('hidden-svg');
		expect(loader.calls).not.toContain('hidden-video');
		expect(loader.calls).not.toContain('hidden-model');
		expect(loader.calls).not.toContain('hidden-audio');
		expect(loader.calls).not.toContain('hidden-var-img');
		const html = project.get('index.html') as string;
		expect(html).toContain('data-cf-event="drawn-audio-node"');
		expect(html).toContain('data-cf-event="bg/0"');
	});

	it('emits per-layer parallax camera transforms in editable mode for static and animated cameras', async () => {
		const box = (id: string, x: number, y: number, fill: string): Node => ({
			id,
			type: 'shape',
			shape: 'rect',
			visible: true,
			locked: false,
			transform: at(x, y),
			opacity: 1,
			width: 100,
			height: 100,
			fill
		});
		const doc: CFDocument = {
			schemaVersion: '1.0',
			id: 'parallax-doc',
			title: 'Parallax',
			width: 400,
			height: 200,
			fps: 30,
			background: '#000000',
			fonts: [],
			assets: {},
			variables: {},
			audioTracks: [],
			scenes: [
				{
					id: 's1',
					name: 'Parallax',
					durationMs: 2000,
					camera: {
						rect: {
							keyframes: [
								{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } },
								{ atMs: 2000, value: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }
							]
						}
					},
					layers: [
						{
							id: 'bg',
							name: 'BG',
							visible: true,
							locked: false,
							opacity: 1,
							parallax: 0,
							children: [box('r-bg', 0, 0, '#112233')]
						},
						{
							id: 'mid',
							name: 'Mid',
							visible: true,
							locked: false,
							opacity: 1,
							parallax: 0.5,
							children: [box('r-mid', 20, 20, '#445566')]
						},
						{
							id: 'fg',
							name: 'FG',
							visible: true,
							locked: false,
							opacity: 1,
							parallax: 1.5,
							children: [box('r-fg', 40, 40, '#778899')]
						}
					]
				}
			]
		};
		const project = await exportEditableProject(doc, { measurer });
		const html = project.get('index.html') as string;
		// Camera container itself stays neutral when per-layer parallax is active
		expect(html).toContain('<div class="cf-cam" id="cf-cam-s1" style="width:400px;height:200px">');
		// BG layer (parallax 0) stays pinned without camera transform animation
		expect(html).toContain('<div class="cf-layer" id="cf-layer-bg" data-cf-layer="bg">');
		// Mid and FG layers each have their own animated --cf-cx/cy/cw/ch camera transforms
		expect(html).toContain('id="cf-layer-mid" data-cf-layer="mid" style="--cf-cx:');
		expect(html).toContain('id="cf-layer-fg" data-cf-layer="fg" style="--cf-cx:');
		// Mid zooms to effW = 0.75 (effX = 0.125) at end; FG zooms to effW = 0.25 (effX = 0.375) at end
		expect(html).toContain('["cf-layer-mid", "--cf-cx", [[0, 0], [2000, 0.125]]]');
		expect(html).toContain('["cf-layer-mid", "--cf-cw", [[0, 1], [2000, 0.75]]]');
		expect(html).toContain('["cf-layer-fg", "--cf-cx", [[0, 0], [2000, 0.375]]]');
		expect(html).toContain('["cf-layer-fg", "--cf-cw", [[0, 1], [2000, 0.25]]]');
	});
});

void text;
