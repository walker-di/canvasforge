// Procedural drawing (CF-307): `proceduralPrimitives(node, localMs)` turns a procedural node into
// flat drawable primitives in node-local px. Every backend (renderer-pixi Graphics, exporter-svg
// vector output) draws these, so they agree. Pure: a function of the node and the time only (no
// state between frames, randomness only from the node's seed), so frames can be drawn in any order.
import { clamp01, ease } from '../animate.js';
import { mulberry32 } from '../random.js';
import { parseHexColor } from '../scene/color.js';
import type { Ms, ProceduralNode } from '../types.js';
import { MAX_CHART_VALUES, MAX_PARTICLES, MAX_PROCEDURAL_COLORS, MAX_SPECTRUM_BARS, hashSeed, proceduralParam, splitProceduralList } from './params.js';

/** A colour of a primitive: `#rrggbb`, its 24-bit value, and the alpha (colour alpha x the primitive's own). */
interface Paint {
	/** `#rrggbb`, lower case. */
	color: string;
	/** `0xrrggbb`. */
	rgb: number;
	/** `0..1`. */
	alpha: number;
}

/** A filled rectangle (`radius`: corner radius, already clamped to half the shorter side). */
export interface ProceduralRect extends Paint {
	kind: 'rect';
	x: number;
	y: number;
	width: number;
	height: number;
	radius: number;
}

/** A filled circle. */
export interface ProceduralCircle extends Paint {
	kind: 'circle';
	x: number;
	y: number;
	r: number;
}

/** An open stroked polyline (`points` = x0, y0, x1, y1, ...), round caps and joins. */
export interface ProceduralPolyline extends Paint {
	kind: 'polyline';
	points: number[];
	width: number;
}

/** A single line of text centred on `x`, its alphabetic baseline at `y`. */
export interface ProceduralText extends Paint {
	kind: 'text';
	x: number;
	y: number;
	text: string;
	/** Font size, px. */
	size: number;
	fontFamily: string;
}

/** One drawable primitive, in node-local px (the node box is `0, 0, width, height`). */
export type ProceduralPrimitive = ProceduralRect | ProceduralCircle | ProceduralPolyline | ProceduralText;

/** What {@link proceduralPrimitives} returns. */
export interface ProceduralFrame {
	/** Drawn in order (later on top). */
	primitives: ProceduralPrimitive[];
	/**
	 * Whether some primitive may reach outside the node box (particles): the
	 * backends then clip the drawing to `0, 0, width, height`.
	 */
	clip: boolean;
}

function paint(color: string, alpha = 1): Paint {
	const parsed = parseHexColor(color);
	return { color: `#${parsed.rgb.toString(16).padStart(6, '0')}`, rgb: parsed.rgb, alpha: clamp01(parsed.alpha * alpha) };
}

function numberParam(node: ProceduralNode, key: string): number {
	return proceduralParam(node, key) as number;
}

function stringParam(node: Pick<ProceduralNode, 'preset' | 'params'>, key: string): string {
	return String(proceduralParam(node, key));
}

const COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;

/** The usable colours of a `colors` parameter (at least one: its default). */
function colors(node: ProceduralNode): string[] {
	const out = splitProceduralList(stringParam(node, 'colors'))
		.filter((item) => COLOR.test(item))
		.slice(0, MAX_PROCEDURAL_COLORS);
	return out.length > 0 ? out : ['#ffffff'];
}

/**
 * Time the animation runs at: scene-local `localMs` minus the node's clip
 * start (a node with a clip window starts its animation when it appears),
 * never negative. Non-finite times count as 0.
 */
export function proceduralTime(node: Pick<ProceduralNode, 'clip'>, localMs: Ms): number {
	if (!Number.isFinite(localMs)) return 0;
	return Math.max(0, localMs - (node.clip?.startMs ?? 0));
}

/**
 * The drawable primitives of `node` at scene-local `localMs` (see
 * {@link proceduralTime}), in node-local px. Pure and deterministic: the same
 * node and time always give the same primitives, whatever was drawn before.
 * Parameters are read with `proceduralParam` (defaults for missing or
 * unusable values, numbers clamped into their ranges, so a huge `count` draws
 * at most `MAX_PARTICLES`). A box with a side that is not a positive finite
 * number draws nothing.
 *
 * - bar-chart: one rect per value (plus a baseline rect and label texts,
 *   with `clip: true` when it has labels);
 * - particles: one circle (or square rect) per live particle inside the box,
 *   with `clip: true`;
 * - spectrum: one rect per bar, or one polyline for the `wave` shape (its
 *   points inset by half the line width, so the round caps stay inside).
 */
