// Document builders and scenes shared by the node tests (XML snapshots) and the Chromium parity
// test of toSVG. No test-runner or platform imports, so both environments can use it.
import type {
	AssetRef,
	CFDocument,
	GroupNode,
	ImageNode,
	Layer,
	Node,
	NodeTransform,
	PathNode,
	Scene,
	ShapeNode,
	SvgNode,
	TextNode,
	TextStyle
} from '@canvasforge/core';
import { encodeBase64, encodeUtf8 } from '@canvasforge/core';
import { zlibSync } from 'fflate';

export const identity: NodeTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

type Base = Pick<Node, 'id' | 'visible' | 'locked' | 'transform' | 'opacity'>;

function base(id: string, transform: Partial<NodeTransform> = {}): Base {
	return { id, visible: true, locked: false, transform: { ...identity, ...transform }, opacity: 1 };
}

export function shape(id: string, kind: ShapeNode['shape'], extra: Partial<ShapeNode> = {}, transform: Partial<NodeTransform> = {}): ShapeNode {
	return { ...base(id, transform), type: 'shape', shape: kind, width: 40, height: 30, fill: '#ff0000', ...extra };
}

export function path(id: string, d: string, extra: Partial<PathNode> = {}, transform: Partial<NodeTransform> = {}): PathNode {
	return { ...base(id, transform), type: 'path', d, fill: '#00aa00', ...extra };
}

export function group(id: string, children: Node[], extra: Partial<GroupNode> = {}, transform: Partial<NodeTransform> = {}): GroupNode {
	return { ...base(id, transform), type: 'group', children, ...extra };
}

export function textNode(id: string, value: string, style: Partial<TextStyle> = {}, extra: Partial<TextNode> = {}, transform: Partial<NodeTransform> = {}): TextNode {
	return {
		...base(id, transform),
		type: 'text',
		width: 200,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 24, fontWeight: 400, italic: false, fill: '#111111', letterSpacing: 0, ...style },
		...extra
	};
}

export function image(id: string, assetId: string, extra: Partial<ImageNode> = {}, transform: Partial<NodeTransform> = {}): ImageNode {
	return { ...base(id, transform), type: 'image', assetId, width: 60, height: 40, fit: 'fill', ...extra };
}

export function svgNode(id: string, assetId: string, extra: Partial<SvgNode> = {}, transform: Partial<NodeTransform> = {}): SvgNode {
	return { ...base(id, transform), type: 'svg', assetId, mode: 'vector', width: 48, height: 48, ...extra };
}

export function layer(id: string, children: Node[], extra: Partial<Layer> = {}): Layer {
	return { id, name: id, visible: true, locked: false, opacity: 1, children, ...extra };
}

export function scene(id: string, layers: Layer[], extra: Partial<Scene> = {}): Scene {
	return { id, name: id, durationMs: 2000, layers, ...extra };
}

