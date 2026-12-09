import type { Point } from './geometry.js';

/** Paint or erase mode for the freehand mask brush tool. */
export type MaskBrushMode = 'paint' | 'erase';

/** Visual / export style for the mask brush tool. */
export type MaskBrushStyle = 'binary' | 'soft';

/** Configurable options for the `'mask-brush'` interaction tool. */
export interface MaskBrushOptions {
	/** Brush radius in scene px (`> 0`). Default `24`. */
	brushRadius?: number;
	/** Paint adds to the mask; erase removes from it. Default `'paint'`. */
	brushMode?: MaskBrushMode;
	/** `'binary'` for hard pixel masks; `'soft'` for visual-markup annotations. Default `'binary'`. */
	maskStyle?: MaskBrushStyle;
}

/** One freehand stroke recorded in scene coordinates. */
export interface MaskStroke {
	readonly mode: MaskBrushMode;
	readonly radius: number;
	readonly points: readonly Point[];
}

/** Rectangular region selection in scene coordinates. */
export interface RegionRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** Default brush radius in scene px. */
export const DEFAULT_MASK_BRUSH_RADIUS = 24;

type Canvas2D = OffscreenCanvas | HTMLCanvasElement;

function createCanvas2D(width: number, height: number): Canvas2D {
	if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

function get2dContext(canvas: Canvas2D): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null {
	return canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
}

async function canvasToPngBytes(canvas: Canvas2D): Promise<Uint8Array> {
	if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
		const blob = await canvas.convertToBlob({ type: 'image/png' });
		return new Uint8Array(await blob.arrayBuffer());
	}
	const htmlCanvas = canvas as HTMLCanvasElement;
	const blob = await new Promise<Blob>((resolve, reject) => {
		htmlCanvas.toBlob((result) => {
			if (result) resolve(result);
			else reject(new Error('failed to encode mask canvas to PNG'));
		}, 'image/png');
	});
	return new Uint8Array(await blob.arrayBuffer());
}

function drawStrokeOnContext(
	ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
	stroke: MaskStroke,
	scaleX: number,
	scaleY: number,
	color: string
): void {
	if (stroke.points.length === 0) return;
	const avgScale = (scaleX + scaleY) / 2;
	const radius = Math.max(0.5, stroke.radius * avgScale);
	ctx.fillStyle = color;
	ctx.strokeStyle = color;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.lineWidth = radius * 2;
	if (stroke.points.length === 1) {
		const p = stroke.points[0]!;
		ctx.beginPath();
		ctx.arc(p.x * scaleX, p.y * scaleY, radius, 0, Math.PI * 2);
		ctx.fill();
		return;
	}
	ctx.beginPath();
	const first = stroke.points[0]!;
	ctx.moveTo(first.x * scaleX, first.y * scaleY);
	for (let i = 1; i < stroke.points.length; i++) {
		const p = stroke.points[i]!;
		ctx.lineTo(p.x * scaleX, p.y * scaleY);
	}
	ctx.stroke();
}

/**
 * Render `strokes` (recorded in `sceneWidth x sceneHeight` coordinates) into a
 * lossless binary PNG of size `outWidth x outHeight` where painted pixels are
 * white (`255, 255, 255, 255`) and unpainted pixels are black (`0, 0, 0, 255`).
 */