export function proceduralPrimitives(node: ProceduralNode, localMs: Ms): ProceduralFrame {
	const { width, height } = node;
	if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) return { primitives: [], clip: false };
	const t = proceduralTime(node, localMs);
	const clip = proceduralClipsToBox(node);
	switch (node.preset) {
		case 'bar-chart':
			return { primitives: barChart(node, t), clip };
		case 'particles':
			return { primitives: particles(node, t), clip };
		case 'spectrum':
			return { primitives: spectrum(node, t), clip };
		default:
			return { primitives: [], clip: false };
	}
}

/**
 * Whether `node`'s primitives can leave its box, so backends clip them to
 * `0, 0, width, height` (`ProceduralFrame.clip`, the same at every time):
 * particles, and a bar chart that draws labels (a label wider than its bar's
 * slot). Everything else stays inside by construction (the spectrum wave is
 * inset by half its line width).
 */
export function proceduralClipsToBox(node: Pick<ProceduralNode, 'preset' | 'params'>): boolean {
	if (node.preset === 'particles') return true;
	return node.preset === 'bar-chart' && proceduralFontFamily(node) !== undefined;
}

/**
 * The font family a node's drawing needs (the bar chart's labels), or
 * `undefined` when it draws no text, so renderers can load it first.
 */
export function proceduralFontFamily(node: Pick<ProceduralNode, 'preset' | 'params'>): string | undefined {
	if (node.preset !== 'bar-chart') return undefined;
	return splitProceduralList(stringParam(node, 'labels')).some((label) => label !== '') ? stringParam(node, 'font') : undefined;
}

/** The numbers of a bar chart's `values` (items that do not parse, such as an unresolved placeholder, are 0). */
export function chartValues(node: ProceduralNode): number[] {
	return splitProceduralList(stringParam(node, 'values'))
		.slice(0, MAX_CHART_VALUES)
		.map((item) => {
			const value = item === '' ? Number.NaN : Number(item);
			return Number.isFinite(value) ? Math.max(-1e12, Math.min(1e12, value)) : 0;
		});
}

function barChart(node: ProceduralNode, t: number): ProceduralPrimitive[] {
	const { width, height } = node;
	const values = chartValues(node);
	const out: ProceduralPrimitive[] = [];
	const labels = splitProceduralList(stringParam(node, 'labels')).slice(0, MAX_CHART_VALUES);
	const labelSize = numberParam(node, 'labelSize');
	const hasLabels = labels.some((label) => label !== '');
	const band = hasLabels ? Math.min(height * 0.5, labelSize * 1.6) : 0;
	const plot = height - band;
	const axis = stringParam(node, 'axis') === 'baseline';
	const axisWidth = Math.max(1, Math.min(4, height / 200));
	if (values.length === 0) return out;
	const top = Math.max(0, numberParam(node, 'max') > 0 ? numberParam(node, 'max') : 0, ...values);
	const bottom = Math.min(0, ...values);
	const span = top - bottom > 0 ? top - bottom : 1;
	const zeroY = (plot * top) / span;
	const slot = width / values.length;
	const barWidth = slot * (1 - numberParam(node, 'gap'));
	const radius = numberParam(node, 'radius');
	const growMs = numberParam(node, 'growMs');
	const stagger = numberParam(node, 'staggerMs');
	const palette = colors(node);
	for (const [index, value] of values.entries()) {
		const grow = growMs > 0 ? ease('ease_out', (t - index * stagger) / growMs) : 1;
		const barHeight = Math.min(plot, (Math.abs(Math.min(value, top)) * plot * grow) / span);
		if (!(barHeight > 0 && barWidth > 0)) continue;
		const x = index * slot + (slot - barWidth) / 2;
		const y = value >= 0 ? zeroY - barHeight : zeroY;
		out.push({ kind: 'rect', x, y, width: barWidth, height: barHeight, radius: Math.max(0, Math.min(radius, barWidth / 2, barHeight / 2)), ...paint(palette[index % palette.length]!) });
	}
	if (axis) {
		const y = Math.min(Math.max(0, zeroY - axisWidth / 2), Math.max(0, plot - axisWidth));
		out.push({ kind: 'rect', x: 0, y, width, height: Math.min(axisWidth, plot), radius: 0, ...paint(stringParam(node, 'axisColor')) });
	}
	if (hasLabels && band > 0) {
		const labelPaint = paint(stringParam(node, 'labelColor'));
		const size = Math.min(labelSize, band / 1.2);
		const fontFamily = stringParam(node, 'font');
		for (const [index, label] of labels.entries()) {
			if (index >= values.length || label === '') continue;
			out.push({ kind: 'text', x: index * slot + slot / 2, y: plot + band * 0.72, text: label, size, fontFamily, ...labelPaint });
		}
	}
	return out;
}

