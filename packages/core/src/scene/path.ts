/**
 * SVG path data parsing and bounds, without a DOM.
 *
 * `parsePathData` follows the SVG 1.1 / SVG 2 path grammar and normalises the
 * result to absolute `M`, `L`, `C`, `Q` and `Z` commands, which every
 * renderer and exporter can draw directly.
 */

/** One absolute, normalised path command. Coordinates are canvas px in node space. */
export type PathCommand =
	| { type: 'M'; x: number; y: number }
	| { type: 'L'; x: number; y: number }
	| { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
	| { type: 'Q'; x1: number; y1: number; x: number; y: number }
	| { type: 'Z' };

/** Axis-aligned rectangle: `x`, `y` is the top-left corner, sizes are non-negative. */
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Thrown by `parsePathData` for malformed path data. `index` is the offending character offset. */
export class PathDataError extends Error {
	readonly index: number;
	constructor(message: string, index: number) {
		super(`${message} at index ${index}`);
		this.name = 'PathDataError';
		this.index = index;
	}
}

const ARG_COUNT: Readonly<Record<string, number>> = {
	m: 2,
	l: 2,
	h: 1,
	v: 1,
	c: 6,
	s: 4,
	q: 4,
	t: 2,
	a: 7,
	z: 0
};

function isWhitespace(code: number): boolean {
	return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

function isDigit(code: number): boolean {
	return code >= 0x30 && code <= 0x39;
}

/** Cursor over path data. */
class Scanner {
	index = 0;
	constructor(readonly text: string) {}

	skipWhitespace(): void {
		while (this.index < this.text.length && isWhitespace(this.text.charCodeAt(this.index))) this.index++;
	}

	/** Skip whitespace, then at most one comma and the whitespace after it. */
	skipSeparator(): void {
		this.skipWhitespace();
		if (this.text[this.index] === ',') {
			this.index++;
			this.skipWhitespace();
		}
	}

	atEnd(): boolean {
		return this.index >= this.text.length;
	}

	/** Whether the next character can start a number. */
	atNumber(): boolean {
		const code = this.text.charCodeAt(this.index);
		return isDigit(code) || code === 0x2b || code === 0x2d || code === 0x2e;
	}

	readNumber(): number {
		const text = this.text;
		const start = this.index;
		let i = start;
		if (text[i] === '+' || text[i] === '-') i++;
		let digits = 0;
		while (i < text.length && isDigit(text.charCodeAt(i))) {
			i++;
			digits++;
		}
		if (text[i] === '.') {
			i++;
			while (i < text.length && isDigit(text.charCodeAt(i))) {
				i++;
				digits++;
			}
		}
		if (digits === 0) throw new PathDataError('expected a number', start);
		if (text[i] === 'e' || text[i] === 'E') {
			let j = i + 1;
			if (text[j] === '+' || text[j] === '-') j++;
			const exponentStart = j;
			while (j < text.length && isDigit(text.charCodeAt(j))) j++;
			// An "e" not followed by digits is not part of the number (SVG grammar), but no command letter is "e", so it is an error.
			if (j === exponentStart) throw new PathDataError('malformed exponent', i);
			i = j;
		}
		this.index = i;
		const value = Number(text.slice(start, i));
		if (!Number.isFinite(value)) throw new PathDataError('number out of range', start);
		return value;
	}

	/** Arc flags are a single `0` or `1` and may be written without separators. */
	readFlag(): boolean {
		const char = this.text[this.index];
		if (char === '0' || char === '1') {
			this.index++;
			return char === '1';
		}
		throw new PathDataError('expected an arc flag (0 or 1)', this.index);
	}
}

/** Tracks the current point and emits normalised commands. */
class PathBuilder {
	readonly out: PathCommand[] = [];
	x = 0;
	y = 0;
	startX = 0;
	startY = 0;
	/** Second control point of the previous C, for S reflection. */
	lastCubic: { x: number; y: number } | null = null;
	/** Control point of the previous Q, for T reflection. */
	lastQuad: { x: number; y: number } | null = null;
	/** Character offset reported when an emitted coordinate is not finite. */
	errorIndex = 0;

	/** Throw `PathDataError` when an absolute coordinate overflowed (e.g. accumulated relative offsets). */
	private finite(...values: number[]): void {
		for (const value of values) {
			if (!Number.isFinite(value)) throw new PathDataError('coordinate out of range', this.errorIndex);
		}
	}

	moveTo(x: number, y: number): void {
		this.finite(x, y);
		this.out.push({ type: 'M', x, y });
		this.x = this.startX = x;
		this.y = this.startY = y;
		this.lastCubic = this.lastQuad = null;
	}

	lineTo(x: number, y: number): void {
		this.finite(x, y);
		this.out.push({ type: 'L', x, y });
		this.x = x;
		this.y = y;
		this.lastCubic = this.lastQuad = null;
	}

	cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
		this.finite(x1, y1, x2, y2, x, y);
		this.out.push({ type: 'C', x1, y1, x2, y2, x, y });
		this.x = x;
		this.y = y;
		this.lastCubic = { x: x2, y: y2 };
		this.lastQuad = null;
	}

	quadTo(x1: number, y1: number, x: number, y: number): void {
		this.finite(x1, y1, x, y);
		this.out.push({ type: 'Q', x1, y1, x, y });
		this.x = x;
		this.y = y;
		this.lastQuad = { x: x1, y: y1 };
		this.lastCubic = null;
	}

	close(): void {
		this.out.push({ type: 'Z' });
		this.x = this.startX;
		this.y = this.startY;
		this.lastCubic = this.lastQuad = null;
	}

	/**
	 * SVG elliptical arc (implementation notes F.6.5 / F.6.6) as cubic beziers,
	 * one per quarter turn or less. Coincident endpoints draw nothing; a zero
	 * radius draws a straight line; radii too small to reach the endpoint are
	 * scaled up uniformly (F.6.6).
	 *
	 * When the squared radii or coordinates under- or overflow, the centre is
	 * recomputed from the ratios `x1'/rx`, `y1'/ry` (with `hypot`), so finite
	 * radii as small as 1e-300 or as large as 1e300 still convert. If the geometry still cannot be
	 * represented, the arc degrades to a straight line to the endpoint, so the
	 * endpoint and the current point are always honoured.
	 */
	arcTo(rxIn: number, ryIn: number, rotationDeg: number, largeArc: boolean, sweep: boolean, x2: number, y2: number): void {
		const x1 = this.x;
		const y1 = this.y;
		this.finite(x2, y2);
		if (x1 === x2 && y1 === y2) return;
		let rx = Math.abs(rxIn);
		let ry = Math.abs(ryIn);
		if (rx === 0 || ry === 0) {
			this.lineTo(x2, y2);
			return;
		}
		const phi = ((rotationDeg % 360) * Math.PI) / 180;
		const cosPhi = Math.cos(phi);
		const sinPhi = Math.sin(phi);
		const halfDx = (x1 - x2) / 2;
		const halfDy = (y1 - y2) / 2;
		const x1p = cosPhi * halfDx + sinPhi * halfDy;
		const y1p = -sinPhi * halfDx + cosPhi * halfDy;

		// Direct F.6.5 / F.6.6 formulas; exact for ordinary radii.
		let cxp = Number.NaN;
		let cyp = Number.NaN;
		{
			let srx = rx;
			let sry = ry;
			const lambda = (x1p * x1p) / (srx * srx) + (y1p * y1p) / (sry * sry);
			if (lambda > 1) {
				const scale = Math.sqrt(lambda);
				srx *= scale;
				sry *= scale;
			}
			const rx2 = srx * srx;
			const ry2 = sry * sry;
			const denominator = rx2 * y1p * y1p + ry2 * x1p * x1p;
			const numerator = rx2 * ry2 - denominator;
			const sign = largeArc !== sweep ? 1 : -1;
			const coef = sign * Math.sqrt(Math.max(0, numerator / denominator));
			const candidateX = (coef * srx * y1p) / sry;
			const candidateY = (-coef * sry * x1p) / srx;
			if ([srx, sry, candidateX, candidateY].every(Number.isFinite) && rx2 > 0 && ry2 > 0 && denominator > 0) {
				rx = srx;
				ry = sry;
				cxp = candidateX;
				cyp = candidateY;
			}
		}
		if (Number.isNaN(cxp)) {
			// Squares under- or overflowed: same formulas on the ratios qx = x1'/rx,
			// qy = y1'/ry, with lambda = qx² + qy² taken through hypot.
			const qx = x1p / rx;
			const qy = y1p / ry;
			const root = Math.hypot(qx, qy);
			if (root >= 1) {
				// Radii too small (or exactly fitting): scale up, centre at the chord midpoint.
				rx *= root;
				ry *= root;
				cxp = 0;
				cyp = 0;
			} else {
				// F.6.5.2 divided through by rx² ry²: coef = ±sqrt((1 - λ) / λ).
				const sign = largeArc !== sweep ? 1 : -1;
				const factor = sign * Math.sqrt(Math.max(0, 1 - root * root));
				cxp = factor * rx * (qy / root);
				cyp = -factor * ry * (qx / root);
			}
		}
		const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
		const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

		const theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
		const theta2 = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx);
		let delta = theta2 - theta1;
		if (sweep && delta < 0) delta += 2 * Math.PI;
		else if (!sweep && delta > 0) delta -= 2 * Math.PI;

		if (![rx, ry, cx, cy, theta1, delta].every(Number.isFinite)) {
			this.lineTo(x2, y2);
			return;
		}
		const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
		const step = delta / segments;
		const alpha = (4 / 3) * Math.tan(step / 4);
		const pointAt = (t: number) => ({
			x: cx + rx * cosPhi * Math.cos(t) - ry * sinPhi * Math.sin(t),
			y: cy + rx * sinPhi * Math.cos(t) + ry * cosPhi * Math.sin(t)
		});
		const tangentAt = (t: number) => ({
			x: -rx * cosPhi * Math.sin(t) - ry * sinPhi * Math.cos(t),
			y: -rx * sinPhi * Math.sin(t) + ry * cosPhi * Math.cos(t)
		});
		const curves: [number, number, number, number, number, number][] = [];
		let t = theta1;
		let from = { x: x1, y: y1 };
		for (let index = 0; index < segments; index++) {
			const next = index === segments - 1 ? theta1 + delta : t + step;
			const to = index === segments - 1 ? { x: x2, y: y2 } : pointAt(next);
			const d1 = tangentAt(t);
			const d2 = tangentAt(next);
			curves.push([from.x + alpha * d1.x, from.y + alpha * d1.y, to.x - alpha * d2.x, to.y - alpha * d2.y, to.x, to.y]);
			t = next;
			from = to;
		}
		if (!curves.every((curve) => curve.every(Number.isFinite))) {
			this.lineTo(x2, y2);
			return;
		}
		for (const curve of curves) this.cubicTo(...curve);
	}
}

