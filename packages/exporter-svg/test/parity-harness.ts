// Browser-only helpers of the toSVG parity suite: draw a scene with the Pixi renderer, rasterise
// SVG markup through an Image (as a standalone SVG file would be drawn), and compare the two.
import { decodeDataUrl, type CFDocument, type TextMeasurer } from '@canvasforge/core';
import { createRenderer, type PixelData, type Renderer } from '@canvasforge/renderer-pixi';

/** Asset bytes for the renderer: every fixture asset is a `data:` URL. */
export const dataUrlAssets = {
	async loadBytes(asset: { id: string; src: string }): Promise<Uint8Array> {
		const decoded = decodeDataUrl(asset.src);
		if (!decoded) throw new Error(`fixture asset "${asset.id}" is not a data: URL`);
		return decoded.bytes;
	}
};

/** A WebGL renderer of `width` x `height` without font loading (fonts are registered by the tests). */
export function parityRenderer(width: number, height: number, measurer?: TextMeasurer): Promise<Renderer> {
	return createRenderer({
		width,
		height,
		preference: 'webgl',
		assets: dataUrlAssets,
		fonts: { ensure: async () => {} },
		...(measurer ? { measurer } : {})
	});
}

/** Draw `sceneId` of `doc` at `localMs` with `renderer` (`renderScene`) and read the straight RGBA pixels. */
export async function renderPixi(renderer: Renderer, doc: CFDocument, sceneId: string, localMs: number): Promise<PixelData> {
	renderer.setDocument(doc);
	await renderer.renderScene(sceneId, localMs);
	return renderer.readPixels();
}

/** Rasterise SVG markup at `width` x `height` through an `Image` of a Blob URL drawn on a 2D canvas. */
export async function rasterSvg(svg: string, width: number, height: number): Promise<PixelData> {
	const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	try {
		const image = new Image(width, height);
		image.src = url;
		await image.decode();
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(image, 0, 0, width, height);
		return { width, height, pixels: new Uint8ClampedArray(context.getImageData(0, 0, width, height).data) };
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** Luma (BT.601) of each pixel, composited over white. */
function luma(data: PixelData): Float64Array {
	const out = new Float64Array(data.width * data.height);
	for (let i = 0; i < out.length; i++) {
		const a = (data.pixels[i * 4 + 3] as number) / 255;
		const r = (data.pixels[i * 4] as number) * a + 255 * (1 - a);
		const g = (data.pixels[i * 4 + 1] as number) * a + 255 * (1 - a);
		const b = (data.pixels[i * 4 + 2] as number) * a + 255 * (1 - a);
		out[i] = 0.299 * r + 0.587 * g + 0.114 * b;
	}
	return out;
}

/**
 * Mean SSIM of the luma of two images (composited over white): 8 x 8
 * windows with stride 4, uniform weights, `C1 = (0.01 * 255)²`,
 * `C2 = (0.03 * 255)²` (Wang et al. 2004 constants).
 */
export function ssim(a: PixelData, b: PixelData): number {
	if (a.width !== b.width || a.height !== b.height) throw new Error('ssim: size mismatch');
	const x = luma(a);
	const y = luma(b);
	const c1 = (0.01 * 255) ** 2;
	const c2 = (0.03 * 255) ** 2;
	const size = 8;
	let total = 0;
	let count = 0;
	for (let top = 0; top + size <= a.height; top += 4) {
		for (let left = 0; left + size <= a.width; left += 4) {
			let sx = 0;
			let sy = 0;
			let sxx = 0;
			let syy = 0;
			let sxy = 0;
			for (let j = 0; j < size; j++) {
				for (let i = 0; i < size; i++) {
					const index = (top + j) * a.width + left + i;
					const vx = x[index] as number;
					const vy = y[index] as number;
					sx += vx;
					sy += vy;
					sxx += vx * vx;
					syy += vy * vy;
					sxy += vx * vy;
				}
			}
			const n = size * size;
			const mx = sx / n;
			const my = sy / n;
			const vx = sxx / n - mx * mx;
			const vy = syy / n - my * my;
			const cov = sxy / n - mx * my;
			total += ((2 * mx * my + c1) * (2 * cov + c2)) / ((mx * mx + my * my + c1) * (vx + vy + c2));
			count++;
		}
	}
	return total / count;
}

/** Fraction of pixels whose largest RGBA channel difference exceeds `tolerance` (0..255). */
export function differingFraction(a: PixelData, b: PixelData, tolerance: number): number {
	let differing = 0;
	const pixels = a.width * a.height;
	for (let i = 0; i < pixels; i++) {
		let max = 0;
		for (let c = 0; c < 4; c++) max = Math.max(max, Math.abs((a.pixels[i * 4 + c] as number) - (b.pixels[i * 4 + c] as number)));
		if (max > tolerance) differing++;
	}
	return differing / pixels;
}

/**
 * Gaussian sigma of a blurred vertical step edge along row `y`: the distance
 * between the 15.87 % and 84.13 % crossings of the channel `channel` profile
 * (from `low` to `high` across the edge), halved.
 */
export function edgeSigma(data: PixelData, y: number, x0: number, x1: number, channel: number): number {
	const value = (x: number): number => data.pixels[(y * data.width + x) * 4 + channel] as number;
	const start = value(x0);
	const end = value(x1);
	const at = (fraction: number): number => {
		const target = start + (end - start) * fraction;
		for (let x = x0; x < x1; x++) {
			const v0 = value(x);
			const v1 = value(x + 1);
			if ((v0 - target) * (v1 - target) <= 0 && v0 !== v1) return x + (target - v0) / (v1 - v0);
		}
		return Number.NaN;
	};
	return (at(0.8413) - at(0.1587)) / 2;
}

/** Fraction of pixels whose colour (over white) differs from `background` by more than 16 levels in some channel. */
export function inkFraction(data: PixelData, background: readonly [number, number, number]): number {
	let ink = 0;
	const pixels = data.width * data.height;
	for (let i = 0; i < pixels; i++) {
		const a = (data.pixels[i * 4 + 3] as number) / 255;
		for (let c = 0; c < 3; c++) {
			const value = (data.pixels[i * 4 + c] as number) * a + 255 * (1 - a);
			if (Math.abs(value - (background[c] as number)) > 16) {
				ink++;
				break;
			}
		}
	}
	return ink / pixels;
}