export function doc(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Fixture',
		width: 160,
		height: 120,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/** One-scene document with one layer. */
export function single(children: Node[], extra: Partial<CFDocument> = {}, sceneExtra: Partial<Scene> = {}): CFDocument {
	return doc([scene('s1', [layer('l1', children)], sceneExtra)], extra);
}

// ---------------------------------------------------------------- tiny PNG encoder (deterministic)

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** An RGBA PNG of `width` x `height` whose pixel colour is `pixel(x, y)` (straight alpha, 0..255). */
export function png(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
	const raw = new Uint8Array((width * 4 + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (width * 4 + 1)] = 0;
		for (let x = 0; x < width; x++) {
			const [r, g, b, a] = pixel(x, y);
			const o = y * (width * 4 + 1) + 1 + x * 4;
			raw[o] = r;
			raw[o + 1] = g;
			raw[o + 2] = b;
			raw[o + 3] = a;
		}
	}
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header[8] = 8;
	header[9] = 6;
	const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/** A 32 x 24 test picture: four coloured quadrants and a diagonal, opaque. */
export const PICTURE_PNG = png(32, 24, (x, y) => {
	if (Math.abs(x - y * (32 / 24)) < 1.5) return [255, 255, 255, 255];
	const left = x < 16;
	const top = y < 12;
	return top ? (left ? [230, 40, 40, 255] : [40, 160, 60, 255]) : left ? [40, 80, 220, 255] : [240, 200, 30, 255];
});

export function dataUrl(mime: string, bytes: Uint8Array): string {
	return `data:${mime};base64,${encodeBase64(bytes)}`;
}

export function imageAsset(id: string, bytes: Uint8Array = PICTURE_PNG, extra: Partial<AssetRef> = {}): AssetRef {
	return { id, kind: 'image', src: dataUrl('image/png', bytes), mime: 'image/png', ...extra };
}

export function svgAsset(id: string, markup: string, extra: Partial<AssetRef> = {}): AssetRef {
	return { id, kind: 'svg', src: dataUrl('image/svg+xml', encodeUtf8(markup)), mime: 'image/svg+xml', ...extra };
}

/** A vector-classified icon (plain paths, opaque paints). */
export const ICON_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2L22 20H2Z" fill="#e11d48"/><circle cx="12" cy="14" r="4" fill="#0ea5e9"/></svg>';

/** An SVG drawn as a texture (a `<style>` class and a gradient referenced by id). */
export const STYLED_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><style>.st0{fill:#16a34a}</style><defs><linearGradient id="g"><stop offset="0" stop-color="#f97316"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect class="st0" width="20" height="20"/><rect x="20" width="20" height="20" fill="url(#g)"/></svg>';

/** Two overlapping opaque rects, vector-classified (a node opacity shows whether they composite per shape). */
export const STACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#0000ff"/><rect x="10" y="10" width="20" height="20" fill="#ff0000" stroke="#00aa00" stroke-width="2"/></svg>';

// ---------------------------------------------------------------- the vector fixtures (parity and snapshots)

/** A named scene document for the parity suite. `localMs` is the time drawn. */
export interface VectorFixture {
	id: string;
	doc: CFDocument;
	localMs?: number;
}

const STAR_D = 'M40 4L49 30H76L54 46L62 72L40 56L18 72L26 46L4 30H31Z';

export const VECTOR_FIXTURES: readonly VectorFixture[] = [
	{
		id: 'shapes',
		doc: single([
			shape('rect', 'rect', { fill: '#e11d48' }, { x: 8, y: 8 }),
			shape('round', 'rect', { fill: '#2563eb', cornerRadius: 10, width: 50 }, { x: 56, y: 8 }),
			shape('ellipse', 'ellipse', { fill: '#16a34a', width: 44 }, { x: 112, y: 8 }),
			shape('poly', 'polygon', { fill: '#9333ea', width: 44, height: 44, points: 6 }, { x: 8, y: 56 }),
			shape('star', 'star', { fill: '#ea580c', width: 50, height: 50, points: 5, innerRatio: 0.45 }, { x: 58, y: 56 }),
			shape('tri', 'polygon', { fill: '#0d948880', width: 44, height: 44, points: 3 }, { x: 110, y: 60 })
		])
	},
	{
		id: 'strokes',
		doc: single([
			shape('r1', 'rect', { fill: '#fde68a', stroke: { color: '#1f2937', width: 4 } }, { x: 12, y: 12 }),
			shape('e1', 'ellipse', { fill: undefined, stroke: { color: '#dc2626', width: 6 } }, { x: 70, y: 12 }),
			path('p1', 'M10 80L40 110L70 80L100 110', { fill: undefined, stroke: { color: '#2563eb', width: 6, cap: 'round', join: 'round' } }),
			path('p2', 'M110 70L150 70L130 110Z', { fill: '#a7f3d0', stroke: { color: '#065f46b0', width: 5 } })
		])
	},
	{
		id: 'gradients',
		doc: single([
			shape('lin0', 'rect', { fill: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#ef4444' }, { offset: 1, color: '#3b82f6' }] }, width: 70, height: 50 }, { x: 6, y: 6 }),
			shape(
				'lin45',
				'rect',
				{ fill: { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#facc15' }, { offset: 0.5, color: '#22c55e' }, { offset: 1, color: '#0f172a' }] }, width: 70, height: 50 },
				{ x: 84, y: 6 }
			),
			shape('rad', 'ellipse', { fill: { type: 'radial', stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#7c3aed' }] }, width: 70, height: 50 }, { x: 6, y: 64 }),
			path('pathgrad', STAR_D, { fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#f472b6' }, { offset: 1, color: '#1d4ed8' }] } }, { x: 84, y: 58, scaleX: 0.75, scaleY: 0.75 })
		])
	},
	{
		id: 'groups',
		doc: single([
			group(
				'g1',
				[
					shape('a', 'rect', { fill: '#ef4444', width: 30, height: 30 }),
					shape('b', 'ellipse', { fill: '#3b82f6', width: 30, height: 20 }, { x: 34, y: 6, rotation: 20, anchorX: 0.5, anchorY: 0.5 })
				],
				{},
				{ x: 40, y: 30, rotation: 30, scaleX: 1.2, scaleY: 0.9, skewX: 10 }
			),
			shape('anch', 'rect', { fill: '#16a34a', width: 40, height: 24 }, { x: 120, y: 80, rotation: -35, anchorX: 0.5, anchorY: 0.5, skewY: 12 })
		])
	},
	{
		id: 'opacity',
		doc: doc([
			scene('s1', [
				layer('bg', [shape('base', 'rect', { fill: '#111827', width: 160, height: 50 }, { y: 70 })]),
				layer(
					'top',
					[
						group(
							'faded',
							[shape('o1', 'rect', { fill: '#ef4444', width: 50, height: 50 }, { x: 10, y: 20 }), shape('o2', 'rect', { fill: '#3b82f6', width: 50, height: 50 }, { x: 40, y: 40 })],
							{ opacity: 0.6 }
						),
						shape('o3', 'ellipse', { fill: '#22c55e', stroke: { color: '#14532d', width: 8 }, width: 50, height: 50 }, { x: 100, y: 30 })
					],
					{ opacity: 0.8 }
				)
			])
		])
	},
	{
		id: 'blend',
		doc: single([
			shape('bg1', 'rect', { fill: '#3b82f6', width: 160, height: 60 }),
			shape('bg2', 'rect', { fill: '#facc15', width: 160, height: 60 }, { y: 60 }),
			shape('mul', 'ellipse', { fill: '#ef4444', width: 40, height: 80, blendMode: 'multiply' } as Partial<ShapeNode>, { x: 4, y: 20 }),
			shape('scr', 'ellipse', { fill: '#ef4444', width: 40, height: 80, blendMode: 'screen' } as Partial<ShapeNode>, { x: 42, y: 20 }),
			shape('add', 'ellipse', { fill: '#808080', width: 40, height: 80, blendMode: 'add' } as Partial<ShapeNode>, { x: 80, y: 20 }),
			shape('ovl', 'ellipse', { fill: '#ef4444', width: 40, height: 80, blendMode: 'overlay' } as Partial<ShapeNode>, { x: 118, y: 20 })
		])
	},
	{
		id: 'masks',
		doc: single([
			shape('photo', 'rect', { fill: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#f97316' }, { offset: 1, color: '#0ea5e9' }] }, width: 80, height: 80, mask: { nodeId: 'starmask' } }, { x: 0, y: 20 }),
			path('starmask', STAR_D, { fill: '#000000' }, { x: 0, y: 24 }),
			shape('inv', 'rect', { fill: '#16a34a', width: 70, height: 70, mask: { nodeId: 'hole', inverse: true } }, { x: 84, y: 24 }),
			group('holder', [shape('hole', 'ellipse', { fill: '#ffffff', width: 36, height: 36 })], {}, { x: 119, y: 59, rotation: 45, anchorX: 0, anchorY: 0 })
		])
	},
	{
		id: 'blur',
		doc: single([
			shape('blurred', 'rect', { fill: '#1d4ed8', width: 60, height: 60, filters: [{ type: 'blur', strength: 6 }] }, { x: 20, y: 30 }),
			shape('blur2', 'ellipse', { fill: '#dc2626', width: 50, height: 50, filters: [{ type: 'blur', strength: 2 }] }, { x: 96, y: 34 })
		])
	},
	{
		id: 'color-filters',
		doc: single([
			shape('c1', 'rect', { fill: '#e11d48', width: 46, height: 80, filters: [{ type: 'color', brightness: 1.3, saturation: -0.5 }] }, { x: 4, y: 20 }),
			shape('c2', 'rect', { fill: '#2563eb', width: 46, height: 80, filters: [{ type: 'color', hue: 120, contrast: 0.4 }] }, { x: 56, y: 20 }),
			shape(
				'c3',
				'rect',
				{ fill: '#16a34a', width: 46, height: 80, filters: [{ type: 'color_matrix', matrix: [0, 0, 1, 0, 0.1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] }] },
				{ x: 108, y: 20 }
			)
		])
	},
	{
		id: 'drop-shadow',
		doc: single([
			shape('sh1', 'rect', { fill: '#f59e0b', width: 60, height: 50, filters: [{ type: 'drop_shadow', color: '#000000', blur: 4, offsetX: 8, offsetY: 8, alpha: 0.6 }] }, { x: 16, y: 20 }),
			shape('sh2', 'ellipse', { fill: '#10b981', width: 50, height: 50, filters: [{ type: 'drop_shadow', color: '#7c3aed', blur: 0, offsetX: -6, offsetY: 6, alpha: 1 }] }, { x: 96, y: 30 })
		])
	},
	{
		id: 'images',
		doc: single(
			[
				image('fill', 'pic', { fit: 'fill', width: 60, height: 40 }, { x: 4, y: 6 }),
				image('contain', 'pic', { fit: 'contain', width: 60, height: 60 }, { x: 70, y: 4 }),
				image('cover', 'pic', { fit: 'cover', width: 40, height: 60 }, { x: 4, y: 56 }),
				image('crop', 'pic', { fit: 'fill', crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, width: 48, height: 36 }, { x: 52, y: 70 }),
				image('tint', 'pic', { fit: 'fill', tint: '#80c0ff', width: 48, height: 36 }, { x: 108, y: 70 })
			],
			{ assets: { pic: imageAsset('pic') } }
		)
	},
	{
		id: 'svg-nodes',
		doc: single(
			[
				svgNode('vec', 'icon', { mode: 'vector', width: 60, height: 60 }, { x: 4, y: 10 }),
				svgNode('recol', 'icon', { mode: 'vector', width: 40, height: 60, recolor: { '#e11d48': '#16a34a' } }, { x: 66, y: 10 }),
				svgNode('tex', 'styled', { mode: 'texture', width: 60, height: 30 }, { x: 96, y: 80 }),
				svgNode('tex2', 'styled', { mode: 'texture', width: 60, height: 30, recolor: { '#16a34a': '#2563eb' } }, { x: 4, y: 80 })
			],
			{ assets: { icon: svgAsset('icon', ICON_SVG), styled: svgAsset('styled', STYLED_SVG) } }
		)
	},
	{
		// Opacity below 1 on svg nodes (own, from a group, from the layer): per shape in vector mode
		// (PixiJS multiplies a container's alpha into each primitive), one group opacity for a texture.
		id: 'svg-opacity',
		doc: doc(
			[
				scene('s1', [
					layer('l1', [
						svgNode('own', 'stack', { mode: 'vector', width: 70, height: 50, opacity: 0.5 }, { x: 4, y: 4 }),
						group('faded', [svgNode('inner', 'stack', { mode: 'vector', width: 70, height: 50 })], { opacity: 0.5 }, { x: 84, y: 4 }),
						svgNode('tex', 'stack', { mode: 'texture', width: 70, height: 50, opacity: 0.5 }, { x: 84, y: 64 })
					]),
					layer('half', [svgNode('layered', 'stack', { mode: 'vector', width: 70, height: 50 }, { x: 4, y: 64 })], { opacity: 0.5 })
				])
			],
			{ assets: { stack: svgAsset('stack', STACK_SVG) } }
		)
	},
	{
		// A masked group whose child has a blend mode: the stencil mask does not isolate in PixiJS.
		id: 'group-mask-blend',
		doc: single([
			shape('green', 'rect', { fill: '#16a34a', width: 160, height: 120 }),
			group(
				'masked',
				[
					shape('red', 'rect', { fill: '#ef4444', width: 100, height: 80, blendMode: 'multiply' } as Partial<ShapeNode>),
					shape('plain', 'ellipse', { fill: '#facc15', width: 40, height: 40 }, { x: 70, y: 50 })
				],
				{ mask: { nodeId: 'mk' } },
				{ x: 20, y: 20 }
			),
			shape('mk', 'rect', { width: 120, height: 100 }, { x: 10, y: 10 }),
			// A leaf's own mask intersected with its group's (an inverse mask inside a masked group is left
			// out: the renderer's nested inverse stencil ignores the outer mask, a known difference).
			group('outer', [group('inner', [shape('blue', 'ellipse', { fill: '#3b82f6', width: 30, height: 30, blendMode: 'screen', mask: { nodeId: 'window' } } as Partial<ShapeNode>)], { mask: { nodeId: 'mk2' } })], {}, { x: 4, y: 84 }),
			shape('mk2', 'rect', { width: 24, height: 40 }, { x: 0, y: 80 }),
			shape('window', 'ellipse', { width: 24, height: 24 }, { x: 14, y: 88 })
		])
	},
	{
		// Blend modes on filtered nodes and groups: the filter output is blended with the scene.
		id: 'blend-filters',
		doc: single([
			shape('bg1', 'rect', { fill: '#3b82f6', width: 160, height: 60 }),
			shape('bg2', 'rect', { fill: '#facc15', width: 160, height: 60 }, { y: 60 }),
			shape('scrblur', 'rect', { fill: '#ef4444', width: 34, height: 90, blendMode: 'screen', filters: [{ type: 'blur', strength: 1 }] } as Partial<ShapeNode>, { x: 4, y: 15 }),
			shape('mulcol', 'rect', { fill: '#ef4444', width: 34, height: 90, blendMode: 'multiply', filters: [{ type: 'color', saturation: -0.1 }] } as Partial<ShapeNode>, { x: 43, y: 15 }),
			shape('addblur', 'rect', { fill: '#808080', width: 34, height: 90, blendMode: 'add', filters: [{ type: 'blur', strength: 1 }] } as Partial<ShapeNode>, { x: 82, y: 15 }),
			group(
				'ovlgroup',
				[shape('o1', 'rect', { fill: '#ef4444', width: 34, height: 50 }), shape('o2', 'rect', { fill: '#7c3aed', width: 34, height: 50 }, { y: 40 })],
				{ blendMode: 'overlay', filters: [{ type: 'blur', strength: 1 }] } as Partial<GroupNode>,
				{ x: 121, y: 15 }
			)
		])
	},
	{
		// Blur and drop shadow on rotated nodes with non-uniform scale or skew: the renderer blurs along the output axes.
		id: 'blur-skewed',
		doc: single([
			shape('stretched', 'rect', { fill: '#000000', width: 40, height: 40, filters: [{ type: 'blur', strength: 4 }] }, { x: 50, y: 8, scaleX: 2.5, scaleY: 0.6, rotation: 45 }),
			group(
				'tilted',
				[shape('shadowed', 'rect', { fill: '#2563eb', width: 30, height: 20, filters: [{ type: 'drop_shadow', color: '#000000', blur: 3, offsetX: 6, offsetY: 4, alpha: 0.7 }] })],
				{},
				{ x: 100, y: 70, rotation: -30, scaleX: 1.6, scaleY: 0.8 }
			)
		])
	},
	{
		id: 'keyframes',
		localMs: 750,
		doc: single([
			shape(
				'moving',
				'rect',
				{
					fill: '#2563eb',
					width: 40,
					height: 40,
					opacity: { keyframes: [{ atMs: 0, value: 0.2 }, { atMs: 1000, value: 1 }] }
				},
				{ x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100, easing: 'ease_in_out' }] } as never, y: 20, rotation: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 90 }] } as never }
			),
			shape('pulse', 'ellipse', { fill: '#dc2626', width: 40, height: 40, effects: [{ phase: 'in', preset: 'zoom', durationMs: 1000 }] }, { x: 80, y: 70, anchorX: 0.5, anchorY: 0.5 }),
			shape('clipped', 'rect', { fill: '#000000', width: 20, height: 20, clip: { startMs: 1000, durationMs: 500 } }, { x: 140, y: 4 })
		])
	}
];
