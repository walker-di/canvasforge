import { describe, expect, it } from 'vitest';
import {
	BUNDLE_LIMITS,
	CommandError,
	MAX_LAYER_PARALLAX,
	SCHEMA_VERSION,
	SVG_LAYERED_LIMITS,
	SVG_LIMITS,
	addAssetsAndLayers,
	addLayer,
	cameraTransform,
	createStore,
	decomposeSvg,
	encodeBase64,
	importSvg,
	layerCameraTransform,
	parseDocument,
	parseSvgXml,
	replaceAsset,
	swapNodeAsset,
	updateDocumentMeta,
	updateLayer,
	updateLayerMeta,
	updateNodeMeta,
	type AssetRef,
	type CFDocument,
	type ImageNode,
	type Layer,
	type PathNode,
	type ShapeNode,
	type SvgNode,
	type TextNode
} from '../src/index.js';

function makeDoc(): CFDocument {
	return {
		schemaVersion: SCHEMA_VERSION,
		id: 'doc-1',
		title: 'Test',
		width: 1920,
		height: 1080,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: {
			'img-1': {
				id: 'img-1',
				kind: 'image',
				src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
				mime: 'image/png',
				width: 100,
				height: 100
			}
		},
		variables: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 4000,
				layers: [
					{
						id: 'l1',
						name: 'Layer 1',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							{
								id: 'n1',
								type: 'image',
								visible: true,
								locked: false,
								transform: {
									x: 120,
									y: 80,
									scaleX: 1.5,
									scaleY: 1.5,
									rotation: 12,
									skewX: 0,
									skewY: 0,
									anchorX: 0.5,
									anchorY: 0.5
								},
								opacity: 0.9,
								assetId: 'img-1',
								width: 400,
								height: 300,
								fit: 'cover',
								crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }
							}
						]
					}
				]
			}
		],
		audioTracks: []
	};
}

