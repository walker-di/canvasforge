// Procedural node parameters (CF-307): the documented parameters of each preset with their
// defaults and ranges, how a stored value is read back (default when absent or unusable, clamped
// when out of range), and the validation the editing commands run (`proceduralParamIssues`; the
// document schema stays lenient so older documents keep loading). DOM-free and pure.
import type { ProceduralNode } from '../types.js';

/** Every procedural preset of the schema (`ProceduralNode.preset`). */
export const PROCEDURAL_PRESETS = ['bar-chart', 'particles', 'spectrum'] as const;
/** See {@link PROCEDURAL_PRESETS}. */
export type ProceduralPreset = (typeof PROCEDURAL_PRESETS)[number];

/** Most bars of a bar chart (`values` items past it are ignored; validation refuses more). */
export const MAX_CHART_VALUES = 64;
/** Most particles one node draws (`count` is clamped to it). */
export const MAX_PARTICLES = 2000;
/** Most bars of a spectrum. */
export const MAX_SPECTRUM_BARS = 256;
/** Most colours of a `colors` list. */
export const MAX_PROCEDURAL_COLORS = 16;
/** Longest string parameter (the schema's limit). */
export const MAX_PROCEDURAL_STRING = 500;

/** A number parameter: stored as a number in `min..max` (whole when `integer`). */
export interface ProceduralNumberSpec {
	readonly type: 'number';
	readonly default: number;
	readonly min: number;
	readonly max: number;
	/** UI step (arrow keys). */
	readonly step: number;
	readonly integer?: boolean;
}

/** A colour parameter: `#rrggbb` or `#rrggbbaa`. */
export interface ProceduralColorSpec {
	readonly type: 'color';
	readonly default: string;
}

/**
 * A list parameter stored as text, items separated by commas:
 * - `colors`: 1..`maxItems` colours (`#rrggbb[aa]`); an item may be a whole
 *   `{{ name }}` template placeholder (resolved before drawing; an item that
 *   is not a colour then is skipped, and with none left the default draws);
 * - `numbers`: up to `maxItems` finite numbers; an item may be a whole
 *   `{{ name }}` placeholder (an unresolved item draws as 0), but not text
 *   around one (`abc{{x}}` or `5{{x}}` is refused);
 * - `labels`: up to `maxItems` texts (empty items allowed), placeholders allowed.
 */
export interface ProceduralListSpec {
	readonly type: 'colors' | 'numbers' | 'labels';
	readonly default: string;
	readonly maxItems: number;
}

/** A choice among `options`. */
export interface ProceduralChoiceSpec {
	readonly type: 'choice';
	readonly default: string;
	readonly options: readonly string[];
}

/** A free text (a font family). */
export interface ProceduralTextSpec {
	readonly type: 'text';
	readonly default: string;
	readonly maxLength: number;
}

/** One documented parameter. */
export type ProceduralParamSpec = ProceduralNumberSpec | ProceduralColorSpec | ProceduralListSpec | ProceduralChoiceSpec | ProceduralTextSpec;

const num = (value: number, min: number, max: number, step: number, integer = false): ProceduralNumberSpec =>
	Object.freeze(integer ? { type: 'number', default: value, min, max, step, integer: true } : { type: 'number', default: value, min, max, step });
const colour = (value: string): ProceduralColorSpec => Object.freeze({ type: 'color', default: value });
const list = (type: ProceduralListSpec['type'], value: string, maxItems: number): ProceduralListSpec => Object.freeze({ type, default: value, maxItems });
const choice = (value: string, options: readonly string[]): ProceduralChoiceSpec => Object.freeze({ type: 'choice', default: value, options: Object.freeze([...options]) });