/**
 * Parse SVG path data into absolute, normalised commands.
 *
 * Supports `M m L l H h V v C c S s Q q T t A a Z z`, implicit repeated
 * commands (extra coordinate pairs after `M`/`m` are `L`/`l`), compact
 * numbers (`1e-3`, `.5.5` = `0.5 0.5`, `-1-2` = `-1 -2`), commas and any
 * whitespace, and arc flags written without separators (`a1 1 0 00 1 1`).
 *
 * Normalisation: `H`/`V` become `L`; `S` becomes `C` and `T` becomes `Q` with
 * the control point reflected from the previous `C`/`S` (resp. `Q`/`T`)
 * segment, or equal to the current point otherwise; `A` becomes one cubic per
 * quarter turn (or less), a `L` when a radius is zero, and nothing when its
 * endpoints coincide. After `Z` the current point returns to the subpath start.
 *
 * Empty or whitespace-only input yields `[]`. Throws `PathDataError` when the
 * data does not start with a moveto, uses an unknown command letter, has a
 * missing or malformed number or flag, has numbers after `Z`, or produces an
 * absolute coordinate that is not finite (a literal or accumulated relative
 * offsets beyond ±Number.MAX_VALUE). Arcs whose finite radii are extremely
 * small or large are still converted (or fall back to a line), never dropped.
 */
