// Mode 2 (CF-402): core easings as GSAP eases. Pure; no DOM.
import type { Easing } from '@canvasforge/core';

/**
 * GSAP ease of each core easing preset. Core's presets are quadratic
 * (`ease_in` = t², `ease_out` = 1 - (1 - t)², `ease_in_out` = 2t² / the
 * mirrored half), which are exactly GSAP's `power1` family.
 */
export const GSAP_PRESET_EASES: Readonly<Record<'linear' | 'ease_in' | 'ease_out' | 'ease_in_out', string>> = Object.freeze({
	linear: 'none',
	ease_in: 'power1.in',
	ease_out: 'power1.out',
	ease_in_out: 'power1.inOut'
});

/** The CDN folder of the GSAP files HyperFrames 0.9.107 compositions load (`GSAP_CDN_VERSION` of `@hyperframes/core`). */
export const GSAP_VERSION = '3.15.0';
/** GSAP core, as HyperFrames' lint and templates reference it. */
export const GSAP_CDN_URL = `https://cdn.jsdelivr.net/npm/gsap@${GSAP_VERSION}/dist/gsap.min.js`;
/** GSAP's CustomEase plugin (part of the free `gsap` package since 3.13), for cubic-bezier keyframe easings. */
export const GSAP_CUSTOM_EASE_URL = `https://cdn.jsdelivr.net/npm/gsap@${GSAP_VERSION}/dist/CustomEase.min.js`;

/** A number for an ease path: at most 6 decimals, no exponent. */
function pathNumber(value: number): string {
	const text = Number(value.toFixed(6)).toString();
	return text.includes('e') ? value.toFixed(6).replace(/\.?0+$/u, '') : text;
}

/**
 * Collects the eases of one composition. Presets map to GSAP names;
 * every distinct `cubicBezier` becomes one `CustomEase` (`cf-ease-<n>`,
 * numbered in first-use order) whose SVG path is the same curve, so the
 * timeline eases exactly like core `cubicBezier` (GSAP samples the curve
 * into a lookup table; the difference is far below a pixel). Custom
 * curves built from samples (the `bounce` in-effect) are registered the
 * same way.
 */
export class EaseRegistry {
	private readonly custom = new Map<string, string>();

	/** The GSAP ease name of `easing` (`undefined` is linear, as in core `ease`). */
	name(easing: Easing | undefined): string {
		if (easing === undefined) return 'none';
		if (typeof easing === 'string') return GSAP_PRESET_EASES[easing];
		const [x1, y1, x2, y2] = easing.cubicBezier;
		return this.register(`M0,0 C${pathNumber(x1)},${pathNumber(y1)} ${pathNumber(x2)},${pathNumber(y2)} 1,1`);
	}

	/**
	 * A custom ease through the points `(t, value(t))` for `samples + 1`
	 * evenly spaced `t` in `0..1`, joined by straight lines. `value(0)`
	 * should be 0 and `value(1)` 1.
	 */
	sampled(value: (t: number) => number, samples: number): string {
		let path = `M0,${pathNumber(value(0))}`;
		for (let i = 1; i <= samples; i++) {
			const t = i / samples;
			path += ` L${pathNumber(t)},${pathNumber(value(t))}`;
		}
		return this.register(path);
	}

	private register(path: string): string {
		let name = this.custom.get(path);
		if (name === undefined) {
			name = `cf-ease-${this.custom.size + 1}`;
			this.custom.set(path, name);
		}
		return name;
	}

	/** Whether any `CustomEase` is needed (the composition then loads the plugin). */
	get usesCustomEase(): boolean {
		return this.custom.size > 0;
	}

	/** `CustomEase.create` lines, in registration order. */
	definitions(): string[] {
		return [...this.custom.entries()].map(([path, name]) => `CustomEase.create(${JSON.stringify(name)}, ${JSON.stringify(path)});`);
	}
}
