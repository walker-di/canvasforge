/**
 * Structured prompt builders for Google Nano Banana 3 (`gemini-nano-banana-3`):
 * - Exact `#RRGGBB` hex palette and named font directives (prompt-only in NB3).
 * - 3-layer Parallax decomposition (`background / midground / foreground`).
 * - Design decomposition (`background / objects / text`).
 * - Visual-markup cutout disambiguation (Image 1 clean + Image 2 annotated).
 * - Dense visual perception maps (instance segmentation, steerable metric depth, 3D surface normals).
 */

import type { Nb3LayerPreset, Nb3PaletteSpec, Nb3PerceptionKind, StylePreset } from './types.js';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Default z-order layer names for built-in decomposition presets. */
export const NB3_LAYER_PRESET_NAMES: Readonly<Record<Exclude<Nb3LayerPreset, 'custom'>, readonly string[]>> =
	Object.freeze({
		'parallax-3': Object.freeze(['Background', 'Midground', 'Foreground']),
		'design-split': Object.freeze(['Background', 'Objects', 'Text'])
	});

/** Default parallax depth multipliers for the 3-layer parallax preset (bottom to top). */
export const NB3_PARALLAX_3_DEPTHS: readonly [number, number, number] = Object.freeze([0.3, 0.7, 1.1]);

/**
 * Format a {@link Nb3PaletteSpec} into explicit prompt instructions for hex `#RRGGBB`
 * colour control and named typography. Returns an empty string when no directives are provided.
 */
export function buildPalettePromptDirective(palette: Nb3PaletteSpec | undefined): string {
	if (!palette) return '';
	const parts: string[] = [];

	if (palette.hexColors && palette.hexColors.length > 0) {
		const normalized = palette.hexColors
			.map((c) => c.trim())
			.filter((c) => c.length > 0)
			.map((c) => (c.startsWith('#') ? c : `#${c}`))
			.map((c) => (HEX_COLOR_RE.test(c) ? c.toUpperCase() : c));
		if (normalized.length > 0) {
			parts.push(`Use this exact colour palette: ${normalized.join(', ')}.`);
		}
	}

	if (palette.fonts && palette.fonts.length > 0) {
		const fonts = palette.fonts.map((f) => f.trim()).filter((f) => f.length > 0);
		if (fonts.length > 0) {
			parts.push(`Render any typography using these font styles: ${fonts.join(', ')}.`);
		}
	}

	if (palette.notes && palette.notes.trim().length > 0) {
		parts.push(palette.notes.trim());
	}

	return parts.join(' ');
}

/**
 * Merge a user prompt with an optional {@link StylePreset} and {@link Nb3PaletteSpec}.
 */
export function composeStyledPrompt(
	basePrompt: string,
	options?: {
		readonly stylePreset?: StylePreset | undefined;
		readonly palette?: Nb3PaletteSpec | undefined;
	}
): string {
	const chunks: string[] = [];
	const preset = options?.stylePreset;

	if (preset?.promptPrefix?.trim()) {
		chunks.push(preset.promptPrefix.trim());
	}
	if (basePrompt.trim()) {
		chunks.push(basePrompt.trim());
	}
	if (preset?.promptSuffix?.trim()) {
		chunks.push(preset.promptSuffix.trim());
	}

	const mergedPalette: Nb3PaletteSpec | undefined =
		preset?.palette || options?.palette
			? {
					hexColors: options?.palette?.hexColors ?? preset?.palette?.hexColors,
					fonts: options?.palette?.fonts ?? preset?.palette?.fonts,
					notes: [preset?.palette?.notes, options?.palette?.notes].filter(Boolean).join(' ').trim() || undefined
				}
			: undefined;

	const paletteDirective = buildPalettePromptDirective(mergedPalette);
	if (paletteDirective) {
		chunks.push(paletteDirective);
	}

	return chunks.join('\n\n');
}

/**
 * Build a prompt for Nano Banana 3 prompt-driven raster layer decomposition.
 *
 * Instructs the model to return full-canvas PNGs in z-order (Layer 0 = inpainted opaque
 * background plate, Layers 1..N = transparent RGBA overlays at original coordinates)
 * and explicitly warns not to re-center, enlarge, or crop any layer.
 */