export function parsePathData(d: string): PathCommand[] {
	const scanner = new Scanner(d);
	const builder = new PathBuilder();
	scanner.skipWhitespace();
	if (scanner.atEnd()) return builder.out;

	let first = true;
	while (true) {
		scanner.skipWhitespace();
		if (scanner.atEnd()) break;
		const letterIndex = scanner.index;
		const letter = d[letterIndex]!;
		const lower = letter.toLowerCase();
		const argCount = ARG_COUNT[lower];
		if (argCount === undefined) throw new PathDataError(`unexpected character "${letter}"`, letterIndex);
		if (first && lower !== 'm') throw new PathDataError('path data must start with a moveto', letterIndex);
		first = false;
		scanner.index++;
		const relative = letter !== letter.toUpperCase();

		if (lower === 'z') {
			builder.close();
			continue;
		}

		const command = lower;
		let repeat = 0;
		do {
			scanner.skipWhitespace();
			if (!scanner.atNumber()) {
				throw new PathDataError(`expected ${argCount} argument(s) for "${letter}"`, scanner.index);
			}
			builder.errorIndex = scanner.index;
			const ox = relative ? builder.x : 0;
			const oy = relative ? builder.y : 0;
			const numbers: number[] = [];
			if (command === 'a') {
				numbers.push(scanner.readNumber());
				scanner.skipSeparator();
				numbers.push(scanner.readNumber());
				scanner.skipSeparator();
				numbers.push(scanner.readNumber());
				scanner.skipSeparator();
				const largeArc = scanner.readFlag();
				scanner.skipSeparator();
				const sweep = scanner.readFlag();
				scanner.skipSeparator();
				const x = scanner.readNumber() + ox;
				scanner.skipSeparator();
				const y = scanner.readNumber() + oy;
				builder.arcTo(numbers[0]!, numbers[1]!, numbers[2]!, largeArc, sweep, x, y);
			} else {
				for (let index = 0; index < argCount; index++) {
					if (index > 0) scanner.skipSeparator();
					if (!scanner.atNumber()) {
						throw new PathDataError(`expected ${argCount} argument(s) for "${letter}"`, scanner.index);
					}
					numbers.push(scanner.readNumber());
				}
				const n = numbers as [number, number, number, number, number, number];
				switch (command) {
					case 'm':
						if (repeat === 0) builder.moveTo(n[0] + ox, n[1] + oy);
						else builder.lineTo(n[0] + ox, n[1] + oy);
						break;
					case 'l':
						builder.lineTo(n[0] + ox, n[1] + oy);
						break;
					case 'h':
						builder.lineTo(n[0] + ox, builder.y);
						break;
					case 'v':
						builder.lineTo(builder.x, n[0] + oy);
						break;
					case 'c':
						builder.cubicTo(n[0] + ox, n[1] + oy, n[2] + ox, n[3] + oy, n[4] + ox, n[5] + oy);
						break;
					case 's': {
						const reflected = builder.lastCubic
							? { x: 2 * builder.x - builder.lastCubic.x, y: 2 * builder.y - builder.lastCubic.y }
							: { x: builder.x, y: builder.y };
						builder.cubicTo(reflected.x, reflected.y, n[0] + ox, n[1] + oy, n[2] + ox, n[3] + oy);
						break;
					}
					case 'q':
						builder.quadTo(n[0] + ox, n[1] + oy, n[2] + ox, n[3] + oy);
						break;
					case 't': {
						const reflected = builder.lastQuad
							? { x: 2 * builder.x - builder.lastQuad.x, y: 2 * builder.y - builder.lastQuad.y }
							: { x: builder.x, y: builder.y };
						builder.quadTo(reflected.x, reflected.y, n[0] + ox, n[1] + oy);
						break;
					}
				}
			}
			repeat++;
			scanner.skipWhitespace();
			if (d[scanner.index] === ',') {
				scanner.index++;
				scanner.skipWhitespace();
				// A comma between argument sets must be followed by another set.
				if (!scanner.atNumber()) throw new PathDataError('unexpected comma', scanner.index);
			}
		} while (scanner.atNumber());
	}
	return builder.out;
}