const TINY_PNG_BYTES = Uint8Array.of(
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x64, 0xf8, 0xcf, 0x50,
	0x0f, 0x00, 0x03, 0x86, 0x01, 0x80, 0x5a, 0x34, 0x7d, 0x6b, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
	0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${encodeBase64(TINY_PNG_BYTES)}`;

describe('schema extensions (parallax and meta)', () => {
	it('accepts optional parallax (0..4) and meta on Layer, NodeBase, and AssetRef', () => {
		const doc = makeDoc();
		doc.assets['img-1']!.meta = { model: 'gemini-nano-banana-3', resolution: '2K' };
		doc.scenes[0]!.layers[0]!.parallax = 0.35;
		doc.scenes[0]!.layers[0]!.meta = { role: 'background' };
		doc.scenes[0]!.layers[0]!.children[0]!.meta = { prompt: 'sunset sky', turnId: 't1' };
		const parsed = parseDocument(doc);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.value.scenes[0]!.layers[0]!.parallax).toBe(0.35);
			expect(parsed.value.scenes[0]!.layers[0]!.meta).toEqual({ role: 'background' });
			expect(parsed.value.scenes[0]!.layers[0]!.children[0]!.meta).toEqual({ prompt: 'sunset sky', turnId: 't1' });
			expect(parsed.value.assets['img-1']!.meta).toEqual({ model: 'gemini-nano-banana-3', resolution: '2K' });
		}
	});

	it('rejects Layer.parallax outside 0..4 or non-finite', () => {
		for (const bad of [-0.1, MAX_LAYER_PARALLAX + 0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
			const doc = makeDoc();
			doc.scenes[0]!.layers[0]!.parallax = bad;
			const parsed = parseDocument(doc);
			expect(parsed.ok).toBe(false);
		}
	});
});

describe('layerCameraTransform', () => {
	const scene = { width: 1920, height: 1080 };
	const out = { width: 1280, height: 720 };
	const rect = { x: 0.2, y: 0.1, w: 0.6, h: 0.6 };

	it('matches cameraTransform identically when parallax === 1 and no previewOffset', () => {
		expect(layerCameraTransform(rect, scene, out, 1)).toEqual(
			cameraTransform(rect, scene.width, scene.height, out.width, out.height)
		);
		expect(layerCameraTransform(rect, scene, out, 1, { x: 0, y: 0 })).toEqual(
			cameraTransform(rect, scene.width, scene.height, out.width, out.height)
		);
	});

	it('pins layer to neutral full-frame when parallax === 0', () => {
		const t = layerCameraTransform(rect, scene, out, 0, { x: 0.25, y: -0.25 });
		expect(t).toEqual({
			scaleX: out.width / scene.width,
			scaleY: out.height / scene.height,
			x: 0,
			y: 0
		});
	});

	it('scales pan and zoom proportionally for background (<1) and foreground (>1) layers', () => {
		const bg = layerCameraTransform(rect, scene, out, 0.3);
		const mid = layerCameraTransform(rect, scene, out, 1);
		const fg = layerCameraTransform(rect, scene, out, 1.5);
		expect(bg.scaleX).toBeGreaterThan(out.width / scene.width);
		expect(bg.scaleX).toBeLessThan(mid.scaleX);
		expect(fg.scaleX).toBeGreaterThan(mid.scaleX);
	});

	it('applies previewOffset scaled by parallax', () => {
		const full = { x: 0, y: 0, w: 1, h: 1 };
		const bg = layerCameraTransform(full, scene, out, 0.5, { x: 0.1, y: -0.05 });
		const fg = layerCameraTransform(full, scene, out, 1.5, { x: 0.1, y: -0.05 });
		expect(bg.x).toBeCloseTo(-0.05 * out.width, 6);
		expect(bg.y).toBeCloseTo(0.025 * out.height, 6);
		expect(fg.x).toBeCloseTo(-0.15 * out.width, 6);
		expect(fg.y).toBeCloseTo(0.075 * out.height, 6);
	});
});

describe('SVG_LAYERED_LIMITS, parseSvgXml, and decomposeSvg', () => {
	it('exports SVG_LAYERED_LIMITS with 32 MiB maxBytes and 16 MiB maxAttributeLength', () => {
		expect(SVG_LAYERED_LIMITS.maxBytes).toBe(32 * 1024 * 1024);
		expect(SVG_LAYERED_LIMITS.maxAttributeLength).toBe(16 * 1024 * 1024);
		expect(SVG_LAYERED_LIMITS.maxElements).toBe(SVG_LIMITS.maxElements);
	});

	it('parseSvgXml and importSvg accept custom limits', async () => {
		const bigAttr = 'a'.repeat(1200);
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><g id="${bigAttr}"><rect width="10" height="10" fill="#ff0000"/></g></svg>`;
		expect(() => parseSvgXml(svg, { maxAttributeLength: 500 })).toThrow();
		expect(parseSvgXml(svg, { maxAttributeLength: 2000 }).name).toBe('svg');
		const imported = await importSvg(svg, { limits: SVG_LAYERED_LIMITS });
		expect(imported.asset.kind).toBe('svg');
	});

	it('decomposes <g>, <image>, <text>/<tspan>, <path>, and shapes into native nodes and falls back only for unsupported subtrees', () => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
			<defs>
				<linearGradient id="grad1"><stop offset="0%" stop-color="#ff0000"/><stop offset="100%" stop-color="#0000ff"/></linearGradient>
				<filter id="blur1"><feGaussianBlur stdDeviation="4"/></filter>
			</defs>
			<g id="background" opacity="0.9">
				<image id="hero-img" x="0" y="0" width="1200" height="800" href="${TINY_PNG_DATA_URL}"/>
			</g>
			<g id="vectors">
				<rect id="card" x="40" y="50" width="300" height="200" rx="12" fill="#ffffff" stroke="#222222" stroke-width="2"/>
				<circle id="dot" cx="100" cy="100" r="25" fill="#ff5500"/>
				<ellipse id="oval" cx="200" cy="100" rx="40" ry="20" fill="#00aa88"/>
				<polygon id="tri" points="10,10 60,10 35,50" fill="#334455"/>
				<path id="curve" d="M 0 0 L 100 100 Z" fill="none" stroke="#112233" stroke-width="3"/>
				<rect id="grad-box" x="400" y="50" width="100" height="100" fill="url(#grad1)"/>
				<g id="filtered-group" filter="url(#blur1)"><rect x="10" y="10" width="50" height="50" fill="#00ff00"/></g>
			</g>
			<g id="typography">
				<text id="headline" x="600" y="120" font-family="Inter, sans-serif" font-size="48" font-weight="bold" fill="#111111" text-anchor="middle">Hello <tspan fill="#ff0000" font-weight="400">World</tspan></text>
			</g>
		</svg>`;

		const res1 = decomposeSvg(svg, { idPrefix: 'nb3' });
		const res2 = decomposeSvg(svg, { idPrefix: 'nb3' });
		// Deterministic output
		expect(res1.layers).toEqual(res2.layers);
		expect(res1.assets).toEqual(res2.assets);
		expect(res1.width).toBe(1200);
		expect(res1.height).toBe(800);
		expect(res1.layers.map((l) => l.name)).toEqual(['background', 'vectors', 'typography']);

		// Layer 0: extracted raster <image>
		const bgLayer = res1.layers[0]!;
		expect(bgLayer.opacity).toBe(0.9);
		expect(bgLayer.children).toHaveLength(1);
		const imgNode = bgLayer.children[0] as ImageNode;
		expect(imgNode.type).toBe('image');
		expect(imgNode.width).toBe(1200);
		expect(imgNode.height).toBe(800);
		const imgAssetId = imgNode.assetId as string;
		expect(res1.assets[imgAssetId]?.kind).toBe('image');
		expect(res1.assets[imgAssetId]?.mime).toBe('image/png');
		expect(res1.binaryPayloads[imgAssetId]).toEqual(TINY_PNG_BYTES);

		// Layer 1: native shapes + path + 2 isolated SvgNode fallbacks (linearGradient + filter)
		const vecLayer = res1.layers[1]!;
		expect(vecLayer.children.map((n) => n.type)).toEqual([
			'shape',
			'shape',
			'shape',
			'shape',
			'path',
			'svg',
			'svg'
		]);
		const rectNode = vecLayer.children[0] as ShapeNode;
		expect(rectNode.shape).toBe('rect');
		expect(rectNode.cornerRadius).toBe(12);
		const circleNode = vecLayer.children[1] as ShapeNode;
		expect(circleNode.shape).toBe('ellipse');
		expect(circleNode.width).toBe(50);
		const polyNode = vecLayer.children[3] as ShapeNode;
		expect(polyNode.shape).toBe('polygon');
		expect(polyNode.points).toBe(3);
		const pathNode = vecLayer.children[4] as PathNode;
		expect(pathNode.d).toBe('M 0 0 L 100 100 Z');
		const fallbackGrad = vecLayer.children[5] as SvgNode;
		expect(fallbackGrad.type).toBe('svg');
		expect(res1.assets[fallbackGrad.assetId]?.kind).toBe('svg');
		expect(res1.warnings.filter((w) => w.code === 'fallback_svg')).toHaveLength(2);

		// Layer 2: editable TextNode preserving fontFamily, fontSize, fontWeight, fill, textAnchor, and tspan runs
		const textLayer = res1.layers[2]!;
		const textNode = textLayer.children[0] as TextNode;
		expect(textNode.type).toBe('text');
		expect(textNode.text).toBe('Hello World');
		expect(textNode.base.fontFamily).toBe('Inter');
		expect(textNode.base.fontSize).toBe(48);
		expect(textNode.base.fontWeight).toBe(700);
		expect(textNode.base.fill).toBe('#111111');
		expect(textNode.paragraph.align).toBe('center');
		expect(textNode.runs).toHaveLength(1);
		expect(textNode.runs[0]?.style.fill).toBe('#ff0000');
		expect(textNode.runs[0]?.style.fontWeight).toBe(400);

		// Verify decomposed result inserts cleanly into a store and validates with parseDocument!
		const store = createStore(makeDoc());
		addAssetsAndLayers(store, 's1', { assets: res1.assets, layers: res1.layers });
		const parsed = parseDocument(store.get());
		expect(parsed.ok).toBe(true);
	});
});

describe('BUNDLE_LIMITS', () => {
	it('raises limits to cover all 14 Nano Banana 3 8K ratios and 512 MiB bundles', () => {
		expect(BUNDLE_LIMITS.maxAssetSide).toBe(24_576);
		expect(BUNDLE_LIMITS.maxAssetPixels).toBe(70_000_000);
		expect(BUNDLE_LIMITS.maxExpandedBytes).toBe(512 * 1024 * 1024);
	});
});

describe('new atomic store commands', () => {
	it('addLayer and updateLayer support parallax and meta', () => {
		const store = createStore(makeDoc());
		const id = addLayer(store, 's1', { name: 'FG', parallax: 1.4, meta: { depth: 'fg' } });
		expect(store.get().scenes[0]!.layers.find((l) => l.id === id)?.parallax).toBe(1.4);
		expect(store.get().scenes[0]!.layers.find((l) => l.id === id)?.meta).toEqual({ depth: 'fg' });

		updateLayer(store, id, { parallax: 0.4, meta: { depth: 'bg' } });
		expect(store.get().scenes[0]!.layers.find((l) => l.id === id)?.parallax).toBe(0.4);
		expect(store.get().scenes[0]!.layers.find((l) => l.id === id)?.meta).toEqual({ depth: 'bg' });

		expect(() => updateLayer(store, id, { parallax: 5 })).toThrow(CommandError);
	});

	it('addAssetsAndLayers registers assets and layers in one undoable transaction', () => {
		const store = createStore(makeDoc());
		const newAsset: AssetRef = {
			id: 'img-bg',
			kind: 'image',
			src: TINY_PNG_DATA_URL,
			mime: 'image/png',
			width: 1920,
			height: 1080
		};
		const newLayer: Partial<Layer> = {
			name: 'AI BG',
			parallax: 0.3,
			children: [
				{
					id: 'n-bg',
					type: 'image',
					visible: true,
					locked: false,
					transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
					opacity: 1,
					assetId: 'img-bg',
					width: 1920,
					height: 1080,
					fit: 'fill'
				}
			]
		};
		const res = addAssetsAndLayers(store, 's1', { assets: [newAsset], layers: [newLayer], label: 'ai-decompose' });
		expect(res.assetIds).toEqual(['img-bg']);
		expect(res.layerIds).toHaveLength(1);
		expect(store.get().assets['img-bg']).toBeDefined();
		expect(store.get().scenes[0]!.layers).toHaveLength(2);
		expect(parseDocument(store.get()).ok).toBe(true);

		store.undo();
		expect(store.get().assets['img-bg']).toBeUndefined();
		expect(store.get().scenes[0]!.layers).toHaveLength(1);
	});

	it('replaceAsset updates asset fields atomically and supports undo', () => {
		const store = createStore(makeDoc());
		replaceAsset(store, 'img-1', { width: 4096, height: 4096, meta: { upscaled: true } }, 'upscale-asset');
		expect(store.get().assets['img-1']?.width).toBe(4096);
		expect(store.get().assets['img-1']?.meta).toEqual({ upscaled: true });
		store.undo();
		expect(store.get().assets['img-1']?.width).toBe(100);
		expect(store.get().assets['img-1']?.meta).toBeUndefined();
		expect(() => replaceAsset(store, 'missing', { width: 10 })).toThrow(CommandError);
	});

	it('swapNodeAsset swaps asset in-place while preserving transform/crop and merging meta', () => {
		const store = createStore(makeDoc());
		const upscaled: AssetRef = {
			id: 'img-1-4k',
			kind: 'image',
			src: TINY_PNG_DATA_URL,
			mime: 'image/png',
			width: 4096,
			height: 3072
		};
		const returnedId = swapNodeAsset(store, 's1', 'n1', {
			newAsset: upscaled,
			meta: { upscaledFrom: 'img-1' },
			label: 'upscale-node'
		});
		expect(returnedId).toBe('img-1-4k');
		const node = store.get().scenes[0]!.layers[0]!.children[0] as ImageNode;
		expect(node.assetId).toBe('img-1-4k');
		expect(node.transform.x).toBe(120);
		expect(node.crop).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
		expect(node.meta).toEqual({ upscaledFrom: 'img-1' });
		expect(store.get().assets['img-1-4k']).toBeDefined();

		store.undo();
		const restored = store.get().scenes[0]!.layers[0]!.children[0] as ImageNode;
		expect(restored.assetId).toBe('img-1');
		expect(store.get().assets['img-1-4k']).toBeUndefined();

		// Wrong asset kind fails
		expect(() =>
			swapNodeAsset(store, 's1', 'n1', {
				newAsset: { id: 'a-svg', kind: 'svg', src: 'data:image/svg+xml;base64,AA==', mime: 'image/svg+xml' }
			})
		).toThrow(CommandError);
	});

	it('updateLayerMeta, updateNodeMeta, and updateDocumentMeta merge, delete keys, and undo cleanly', () => {
		const store = createStore(makeDoc());

		updateLayerMeta(store, 's1', 'l1', { a: 1, b: 2 });
		expect(store.get().scenes[0]!.layers[0]!.meta).toEqual({ a: 1, b: 2 });
		updateLayerMeta(store, 's1', 'l1', { b: undefined, c: 3 });
		expect(store.get().scenes[0]!.layers[0]!.meta).toEqual({ a: 1, c: 3 });
		updateLayerMeta(store, 's1', 'l1', undefined);
		expect(store.get().scenes[0]!.layers[0]!.meta).toBeUndefined();
		store.undo();
		expect(store.get().scenes[0]!.layers[0]!.meta).toEqual({ a: 1, c: 3 });

		updateNodeMeta(store, 's1', 'n1', { prompt: 'castle' });
		expect(store.get().scenes[0]!.layers[0]!.children[0]!.meta).toEqual({ prompt: 'castle' });
		store.undo();
		expect(store.get().scenes[0]!.layers[0]!.children[0]!.meta).toBeUndefined();

		updateDocumentMeta(store, { aiSessionId: 'sess-1', turns: 2 });
		expect(store.get().meta).toEqual({ aiSessionId: 'sess-1', turns: 2 });
		updateDocumentMeta(store, { turns: undefined });
		expect(store.get().meta).toEqual({ aiSessionId: 'sess-1' });
		store.undo();
		expect(store.get().meta).toEqual({ aiSessionId: 'sess-1', turns: 2 });
	});
});