/**
 * The parameters of each preset, in the order an inspector lists them. A
 * parameter absent from `node.params` (or unusable: wrong type, out of
 * range) draws with its default.
 *
 * Bar chart (`bar-chart`): `values` (comma list of numbers, or `{{ name }}`
 * of a text variable holding one; negative values hang below the baseline),
 * `labels` (comma list under the bars, empty for none), `colors` (cycled per
 * bar), `gap` (share of each bar's slot left empty, 0..0.9), `radius`
 * (corner radius px), `max` (top of the scale; 0 = the largest value),
 * `growMs` (each bar grows in over this time from the node's clip start; 0 =
 * no animation), `staggerMs` (delay between consecutive bars), `axis`
 * (`baseline` line at zero, or `none`), `axisColor`, `labelColor`,
 * `labelSize` (px), `font` (family of the labels).
 *
 * Particles (`particles`): `count` (0..2000), `emitter` (`area`: anywhere in
 * the box; `point`: the centre; `line`: the bottom edge; `ring`: a circle
 * around the centre), `direction` (degrees, 0 = right, -90 = up), `spread`
 * (cone, degrees), `speed` (px/s, each particle 0.5..1.5 times it),
 * `gravity` (px/s², positive pulls down), `lifetimeMs` (each particle
 * 0.75..1.25 times it, then it is born again), `size` (radius px),
 * `sizeJitter` (0..1 smaller sizes), `colors`, `fade` (share of a life spent
 * fading in and again fading out, 0..0.5), `shape` (`circle` or `square`).
 *
 * Spectrum (`spectrum`): `bars` (1..256), `shape` (`bars` from the bottom,
 * `mirror` around the middle, `wave` a line through the bar tops),
 * `colors` (interpolated from the first bar to the last), `gap`, `radius`,
 * `speed` (animation rate, 0 = still), `minLevel` (lowest level, 0..1),
 * `lineWidth` (px, wave). The levels are a seeded synthetic animation (a
 * beat plus slow per-bar oscillations); they do not analyse an audio track.
 */
export const PROCEDURAL_PARAMS: Readonly<Record<ProceduralPreset, Readonly<Record<string, ProceduralParamSpec>>>> = Object.freeze({
	'bar-chart': Object.freeze({
		values: list('numbers', '4, 7, 3, 9, 6', MAX_CHART_VALUES),
		labels: list('labels', '', MAX_CHART_VALUES),
		colors: list('colors', '#4f6bed, #22b8a7, #f2a93b, #e2557a', MAX_PROCEDURAL_COLORS),
		gap: num(0.25, 0, 0.9, 0.05),
		radius: num(4, 0, 1000, 1),
		max: num(0, 0, 1e12, 1),
		growMs: num(800, 0, 60_000, 100, true),
		staggerMs: num(80, 0, 10_000, 10, true),
		axis: choice('baseline', ['baseline', 'none']),
		axisColor: colour('#8a90a0'),
		labelColor: colour('#9aa0ae'),
		labelSize: num(14, 4, 200, 1),
		font: Object.freeze({ type: 'text', default: 'sans-serif', maxLength: 120 } satisfies ProceduralTextSpec)
	}),
	particles: Object.freeze({
		count: num(120, 0, MAX_PARTICLES, 10, true),
		emitter: choice('area', ['area', 'point', 'line', 'ring']),
		direction: num(-90, -360, 360, 5),
		spread: num(360, 0, 360, 5),
		speed: num(60, 0, 5000, 5),
		gravity: num(0, -5000, 5000, 10),
		lifetimeMs: num(3000, 100, 60_000, 100, true),
		size: num(4, 0.5, 500, 0.5),
		sizeJitter: num(0.5, 0, 1, 0.05),
		colors: list('colors', '#ffffff, #9fb4ff, #ffd08a', MAX_PROCEDURAL_COLORS),
		fade: num(0.2, 0, 0.5, 0.05),
		shape: choice('circle', ['circle', 'square'])
	}),
	spectrum: Object.freeze({
		bars: num(32, 1, MAX_SPECTRUM_BARS, 1, true),
		shape: choice('bars', ['bars', 'mirror', 'wave']),
		colors: list('colors', '#4f6bed, #22b8a7', MAX_PROCEDURAL_COLORS),
		gap: num(0.2, 0, 0.9, 0.05),
		radius: num(2, 0, 1000, 1),
		speed: num(1, 0, 10, 0.1),
		minLevel: num(0.05, 0, 1, 0.01),
		lineWidth: num(3, 0.5, 100, 0.5)
	})
});

const COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;
/** A list item that is exactly one `{{ name }}` (core templates' placeholder); items are trimmed. */
const PLACEHOLDER_ITEM = /^\{\{[ \t]*[A-Za-z_][A-Za-z0-9_.-]*[ \t]*\}\}$/u;

/** Whether `preset` is a procedural preset of the schema. */
export function isProceduralPreset(preset: unknown): preset is ProceduralPreset {
	return typeof preset === 'string' && (PROCEDURAL_PRESETS as readonly string[]).includes(preset);
}

/** The items of a comma list (trimmed). `''` (or only spaces) is no items. */
export function splitProceduralList(value: string): string[] {
	if (value.trim() === '') return [];
	return value.split(',').map((item) => item.trim());
}

/** Why `value` is not acceptable for `spec`, or `undefined` when it is. */
export function proceduralParamIssue(spec: ProceduralParamSpec, value: unknown): string | undefined {
	switch (spec.type) {
		case 'number': {
			if (typeof value !== 'number' || !Number.isFinite(value)) return 'expected a finite number';
			if (value < spec.min || value > spec.max) return `must be between ${spec.min} and ${spec.max}`;
			if (spec.integer && !Number.isInteger(value)) return 'must be a whole number';
			return undefined;
		}
		case 'color':
			return typeof value === 'string' && COLOR.test(value) ? undefined : 'expected #rrggbb or #rrggbbaa';
		case 'choice':
			return typeof value === 'string' && spec.options.includes(value) ? undefined : `expected one of ${spec.options.join(', ')}`;
		case 'text':
			if (typeof value !== 'string') return 'expected a string';
			return value.length > spec.maxLength ? `must be at most ${spec.maxLength} characters` : undefined;
		default: {
			if (typeof value !== 'string') return 'expected a comma-separated list';
			if (value.length > MAX_PROCEDURAL_STRING) return `must be at most ${MAX_PROCEDURAL_STRING} characters`;
			const items = splitProceduralList(value);
			if (items.length > spec.maxItems) return `has ${items.length} items; at most ${spec.maxItems}`;
			if (spec.type === 'colors') {
				if (items.length === 0) return 'needs at least one colour';
				const bad = items.find((item) => !COLOR.test(item) && !PLACEHOLDER_ITEM.test(item));
				return bad === undefined ? undefined : `"${bad}" is not #rrggbb or #rrggbbaa`;
			}
			if (spec.type === 'numbers') {
				const bad = items.find((item) => !PLACEHOLDER_ITEM.test(item) && !(item !== '' && Number.isFinite(Number(item))));
				return bad === undefined ? undefined : `"${bad}" is not a number`;
			}
			return undefined;
		}
	}
}

/** One issue of {@link proceduralParamIssues}. */
export interface ProceduralParamIssue {
	/** The parameter name (`''` for the whole record). */
	key: string;
	message: string;
}

/**
 * Issues of a procedural node's `params` for `preset`: an unknown parameter
 * name, or a value of the wrong type, out of range, or not parsing (see
 * {@link PROCEDURAL_PARAMS}). Empty when valid. The editing commands
 * (`setNodeProps`, `setNodesProps`, variable renames) run it on the params
 * they write; `parseDocument` and `nodeIssues` stay lenient (any number or
 * string up to 500 characters, as before CF-307), so older documents keep
 * loading and draw with defaults or clamped values ({@link proceduralParam}).
 */