export async function renderBinaryMaskPng(
	strokes: readonly MaskStroke[],
	sceneWidth: number,
	sceneHeight: number,
	outWidth: number,
	outHeight: number
): Promise<Uint8Array> {
	const w = Math.max(1, Math.round(outWidth));
	const h = Math.max(1, Math.round(outHeight));
	const canvas = createCanvas2D(w, h);
	const ctx = get2dContext(canvas);
	if (!ctx) throw new Error('renderBinaryMaskPng: no 2D context available');
	try {
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, w, h);
		const scaleX = w / Math.max(1, sceneWidth);
		const scaleY = h / Math.max(1, sceneHeight);
		for (const stroke of strokes) {
			drawStrokeOnContext(ctx, stroke, scaleX, scaleY, stroke.mode === 'paint' ? '#ffffff' : '#000000');
		}
		// Quantise strictly to binary black/white with full alpha (no antialiased gray fringe).
		const imageData = ctx.getImageData(0, 0, w, h);
		const data = imageData.data;
		for (let i = 0; i < data.length; i += 4) {
			const v = (data[i] as number) >= 128 ? 255 : 0;
			data[i] = v;
			data[i + 1] = v;
			data[i + 2] = v;
			data[i + 3] = 255;
		}
		ctx.putImageData(imageData, 0, 0);
		return await canvasToPngBytes(canvas);
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}

/**
 * Render `strokes` and/or an optional rectangular `region` into a transparent
 * PNG carrying a semi-transparent red visual-markup overlay (for soft edits
 * and visual-markup cutout disambiguation).
 */
export async function renderSoftAnnotationOverlayPng(
	strokes: readonly MaskStroke[],
	region: RegionRect | null,
	sceneWidth: number,
	sceneHeight: number,
	outWidth: number,
	outHeight: number
): Promise<Uint8Array> {
	const w = Math.max(1, Math.round(outWidth));
	const h = Math.max(1, Math.round(outHeight));
	const canvas = createCanvas2D(w, h);
	const ctx = get2dContext(canvas);
	if (!ctx) throw new Error('renderSoftAnnotationOverlayPng: no 2D context available');
	const scaleX = w / Math.max(1, sceneWidth);
	const scaleY = h / Math.max(1, sceneHeight);
	try {
		ctx.clearRect(0, 0, w, h);
		if (strokes.length > 0) {
			// Render strokes into a scratch mask so overlapping strokes have uniform alpha.
			const scratch = createCanvas2D(w, h);
			const sctx = get2dContext(scratch);
			if (sctx) {
				try {
					sctx.clearRect(0, 0, w, h);
					for (const stroke of strokes) {
						sctx.globalCompositeOperation = stroke.mode === 'paint' ? 'source-over' : 'destination-out';
						drawStrokeOnContext(sctx, stroke, scaleX, scaleY, '#ef4444');
					}
					ctx.save();
					ctx.globalAlpha = 0.45;
					ctx.drawImage(scratch as CanvasImageSource, 0, 0);
					ctx.restore();
				} finally {
					scratch.width = 0;
					scratch.height = 0;
				}
			}
		}
		if (region && region.width > 0 && region.height > 0) {
			const rx = region.x * scaleX;
			const ry = region.y * scaleY;
			const rw = region.width * scaleX;
			const rh = region.height * scaleY;
			ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
			ctx.fillRect(rx, ry, rw, rh);
			ctx.strokeStyle = 'rgba(239, 68, 68, 0.92)';
			ctx.lineWidth = Math.max(2, Math.round(((scaleX + scaleY) / 2) * 3));
			ctx.strokeRect(rx, ry, rw, rh);
		}
		return await canvasToPngBytes(canvas);
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}

/** Build an SVG path `d` string for a freehand stroke in screen coordinates. */
export function strokeToSvgPath(stroke: MaskStroke, scale: number): string {
	if (stroke.points.length === 0) return '';
	const first = stroke.points[0]!;
	if (stroke.points.length === 1) {
		const x = first.x * scale;
		const y = first.y * scale;
		return `M${x},${y}L${x + 0.01},${y}`;
	}
	let d = `M${first.x * scale},${first.y * scale}`;
	for (let i = 1; i < stroke.points.length; i++) {
		const p = stroke.points[i]!;
		d += `L${p.x * scale},${p.y * scale}`;
	}
	return d;
}

/** Whether `strokes` contain at least one paint stroke. */
export function strokesHavePaint(strokes: readonly MaskStroke[]): boolean {
	return strokes.some((stroke) => stroke.mode === 'paint' && stroke.points.length > 0);
}