const DEG = Math.PI / 180;

function particles(node: ProceduralNode, t: number): ProceduralPrimitive[] {
	const { width, height } = node;
	const count = Math.min(MAX_PARTICLES, numberParam(node, 'count'));
	const emitter = stringParam(node, 'emitter');
	const direction = numberParam(node, 'direction') * DEG;
	const spread = numberParam(node, 'spread') * DEG;
	const speed = numberParam(node, 'speed');
	const gravity = numberParam(node, 'gravity');
	const lifetime = numberParam(node, 'lifetimeMs');
	const size = numberParam(node, 'size');
	const jitter = numberParam(node, 'sizeJitter');
	const fade = numberParam(node, 'fade');
	const square = stringParam(node, 'shape') === 'square';
	const palette = colors(node).map((color) => paint(color));
	const seed = Number.isFinite(node.seed) ? node.seed : 0;
	const out: ProceduralPrimitive[] = [];
	const cx = width / 2;
	const cy = height / 2;
	const ring = Math.min(width, height) * 0.45;
	for (let i = 0; i < count; i++) {
		// Per particle (all lives): its life length and where in its first life time 0 falls.
		const own = mulberry32(hashSeed(seed, i));
		const life = lifetime * (0.75 + 0.5 * own());
		const total = t + own() * life;
		const cycle = Math.floor(total / life);
		const age = total - cycle * life;
		// Per life: where and how it is born.
		const random = mulberry32(hashSeed(seed, i, cycle + 1));
		const u = random();
		const v = random();
		let x0: number;
		let y0: number;
		if (emitter === 'point') {
			x0 = cx;
			y0 = cy;
		} else if (emitter === 'line') {
			x0 = u * width;
			y0 = height;
		} else if (emitter === 'ring') {
			x0 = cx + ring * Math.cos(u * 2 * Math.PI);
			y0 = cy + ring * Math.sin(u * 2 * Math.PI);
		} else {
			x0 = u * width;
			y0 = v * height;
		}
		const angle = direction + (random() - 0.5) * spread;
		const velocity = speed * (0.5 + random());
		const radius = size * (1 - jitter * random());
		const fill = palette[Math.min(palette.length - 1, Math.floor(random() * palette.length))]!;
		const seconds = age / 1000;
		const x = x0 + Math.cos(angle) * velocity * seconds;
		const y = y0 + Math.sin(angle) * velocity * seconds + 0.5 * gravity * seconds * seconds;
		if (x + radius < 0 || y + radius < 0 || x - radius > width || y - radius > height || !(radius > 0)) continue;
		const phase = age / life;
		const alpha = fade > 0 ? clamp01(Math.min(phase / fade, (1 - phase) / fade)) : 1;
		if (!(alpha > 0)) continue;
		const color = { color: fill.color, rgb: fill.rgb, alpha: fill.alpha * alpha };
		if (square) out.push({ kind: 'rect', x: x - radius, y: y - radius, width: radius * 2, height: radius * 2, radius: 0, ...color });
		else out.push({ kind: 'circle', x, y, r: radius, ...color });
	}
	return out;
}