export function proceduralParamIssues(preset: string, params: unknown): ProceduralParamIssue[] {
	if (!isProceduralPreset(preset)) return [{ key: '', message: `unknown procedural preset ${JSON.stringify(preset)}` }];
	if (typeof params !== 'object' || params === null || Array.isArray(params)) return [{ key: '', message: 'expected an object' }];
	const specs = PROCEDURAL_PARAMS[preset];
	const issues: ProceduralParamIssue[] = [];
	for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
		const spec = Object.hasOwn(specs, key) ? specs[key] : undefined;
		if (!spec) {
			issues.push({ key, message: `unknown ${preset} parameter` });
			continue;
		}
		const issue = proceduralParamIssue(spec, value);
		if (issue !== undefined) issues.push({ key, message: issue });
	}
	return issues;
}

/** The documented defaults of `preset` as a params record (a fresh object). */
export function defaultProceduralParams(preset: ProceduralPreset): Record<string, number | string> {
	const out: Record<string, number | string> = {};
	for (const [key, spec] of Object.entries(PROCEDURAL_PARAMS[preset])) out[key] = spec.default;
	return out;
}

/**
 * The value parameter `key` draws with: the stored value when it is usable
 * for the spec, else the default. A number outside its range is clamped (a
 * huge `count` draws {@link MAX_PARTICLES}) and a fractional value of an
 * integer parameter rounded; lists are returned as stored (their items are
 * read leniently by the drawing code). `undefined` for an unknown key.
 */
export function proceduralParam(node: Pick<ProceduralNode, 'preset' | 'params'>, key: string): number | string | undefined {
	if (!isProceduralPreset(node.preset)) return undefined;
	const specs = PROCEDURAL_PARAMS[node.preset];
	const spec = Object.hasOwn(specs, key) ? specs[key] : undefined;
	if (!spec) return undefined;
	const value = Object.hasOwn(node.params, key) ? node.params[key] : undefined;
	if (spec.type === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) return spec.default;
		const clamped = Math.min(spec.max, Math.max(spec.min, value));
		return spec.integer ? Math.round(clamped) : clamped;
	}
	if (typeof value !== 'string') return spec.default;
	if (spec.type === 'color') return COLOR.test(value) ? value : spec.default;
	if (spec.type === 'choice') return spec.options.includes(value) ? value : spec.default;
	if (spec.type === 'text') return value.slice(0, spec.maxLength);
	if (spec.type === 'colors') return splitProceduralList(value).some((item) => COLOR.test(item)) ? value : spec.default;
	return value;
}

/** A 32-bit hash of integers (each mixed in whole, high bits too), for seeding per-element PRNGs. Pure. */
export function hashSeed(...parts: readonly number[]): number {
	let h = 0x811c9dc5 ^ parts.length;
	for (const part of parts) {
		const value = Number.isFinite(part) ? Math.trunc(part) : 0;
		const low = value >>> 0;
		const high = Math.floor(value / 4294967296) >>> 0;
		for (const word of [low, high]) {
			h = Math.imul(h ^ word, 0x01000193);
			h ^= h >>> 15;
			h = Math.imul(h, 0x2c1b3c6d);
			h ^= h >>> 12;
		}
	}
	h = Math.imul(h ^ (h >>> 16), 0x297a2d39);
	return (h ^ (h >>> 15)) >>> 0;
}

/** Largest seed {@link nextSeed} returns (exclusive). */
export const SEED_RANGE = 1_000_000;

/** A new seed derived from `seed` (the inspector's Reseed), in `0..SEED_RANGE - 1` and never equal to `seed`. Deterministic. */
export function nextSeed(seed: number): number {
	let next = hashSeed(seed, 0x9e3779b9) % SEED_RANGE;
	if (next === seed) next = (next + 1) % SEED_RANGE;
	return next;
}

/** A seed derived from a text (a node id): stable, in `0..SEED_RANGE - 1`. */
export function seedFromString(text: string): number {
	const codes: number[] = [];
	for (let i = 0; i < text.length; i++) codes.push(text.charCodeAt(i));
	return hashSeed(...codes) % SEED_RANGE;
}
