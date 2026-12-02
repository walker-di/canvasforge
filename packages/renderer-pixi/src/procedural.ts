// Procedural nodes (CF-307): one Graphics per node, redrawn from core `proceduralPrimitives(node, t)`
// whenever the node's time changes. The same primitives feed exporter-svg, so the stage and the SVG
// agree. Nothing here keeps state between frames except the reused display objects, so any seek
// (forwards, backwards, out of order) draws exactly what a cold render of that time draws.
import { proceduralClipsToBox, proceduralPrimitives, sanitizeFontFamily, type ProceduralNode, type ProceduralText } from '@canvasforge/core';
import { CanvasTextMetrics, Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { NodeEntry } from './nodes.js';

/** The drawn state of a procedural node. */
export interface ProceduralDisplay {
	/** Every rect, circle and polyline of the frame, redrawn in place (`clear()` then draw). */
	graphics: Graphics;
	/** The node box as a mask of `graphics` and the labels, made once for nodes whose primitives can leave the box (core `proceduralClipsToBox`: particles, chart labels). */
	clip: Graphics | undefined;
	/** Label texts (bar chart), pooled: a frame reuses the Text of the same index. */
	labels: Container;
	texts: Text[];
	/** Per pooled text: the label and style it shows, so an unchanged label is not re-rasterised. */
	textKeys: string[];
	/** Scene-local time last drawn, `NaN` before the first draw. */
	drawnMs: number;
	/** Rasterisation resolution of new label texts. */
	resolution: number;
}

/** Build the (empty) display of a procedural node; {@link drawProcedural} fills it per frame. */
export function buildProcedural(node: ProceduralNode, entry: NodeEntry, textResolution: number): void {
	const graphics = new Graphics({ label: `procedural:${node.id}` });
	const labels = new Container({ label: `procedural-labels:${node.id}` });
	entry.container.addChild(graphics, labels);
	let clip: Graphics | undefined;
	if (proceduralClipsToBox(node) && node.width > 0 && node.height > 0) {
		// One wrapper masked by the box, so the shapes and the label texts are clipped together.
		const content = new Container({ label: `procedural-clip:${node.id}` });
		entry.container.removeChild(graphics, labels);
		content.addChild(graphics, labels);
		clip = new Graphics().rect(0, 0, node.width, node.height).fill(0xffffff);
		entry.container.addChild(content, clip);
		content.mask = clip;
	}
	entry.procedural = { graphics, clip, labels, texts: [], textKeys: [], drawnMs: Number.NaN, resolution: textResolution };
}

function labelKey(primitive: ProceduralText): string {
	return `${primitive.text}\u0000${primitive.fontFamily}\u0000${primitive.size}\u0000${primitive.rgb}`;
}

/**
 * Draw `entry`'s procedural node at scene-local `localMs` when that time (or
 * the node, which rebuilds the entry) changed since the last draw. Reuses the
 * node's Graphics and label Texts: a frame clears and refills the Graphics
 * context instead of allocating display objects.
 */
export function drawProcedural(entry: NodeEntry, localMs: number): void {
	const display = entry.procedural;
	if (!display || display.drawnMs === localMs) return;
	display.drawnMs = localMs;
	const frame = proceduralPrimitives(entry.node as ProceduralNode, localMs);
	const g = display.graphics;
	g.clear();
	let labels = 0;
	for (const primitive of frame.primitives) {
		switch (primitive.kind) {
			case 'rect':
				if (primitive.radius > 0) g.roundRect(primitive.x, primitive.y, primitive.width, primitive.height, primitive.radius);
				else g.rect(primitive.x, primitive.y, primitive.width, primitive.height);
				g.fill({ color: primitive.rgb, alpha: primitive.alpha });
				break;
			case 'circle':
				g.circle(primitive.x, primitive.y, primitive.r).fill({ color: primitive.rgb, alpha: primitive.alpha });
				break;
			case 'polyline': {
				const points = primitive.points;
				if (points.length < 4) break;
				g.moveTo(points[0]!, points[1]!);
				for (let i = 2; i + 1 < points.length; i += 2) g.lineTo(points[i]!, points[i + 1]!);
				g.stroke({ width: primitive.width, color: primitive.rgb, alpha: primitive.alpha, cap: 'round', join: 'round', alignment: 0.5 });
				break;
			}
			case 'text':
				drawLabel(entry, display, labels++, primitive);
				break;
		}
	}
	// Labels the frame no longer has are hidden, not destroyed (they come back when the label list grows again).
	for (let i = labels; i < display.texts.length; i++) display.texts[i]!.visible = false;
}

function drawLabel(entry: NodeEntry, display: ProceduralDisplay, index: number, primitive: ProceduralText): void {
	const key = labelKey(primitive);
	let text = display.texts[index];
	if (!text) {
		text = new Text({ text: '', resolution: display.resolution });
		text.anchor.set(0.5, 0);
		display.texts.push(text);
		display.textKeys.push('');
		display.labels.addChild(text);
		entry.texts.add(text);
	}
	if (display.textKeys[index] !== key) {
		const style = new TextStyle({
			fontFamily: [sanitizeFontFamily(primitive.fontFamily), 'sans-serif'],
			fontSize: primitive.size,
			fill: primitive.rgb
		});
		text.style = style;
		text.text = primitive.text;
		display.textKeys[index] = key;
	}
	// Alphabetic baseline at `y` (Pixi places a text's top at `y`, its ascent above the baseline).
	const ascent = CanvasTextMetrics.measureFont(text.style._fontString).ascent;
	text.position.set(primitive.x, primitive.y - ascent);
	text.alpha = primitive.alpha;
	text.visible = true;
}
