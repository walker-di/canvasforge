import { describe, expect, it } from 'vitest';
import {
	AiError,
	NB3_ASPECT_DIMENSIONS,
	NB3_ASPECT_RATIOS,
	NB3_IMAGE_MICRO_USD,
	NB3_RESOLUTIONS,
	appendAiSessionTurn,
	blendLayer0WithForegroundMask,
	branchAiSession,
	buildCutoutPrompt,
	buildLayerDecompositionPrompt,
	buildPalettePromptDirective,
	buildPerceptionMapPrompt,
	composeStyledPrompt,
	computeTightAlphaBounds,
	createAiSession,
	createStylePreset,
	estimateNanoBanana3MicroUsd,
	getActiveAiSessionTurn,
	getAiSessionLineage,
	getNanoBanana3Dimensions,
	isInputEligibleFor8KUpscale,
	resetAiSession,
	resolveStylePresetMention,
	validateBinaryMaskDimensions
} from '../src/index.js';

describe('pricing and dimensions', () => {
	it('defines exact NB3 micro-USD tiers and all 14 aspect ratios across 4 resolutions', () => {
		expect(NB3_IMAGE_MICRO_USD).toEqual({
			'1K': 33_600,
			'2K': 50_400,
			'4K': 113_400,
			'8K': 340_200
		});
		expect(NB3_ASPECT_RATIOS).toHaveLength(14);
		for (const ratio of NB3_ASPECT_RATIOS) {
			for (const res of NB3_RESOLUTIONS) {
				const dims = getNanoBanana3Dimensions(ratio, res);
				expect(dims.width).toBeGreaterThan(0);
				expect(dims.height).toBeGreaterThan(0);
				expect(NB3_ASPECT_DIMENSIONS[ratio][res]).toEqual(dims);
			}
		}
		expect(getNanoBanana3Dimensions('16:9', '8K')).toEqual({ width: 10880, height: 6120 });
		expect(getNanoBanana3Dimensions('9:16', '8K')).toEqual({ width: 6120, height: 10880 });
		expect(getNanoBanana3Dimensions('8:1', '8K')).toEqual({ width: 22528, height: 2816 });
	});

	it('evaluates 8K upscale eligibility using >2048 32x32 patches or long side >= 4096', () => {
		expect(isInputEligibleFor8KUpscale(1024, 1024)).toBe(false);
		expect(isInputEligibleFor8KUpscale(2048, 1024)).toBe(false); // exactly 2048 patches
		expect(isInputEligibleFor8KUpscale(2080, 1024)).toBe(true); // 2080 patches (> 2048)
		expect(isInputEligibleFor8KUpscale(2048, 2048)).toBe(true); // 4096 patches
		expect(isInputEligibleFor8KUpscale(4096, 512)).toBe(true); // long side >= 4096
		expect(isInputEligibleFor8KUpscale(0, 2048)).toBe(false);
		expect(isInputEligibleFor8KUpscale(Number.NaN, 2048)).toBe(false);
	});

	it('estimates micro-USD for generate, multi-layer, 2-hop upscale, svg_layering and batch', () => {
		const gen1k = estimateNanoBanana3MicroUsd({ operation: 'generate', resolution: '1K', thinkingLevel: 'medium' });
		expect(gen1k).toBe(33_600 + 6_000);

		const layers4 = estimateNanoBanana3MicroUsd({
			operation: 'decompose_layers',
			resolution: '2K',
			imageCount: 4,
			inputImageCount: 1,
			thinkingLevel: 'high'
		});
		expect(layers4).toBe(1_680 + 4 * 50_400 + 18_000);

		const twoHop8k = estimateNanoBanana3MicroUsd({
			operation: 'upscale',
			resolution: '8K',
			inputDimensions: { width: 1024, height: 1024 }
		});
		expect(twoHop8k).toBe(1_680 + 50_400 + 1_680 + 340_200);

		const direct8k = estimateNanoBanana3MicroUsd({
			operation: 'upscale',
			resolution: '8K',
			inputDimensions: { width: 2048, height: 2048 }
		});
		expect(direct8k).toBe(1_680 + 340_200);

		const batchHalf = estimateNanoBanana3MicroUsd({
			operation: 'generate',
			resolution: '2K',
			thinkingLevel: 'minimal',
			batch: true
		});
		expect(batchHalf).toBe(Math.round((50_400 + 1_500) * 0.5));
	});
});