/** `#rrggbb` between the palette's colours at `f` (0..1), alpha too; linear in sRGB. */
function mixPalette(palette: readonly string[], f: number): Paint {
	if (palette.length === 1) return paint(palette[0]!);
	const scaled = clamp01(f) * (palette.length - 1);
	const index = Math.min(palette.length - 2, Math.floor(scaled));
	const k = scaled - index;
	const a = parseHexColor(palette[index]!);
	const b = parseHexColor(palette[index + 1]!);
	const channel = (shift: number): number => Math.round(((a.rgb >> shift) & 0xff) * (1 - k) + ((b.rgb >> shift) & 0xff) * k);
	const rgb = (channel(16) << 16) | (channel(8) << 8) | channel(0);
	return { color: `#${rgb.toString(16).padStart(6, '0')}`, rgb, alpha: clamp01(a.alpha * (1 - k) + b.alpha * k) };
}

/**
 * Synthetic spectrum levels (0..1) of `bars` bars at node time `t` ms: a
 * seeded beat (96..128 BPM) that drives the low bars, plus two slow seeded
 * oscillations per bar and a tilt towards the low end. Not an analysis of
 * any audio. `speed` scales time (0 = still). Pure.
 */
export function spectrumLevels(seed: number, bars: number, t: number, speed: number, minLevel: number): number[] {
	const count = Math.max(0, Math.min(MAX_SPECTRUM_BARS, Math.floor(bars)));
	const time = (Math.max(0, t) * speed) / 1000;
	const global = mulberry32(hashSeed(Number.isFinite(seed) ? seed : 0, 0x5bec));
	const bpm = 96 + 32 * global();
	const offset = global();
	const beat = time * (bpm / 60) + offset;
	const kick = Math.exp(-5 * (beat - Math.floor(beat)));
	const levels: number[] = [];
	for (let i = 0; i < count; i++) {
		const random = mulberry32(hashSeed(Number.isFinite(seed) ? seed : 0, 0x5bec, i + 1));
		const f1 = 0.3 + 1.2 * random();
		const f2 = 1.4 + 2.6 * random();
		const p1 = random() * 2 * Math.PI;
		const p2 = random() * 2 * Math.PI;
		const x = count > 1 ? i / (count - 1) : 0;
		const tilt = 1 - 0.45 * x;
		const motion = 0.38 + 0.22 * Math.sin(2 * Math.PI * f1 * time + p1) + 0.14 * Math.sin(2 * Math.PI * f2 * time + p2) + 0.32 * kick * Math.pow(1 - x, 1.5);
		levels.push(clamp01(minLevel + (1 - minLevel) * clamp01(tilt * motion)));
	}
	return levels;
}

function spectrum(node: ProceduralNode, t: number): ProceduralPrimitive[] {
	const { width, height } = node;
	const bars = numberParam(node, 'bars');
	const shape = stringParam(node, 'shape');
	const levels = spectrumLevels(node.seed, bars, t, numberParam(node, 'speed'), numberParam(node, 'minLevel'));
	const palette = colors(node);
	const slot = width / Math.max(1, levels.length);
	const barWidth = slot * (1 - numberParam(node, 'gap'));
	const radius = numberParam(node, 'radius');
	const out: ProceduralPrimitive[] = [];
	if (shape === 'wave') {
		const lineWidth = numberParam(node, 'lineWidth');
		const half = lineWidth / 2;
		const points: number[] = [];
		// Inset by the round caps' radius (centred when the box is narrower than the line).
		const insetX = (x: number): number => (width > lineWidth ? Math.min(width - half, Math.max(half, x)) : width / 2);
		for (const [index, level] of levels.entries()) {
			points.push(insetX(index * slot + slot / 2), Math.min(height - half, Math.max(half, height - level * height)));
		}
		if (levels.length === 1) points.push(insetX(width - slot / 2) + 1e-3, points[1]!);
		out.push({ kind: 'polyline', points, width: lineWidth, ...paint(palette[0]!) });
		return out;
	}
	if (!(barWidth > 0)) return out;
	for (const [index, level] of levels.entries()) {
		const barHeight = level * height;
		if (!(barHeight > 0)) continue;
		const x = index * slot + (slot - barWidth) / 2;
		const y = shape === 'mirror' ? (height - barHeight) / 2 : height - barHeight;
		const fill = mixPalette(palette, levels.length > 1 ? index / (levels.length - 1) : 0);
		out.push({ kind: 'rect', x, y, width: barWidth, height: barHeight, radius: Math.max(0, Math.min(radius, barWidth / 2, barHeight / 2)), ...fill });
	}
	return out;
}