/** Roots in the open interval (0, 1) of `a t² + b t + c = 0`. */
function unitRoots(a: number, b: number, c: number): number[] {
	const roots: number[] = [];
	const push = (t: number) => {
		if (t > 0 && t < 1) roots.push(t);
	};
	if (Math.abs(a) < 1e-12) {
		if (Math.abs(b) > 1e-12) push(-c / b);
		return roots;
	}
	const discriminant = b * b - 4 * a * c;
	if (discriminant < 0) return roots;
	const root = Math.sqrt(discriminant);
	push((-b + root) / (2 * a));
	push((-b - root) / (2 * a));
	return roots;
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
	const u = 1 - t;
	return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function quadAt(p0: number, p1: number, p2: number, t: number): number {
	const u = 1 - t;
	return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

/** Parameters in (0, 1) where one axis of a cubic has zero derivative. */
function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
	const a = p1 - p0;
	const b = p2 - p1;
	const c = p3 - p2;
	return unitRoots(a - 2 * b + c, 2 * (b - a), a);
}

/** Parameter in (0, 1) where one axis of a quadratic has zero derivative. */
function quadExtrema(p0: number, p1: number, p2: number): number[] {
	const denominator = p0 - 2 * p1 + p2;
	if (denominator === 0) return [];
	const t = (p0 - p1) / denominator;
	return t > 0 && t < 1 ? [t] : [];
}

/**
 * Tight axis-aligned bounds of a path, in the path's own coordinates.
 *
 * Includes the endpoints of every drawn segment and the extrema of each
 * cubic and quadratic (roots of the derivative), never bare control points.
 * Stroke width is not included. A path with move commands only has the
 * zero-size bounds of its moveto points; an empty path is
 * `{ x: 0, y: 0, width: 0, height: 0 }`. A string is parsed with
 * `parsePathData` and throws `PathDataError` when malformed.
 */
export function pathBounds(d: string | PathCommand[]): Rect {
	const commands = typeof d === 'string' ? parsePathData(d) : d;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let moveMinX = Infinity;
	let moveMinY = Infinity;
	let moveMaxX = -Infinity;
	let moveMaxY = -Infinity;
	const includeX = (value: number) => {
		if (value < minX) minX = value;
		if (value > maxX) maxX = value;
	};
	const includeY = (value: number) => {
		if (value < minY) minY = value;
		if (value > maxY) maxY = value;
	};
	const include = (px: number, py: number) => {
		includeX(px);
		includeY(py);
	};
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;
	for (const command of commands) {
		switch (command.type) {
			case 'M':
				x = startX = command.x;
				y = startY = command.y;
				if (x < moveMinX) moveMinX = x;
				if (x > moveMaxX) moveMaxX = x;
				if (y < moveMinY) moveMinY = y;
				if (y > moveMaxY) moveMaxY = y;
				break;
			case 'L':
				include(x, y);
				include(command.x, command.y);
				x = command.x;
				y = command.y;
				break;
			case 'C':
				include(x, y);
				include(command.x, command.y);
				for (const t of cubicExtrema(x, command.x1, command.x2, command.x)) {
					includeX(cubicAt(x, command.x1, command.x2, command.x, t));
				}
				for (const t of cubicExtrema(y, command.y1, command.y2, command.y)) {
					includeY(cubicAt(y, command.y1, command.y2, command.y, t));
				}
				x = command.x;
				y = command.y;
				break;
			case 'Q':
				include(x, y);
				include(command.x, command.y);
				for (const t of quadExtrema(x, command.x1, command.x)) includeX(quadAt(x, command.x1, command.x, t));
				for (const t of quadExtrema(y, command.y1, command.y)) includeY(quadAt(y, command.y1, command.y, t));
				x = command.x;
				y = command.y;
				break;
			case 'Z':
				include(x, y);
				include(startX, startY);
				x = startX;
				y = startY;
				break;
		}
	}
	if (minX === Infinity) {
		if (moveMinX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
		return { x: moveMinX, y: moveMinY, width: moveMaxX - moveMinX, height: moveMaxY - moveMinY };
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