describe('alpha utilities', () => {
	it('computes tight alpha bounds ignoring trace alpha < 16', () => {
		const width = 6;
		const height = 5;
		const rgba = new Uint8Array(width * height * 4);
		// Trace alpha noise (1..5) at corners should be ignored
		rgba[(0 * width + 0) * 4 + 3] = 3;
		rgba[(4 * width + 5) * 4 + 3] = 5;
		// Real opaque subject pixels at (2, 1) and (4, 3)
		rgba[(1 * width + 2) * 4 + 3] = 200;
		rgba[(3 * width + 4) * 4 + 3] = 255;

		const bounds = computeTightAlphaBounds(rgba, width, height);
		expect(bounds).toEqual({
			x: 2,
			y: 1,
			width: 3,
			height: 3,
			minAlpha: 0,
			maxAlpha: 255,
			hasOpaquePixels: true
		});
	});

	it('returns empty bounds for fully transparent images', () => {
		const rgba = new Uint8Array(4 * 4 * 4);
		rgba[3] = 4; // below threshold 16
		const bounds = computeTightAlphaBounds(rgba, 4, 4);
		expect(bounds.hasOpaquePixels).toBe(false);
		expect(bounds.width).toBe(0);
		expect(bounds.height).toBe(0);
		expect(bounds.maxAlpha).toBe(4);
	});

	it('blends edited Layer 0 only inside dilated foreground mask, keeping outside pixels byte-exact', () => {
		const w = 7;
		const h = 7;
		const original = new Uint8Array(w * h * 4);
		const edited = new Uint8Array(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			original[i * 4] = 10;
			original[i * 4 + 1] = 20;
			original[i * 4 + 2] = 30;
			original[i * 4 + 3] = 255;
			edited[i * 4] = 200;
			edited[i * 4 + 1] = 210;
			edited[i * 4 + 2] = 220;
			edited[i * 4 + 3] = 255;
		}
		// Single foreground pixel at center (3, 3)
		const fgAlpha = new Uint8Array(w * h);
		fgAlpha[3 * w + 3] = 255;

		const blended = blendLayer0WithForegroundMask(original, edited, [fgAlpha], w, h, 1);
		// Center (3,3) and neighbor (2,2) within dilatePx=1 should take edited values
		expect(blended[(3 * w + 3) * 4]).toBe(200);
		expect(blended[(2 * w + 2) * 4]).toBe(200);
		// Corner (0,0) and pixel (1,1) outside dilatePx=1 remain byte-exact original
		expect(blended[(0 * w + 0) * 4]).toBe(10);
		expect(blended[(1 * w + 1) * 4]).toBe(10);
	});

	it('validates binary mask dimensions strictly', () => {
		expect(() => validateBinaryMaskDimensions(1024, 768, 1024, 768)).not.toThrow();
		expect(() => validateBinaryMaskDimensions(1024, 768, 512, 768)).toThrow(AiError);
		try {
			validateBinaryMaskDimensions(1024, 768, 512, 768);
		} catch (err) {
			expect((err as AiError).code).toBe('MASK_DIMENSION_MISMATCH');
		}
	});
});

describe('prompt builders and session helpers', () => {
	it('builds palette, layer decomposition, cutout and perception prompts', () => {
		const paletteText = buildPalettePromptDirective({
			hexColors: ['#ff6600', '112233'],
			fonts: ['Inter Bold', 'Space Mono']
		});
		expect(paletteText).toContain('#FF6600');
		expect(paletteText).toContain('#112233');
		expect(paletteText).toContain('Inter Bold');

		const preset = createStylePreset({
			id: 'cyber',
			name: 'Cyber Editorial',
			handle: '@cyber',
			promptPrefix: 'Editorial risograph print,',
			palette: { hexColors: ['#00FFAA'] }
		});
		expect(preset.handle).toBe('cyber');
		const resolved = resolveStylePresetMention('Draw a fox @cyber in Tokyo', [preset]);
		expect(resolved?.preset.id).toBe('cyber');
		expect(resolved?.cleanedPrompt).toBe('Draw a fox in Tokyo');

		const composed = composeStyledPrompt('Neon alley', { stylePreset: preset });
		expect(composed).toContain('Editorial risograph print,');
		expect(composed).toContain('#00FFAA');

		const parallax = buildLayerDecompositionPrompt({ preset: 'parallax-3' });
		expect(parallax.layerNames).toEqual(['Background', 'Midground', 'Foreground']);
		expect(parallax.prompt).toContain('do not re-center, enlarge, or crop');

		const annotatedCutout = buildCutoutPrompt({ subject: 'red mug', hasAnnotatedMarkup: true });
		expect(annotatedCutout).toContain('Image 1');
		expect(annotatedCutout).toContain('Image 2');

		const depthPrompt = buildPerceptionMapPrompt('depth', { depthMode: 'through-glass' });
		expect(depthPrompt).toContain('through transparent glass');
	});

	it('manages immutable session turns, branching, lineage and reset', () => {
		const s0 = createAiSession({ id: 'sess-1' });
		const s1 = appendAiSessionTurn(s0, {
			id: 't1',
			interactionId: 'int-1',
			operation: 'generate',
			prompt: 'Sunset hill',
			createdAt: '2026-12-09T00:00:00Z',
			assetCount: 1
		});
		const s2 = appendAiSessionTurn(s1, {
			id: 't2',
			interactionId: 'int-2',
			operation: 'edit',
			prompt: 'Add clouds',
			createdAt: '2026-12-09T00:01:00Z',
			assetCount: 1
		});
		expect(getActiveAiSessionTurn(s2)?.interactionId).toBe('int-2');
		expect(getAiSessionLineage(s2).map((t) => t.id)).toEqual(['t1', 't2']);

		const branched = branchAiSession(s2, 't1');
		const s3 = appendAiSessionTurn(branched, {
			id: 't3',
			interactionId: 'int-3',
			operation: 'edit',
			prompt: 'Make it night',
			createdAt: '2026-12-09T00:02:00Z',
			assetCount: 1
		});
		expect(getAiSessionLineage(s3).map((t) => t.id)).toEqual(['t1', 't3']);

		const cleared = resetAiSession(s3);
		expect(cleared.turns).toHaveLength(0);
		expect(cleared.activeTurnId).toBeUndefined();
	});
});