export function buildLayerDecompositionPrompt(options?: {
	readonly preset?: Nb3LayerPreset | undefined;
	readonly layerNames?: readonly string[] | undefined;
	readonly extraInstructions?: string | undefined;
}): { readonly prompt: string; readonly layerNames: readonly string[] } {
	const preset: Nb3LayerPreset = options?.preset ?? 'parallax-3';
	const resolvedNames =
		options?.layerNames && options.layerNames.length >= 2
			? options.layerNames.map((name) => name.trim()).filter(Boolean)
			: preset === 'custom'
				? [...NB3_LAYER_PRESET_NAMES['parallax-3']]
				: [...NB3_LAYER_PRESET_NAMES[preset]];

	const count = Math.min(6, Math.max(3, resolvedNames.length));
	const finalNames = resolvedNames.slice(0, count);

	const numberedList = finalNames
		.map((name, idx) => {
			if (idx === 0) {
				return `Layer ${idx} (${name}): Complete, cleanly inpainted opaque background plate with all upper-layer elements removed.`;
			}
			return `Layer ${idx} (${name}): Only the ${name.toLowerCase()} elements isolated on a clean transparent RGBA background.`;
		})
		.join('\n');

	const presetGuidance =
		preset === 'parallax-3'
			? 'Separate depth planes cleanly for 2.5D parallax camera motion (distant background, midground scenery/subjects, foreground framing elements).'
			: preset === 'design-split'
				? 'Separate the layout cleanly into background art, visual objects/illustrations, and crisp text/typography overlays.'
				: 'Separate the image cleanly into the requested visual layers in bottom-to-top z-order.';

	const lines = [
		`Decompose this image into ${finalNames.length} separate full-canvas PNG layers in exact bottom-to-top z-order:`,
		numberedList,
		presetGuidance,
		'Keep every element at its exact original canvas coordinates, scale, and perspective -- do not re-center, enlarge, or crop any layer.',
		'Do not draw checkerboard patterns, solid white backgrounds, or solid black backgrounds behind transparent layers.'
	];

	if (options?.extraInstructions?.trim()) {
		lines.push(options.extraInstructions.trim());
	}

	return { prompt: lines.join('\n'), layerNames: finalNames };
}

/**
 * Build a prompt for single-image or visual-markup two-image object cutout extraction.
 *
 * When `hasAnnotatedMarkup` is `true`, uses Google's visual-markup disambiguation pattern:
 * Image 1 is the clean original and Image 2 is the annotated copy (red box/circle/arrow).
 */
export function buildCutoutPrompt(options?: {
	readonly subject?: string | undefined;
	readonly hasAnnotatedMarkup?: boolean | undefined;
}): string {
	const subject = options?.subject?.trim();
	if (options?.hasAnnotatedMarkup) {
		const target = subject ? `the marked ${subject}` : 'the marked subject';
		return [
			`Image 1 is the clean original photograph/artwork. Image 2 is an annotated reference showing ${target} with coloured markup.`,
			`Extract ${target} cleanly from Image 1 onto a pure transparent alpha background.`,
			'Do not include any of the annotation lines, boxes, circles, or arrows from Image 2.',
			'Preserve exact original scale and position -- do not draw a checkerboard, white, or black background.'
		].join(' ');
	}

	const target = subject ? subject : 'the primary foreground subject';
	return [
		`Extract ${target} cleanly onto a pure transparent alpha background with crisp edges and fine detail (hair, glass, soft shadows where appropriate).`,
		'Keep exact original canvas framing and do not draw a checkerboard, white, or black background.'
	].join(' ');
}

/**
 * Build a prompt for Nano Banana 3 promptable dense visual perception maps
 * (instance segmentation, steerable monocular metric depth, or camera-space 3D surface normals).
 */
export function buildPerceptionMapPrompt(
	kind: Nb3PerceptionKind,
	options?: {
		readonly depthMode?: 'first-surface' | 'through-glass' | undefined;
		readonly extraInstructions?: string | undefined;
	}
): string {
	let base: string;
	switch (kind) {
		case 'segmentation':
			base =
				'Generate a pixel-aligned dense instance segmentation map of this image. Assign each distinct object instance a flat, solid, clearly distinguishable RGB colour with crisp pixel boundaries and no shading, text labels, or borders.';
			break;
		case 'depth': {
			const steering =
				options?.depthMode === 'through-glass'
					? 'Measure depth through transparent glass and reflective windows to the objects behind them.'
					: 'Measure depth to the first visible surface including glass panes.';
			base = `Generate a pixel-aligned monocular metric depth map of this image encoded as a smooth rainbow gradient from near (0m) to far (infinity). ${steering} Keep exact pixel alignment with the input image and add no legends or text.`;
			break;
		}
		case 'normals':
			base =
				'Generate a pixel-aligned camera-space 3D surface normal map of this image (+X right in red, +Y up in green, +Z toward camera in blue). Keep exact pixel alignment with the input image and add no legends or text.';
			break;
	}

	if (options?.extraInstructions?.trim()) {
		return `${base} ${options.extraInstructions.trim()}`;
	}
	return base;
}

/**
 * Build a prompt for soft doodle-mask editing (when `mode: 'soft'` is used in `inpaintMask`).
 */
export function buildSoftMaskPrompt(userPrompt: string): string {
	return [
		'Image 1 is the clean original image. Image 2 shows the target edit region marked with an overlay.',
		`Apply this edit to the marked area of Image 1 with natural lighting, perspective and shadow blending: ${userPrompt.trim()}`,
		'Remove all markup strokes from the final image and keep unmarked areas faithful to Image 1.'
	].join(' ');
}
