import { addImportedSvg, classifySvg, createStore, importSvg, removeNodes, sanitizeSvg, setSvgColor, withSvgPixelSize, type AssetRef, type SvgNode } from '@canvasforge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SVG_MAX_RASTER_SIDE } from '../src/index.js';
import { cleanup, doc, expectPixel, identity, makeRenderer, memoryAssets, px, scene, utf8, type RGBA } from './helpers.js';

// CF-206: SVG import, sanitising, vector/texture drawing and recolour, as pixels.

afterEach(cleanup);

const NS = 'xmlns="http://www.w3.org/2000/svg"';

function svgNode(id: string, assetId: string, mode: SvgNode['mode'], extra: Partial<SvgNode> = {}): SvgNode {
	return { id, type: 'svg', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, mode, width: 32, height: 32, ...extra };
}

function svgAsset(id: string): AssetRef {
	return { id, kind: 'svg', src: `asset:${id}`, mime: 'image/svg+xml' };
}

/** Rasterise markup with the browser at `width` x `height` (the renderer's texture path). */
async function rasterize(xml: string, width: number, height: number): Promise<Uint8ClampedArray> {
	const url = URL.createObjectURL(new Blob([withSvgPixelSize(xml, width, height)], { type: 'image/svg+xml' }));
	try {
		const image = new Image(width, height);
		image.src = url;
		await image.decode();
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
		context.drawImage(image, 0, 0, width, height);
		return context.getImageData(0, 0, width, height).data;
	} finally {
		URL.revokeObjectURL(url);
	}
}

describe('sanitised SVGs render like the originals (benign corpus)', () => {
	const corpus: [string, string][] = [
		['flat icon', `<svg ${NS} viewBox="0 0 24 24"><path d="M3 3h18v18H3z" fill="#3446c7"/><circle cx="12" cy="12" r="5" fill="#fff" stroke="#000" stroke-width="2"/></svg>`],
		[
			'gradients in defs and groups',
			`<svg ${NS} viewBox="0 0 24 24"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#ffd166"/></linearGradient>` +
				`<radialGradient id="r"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#06d6a0" stop-opacity=".5"/></radialGradient></defs>` +
				`<g opacity=".9"><rect width="24" height="24" rx="4" fill="url(#g)"/><circle cx="12" cy="12" r="8" fill="url(#r)"/></g></svg>`
		],
		[
			'defs/use with xlink:href, transforms and a style sheet',
			`<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" width="24" height="24"><style>.s{fill:#ef476f}</style><defs><path id="p" d="M2 2L12 2L7 10Z"/></defs>` +
				`<use xlink:href="#p" class="s"/><use xlink:href="#p" transform="translate(10 12)" fill="#118ab2"/><!-- note --></svg>`
		]
	];

	it.each(corpus)('%s', async (_name, xml) => {
		const clean = sanitizeSvg(xml);
		expect(clean).not.toBe(''); // sanity
		const [before, after] = await Promise.all([rasterize(xml, 48, 48), rasterize(clean, 48, 48)]);
		expect(after).toEqual(before);
		// Not blank: the comparison means something.
		expect(before.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
	});
});

describe('svg nodes: modes and recolour', () => {
	// Left half red, right half blue, in a 2 x 2 viewBox.
	const halves = `<svg ${NS} viewBox="0 0 2 2"><rect width="1" height="2" fill="#ff0000"/><rect x="1" width="1" height="2" fill="rgb(0 0 255)"/></svg>`;
	// The same, needing texture mode (a transform), with a translucent left half.
	const halvesTexture = `<svg ${NS} viewBox="0 0 2 2"><g transform="translate(0 0)"><rect width="1" height="2" fill="#ff000080"/><rect x="1" width="1" height="2" fill="blue"/></g></svg>`;

	async function draw(mode: SvgNode['mode'], xml: string, recolor?: Record<string, string>): Promise<Awaited<ReturnType<Awaited<ReturnType<typeof makeRenderer>>['readPixels']>>> {
		const renderer = await makeRenderer({ assets: memoryAssets({ art: utf8(xml) }) });
		renderer.setDocument(
			doc([scene('s', [svgNode('n', 'art', mode, { width: 64, height: 64, ...(recolor ? { recolor } : {}) })], { background: '#000000' })], { assets: { art: svgAsset('art') } })
		);
		await renderer.renderAt(0);
		expect(renderer.getErrors()).toEqual([]);
		return renderer.readPixels();
	}

	it('vector mode draws and recolours; a translucent target falls back to texture', async () => {
		const plain = await draw('vector', halves);
		expectPixel(plain, 16, 32, [255, 0, 0, 255]);
		expectPixel(plain, 48, 32, [0, 0, 255, 255]);
		const opaque = await draw('vector', halves, { '#ff0000': '#00ff00', '#0000ff': '#ffff00' });
		expectPixel(opaque, 16, 32, [0, 255, 0, 255]);
		expectPixel(opaque, 48, 32, [255, 255, 0, 255]);
		// Pixi's vector parser drops alpha, so this recolour is drawn as a texture (one warning).
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const recoloured = await draw('vector', halves, { '#ff0000': '#00ff00', '#0000ff': '#ffff0080' });
			expectPixel(recoloured, 16, 32, [0, 255, 0, 255]);
			// 50 % yellow over the black background.
			expectPixel(recoloured, 48, 32, [128, 128, 0, 255], 3);
			expect(warn.mock.calls.some((call) => String(call[0]).includes('translucent colour'))).toBe(true);
		} finally {
			warn.mockRestore();
		}
	});

	it('texture mode draws and recolours the same way', async () => {
		const plain = await draw('texture', halvesTexture);
		expectPixel(plain, 16, 32, [128, 0, 0, 255], 3);
		expectPixel(plain, 48, 32, [0, 0, 255, 255]);
		// The translucent red keeps its alpha under an opaque target.
		const recoloured = await draw('texture', halvesTexture, { '#ff000080': '#ffffff', '#0000ff': '#00ff00' });
		expectPixel(recoloured, 16, 32, [128, 128, 128, 255], 3);
		expectPixel(recoloured, 48, 32, [0, 255, 0, 255]);
	});

	it('a vector node whose SVG needs texture mode falls back to texture and warns once', async () => {
		// Pixi ignores transform: drawn as vectors the square would sit at the left.
		const shifted = `<svg ${NS} viewBox="0 0 2 2"><g transform="translate(1 0)"><rect width="1" height="2" fill="#00ff00"/></g></svg>`;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const renderer = await makeRenderer({ assets: memoryAssets({ shifted: utf8(shifted) }) });
			const document = doc([scene('s', [svgNode('n', 'shifted', 'vector', { width: 64, height: 64 })])], { assets: { shifted: svgAsset('shifted') } });
			renderer.setDocument(document);
			await renderer.renderAt(0);
			renderer.setDocument(structuredClone(document));
			await renderer.renderAt(0);
			const pixels = await renderer.readPixels();
			expectPixel(pixels, 16, 32, [0, 0, 0, 255]);
			expectPixel(pixels, 48, 32, [0, 255, 0, 255]);
			const fallbacks = warn.mock.calls.filter((call) => String(call[0]).includes('drawn as a texture'));
			expect(fallbacks).toHaveLength(1);
			expect(String(fallbacks[0]![0])).toContain('transform');
		} finally {
			warn.mockRestore();
		}
	});

	it('texture mode is crisp at resolution 2 (rasterised at node size x resolution)', async () => {
		// Half-pixel stripes: at resolution 2 every device pixel is one stripe.
		const stripes = `<svg ${NS} viewBox="0 0 32 32"><text>t</text>${Array.from({ length: 32 }, (_, i) => `<rect x="${i}" width="0.5" height="32" fill="#ffffff"/>`).join('')}</svg>`;
		const renderer = await makeRenderer({ width: 32, height: 32, resolution: 2, assets: memoryAssets({ s: utf8(stripes) }) });
		renderer.setDocument(doc([scene('s', [svgNode('n', 's', 'texture')], { background: '#000000' })], { width: 32, height: 32, assets: { s: svgAsset('s') } }));
		await renderer.renderAt(0);
		const pixels = await renderer.readPixels();
		expect(pixels.width).toBe(64);
		for (const x of [10, 11, 40, 41]) expectPixel(pixels, x, 20, x % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255], 8);
	});

	it('caps the raster at 4096 px per side, keeping the aspect', async () => {
		const wide = `<svg ${NS} viewBox="0 0 4 1"><text>t</text><rect width="4" height="1" fill="#ff8000"/></svg>`;
		const renderer = await makeRenderer({ width: 64, height: 64, resolution: 2, assets: memoryAssets({ w: utf8(wide) }) });
		renderer.setDocument(doc([scene('s', [svgNode('n', 'w', 'texture', { width: 3000, height: 750 })])], { assets: { w: svgAsset('w') } }));
		await renderer.renderAt(0);
		const display = renderer.nodeDisplay('n')!;
		const sprite = display.children.find((child) => 'texture' in child) as unknown as { texture: { source: { pixelWidth: number; pixelHeight: number } }; width: number };
		expect([sprite.texture.source.pixelWidth, sprite.texture.source.pixelHeight]).toEqual([SVG_MAX_RASTER_SIDE, SVG_MAX_RASTER_SIDE / 4]);
		expect(sprite.width).toBe(3000);
		const pixels = await renderer.readPixels();
		expectPixel(pixels, 10, 10, [255, 128, 0, 255]);
	});
});

describe('vector mode draws what the browser draws', () => {
	type Pixels = Awaited<ReturnType<Awaited<ReturnType<typeof makeRenderer>>['readPixels']>>;

	/** Draw `xml` as a 64 x 64 node on blue in `mode`; console warnings (the vector fallback) are muted. */
	async function drawOnBlue(xml: string, mode: SvgNode['mode']): Promise<Pixels> {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const renderer = await makeRenderer({ assets: memoryAssets({ art: utf8(xml) }) });
			renderer.setDocument(doc([scene('s', [svgNode('n', 'art', mode, { width: 64, height: 64 })], { background: '#0000ff' })], { assets: { art: svgAsset('art') } }));
			await renderer.renderAt(0);
			expect(renderer.getErrors()).toEqual([]);
			return await renderer.readPixels();
		} finally {
			warn.mockRestore();
		}
	}

	const box = (body: string) => `<svg ${NS} viewBox="0 0 2 2">${body}</svg>`;

	// Each of these used to classify as vector, and Pixi drew it differently from the browser.
	const mismatches: [string, string][] = [
		['px geometry (Pixi reads NaN)', box('<rect width="2px" height="2px" fill="#ff0000"/>')],
		['fill none under a filled group', box('<g fill="#ff0000"><rect width="2" height="2" fill="none" stroke="#00ff00" stroke-width="0.1"/></g>')],
		['opacity with fill-opacity', box('<rect width="2" height="2" fill="#ffffff" fill-opacity="0.5" opacity="0.5"/>')],
		['group opacity', box('<g opacity="0.5"><rect width="2" height="2" fill="#ff0000"/></g>')],
		['nested opacity', box('<g opacity=".5" fill="#ff0000"><rect width="2" height="2" opacity=".5"/></g>')],
		['stroke-only group (SVG fills black)', box('<g stroke="#ff0000" stroke-width="0.1"><rect width="2" height="2"/></g>')],
		['group fill-opacity', box('<g fill-opacity=".5"><rect width="2" height="2" fill="#ffffff"/></g>')]
	];

	it.each(mismatches)('%s: classifies as texture, so a vector node matches the browser', async (_name, xml) => {
		const clean = sanitizeSvg(xml);
		expect(classifySvg(clean)).toBe('texture');
		const [asVector, asTexture] = [await drawOnBlue(clean, 'vector'), await drawOnBlue(clean, 'texture')];
		expect(px(asVector, 32, 32)).toEqual(px(asTexture, 32, 32));
	});

	// Markup that classifies as vector: Pixi's drawing must match the browser raster inside each shape.
	const parity: [string, string, [number, number][]][] = [
		['flat shapes', box('<rect width="1" height="2" fill="#ff0000"/><circle cx="1.5" cy="1" r="0.4" fill="#00ff00" stroke="#ffffff" stroke-width="0.1"/>'), [[16, 32], [48, 32], [48, 8]]],
		['inherited group paint', box('<g fill="#ff8000" stroke="#ffffff" stroke-width="0.2"><rect x="0.5" y="0.5" width="1" height="1"/></g>'), [[32, 32], [8, 8]]],
		['outline with fill none', box('<path d="M0.25 0.25H1.75V1.75H0.25Z" fill="none" stroke="#ffff00" stroke-width="0.2"/>'), [[32, 32], [8, 32]]],
		['shape opacity on its own fill', box('<rect width="2" height="2" fill="#ffffff" opacity="0.5"/>'), [[32, 32]]],
		['fill-opacity of a filled group, child refills', box('<g fill="#ff0000" fill-opacity=".5"><rect width="2" height="2" fill="#00ff00"/></g>'), [[32, 32]]],
		// SVG's default stop-color is black; Pixi threw on a stop without one.
		['gradient stop without stop-color', box('<defs><linearGradient id="g"><stop offset="0"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs><rect width="2" height="2" fill="url(#g)"/>'), [[4, 32], [60, 32]]]
	];

	it.each(parity)('%s', async (_name, xml, points) => {
		const clean = sanitizeSvg(xml);
		expect(classifySvg(clean)).toBe('vector');
		const [asVector, asTexture] = [await drawOnBlue(clean, 'vector'), await drawOnBlue(clean, 'texture')];
		for (const [x, y] of points) expectPixel(asVector, x, y, px(asTexture, x, y), 12);
	});

	it('clips vector content to the node box (preserveAspectRatio slice, content past the viewBox)', async () => {
		const sliced = sanitizeSvg(`<svg ${NS} viewBox="0 0 4 2" preserveAspectRatio="xMidYMid slice"><rect width="4" height="2" fill="#ff0000"/></svg>`);
		const bleeding = sanitizeSvg(`<svg ${NS} viewBox="0 0 2 2"><rect x="-1" y="0" width="4" height="2" fill="#00ff00"/></svg>`);
		expect([classifySvg(sliced), classifySvg(bleeding)]).toEqual(['vector', 'vector']);
		for (const [xml, inside] of [
			[sliced, [255, 0, 0, 255]],
			[bleeding, [0, 255, 0, 255]]
		] as [string, RGBA][]) {
			for (const mode of ['vector', 'texture'] as const) {
				const renderer = await makeRenderer({ assets: memoryAssets({ art: utf8(xml) }) });
				renderer.setDocument(
					doc([scene('s', [svgNode('n', 'art', mode, { transform: { ...identity, x: 16, y: 16 } })], { background: '#000000' })], { assets: { art: svgAsset('art') } })
				);
				await renderer.renderAt(0);
				const pixels = await renderer.readPixels();
				expectPixel(pixels, 32, 32, inside);
				// Left of and below the 32 x 32 node at (16, 16): nothing.
				expectPixel(pixels, 8, 32, [0, 0, 0, 255]);
				expectPixel(pixels, 56, 32, [0, 0, 0, 255]);
			}
		}
	});
});

describe('import / delete lifecycle', () => {
	it('recolouring a texture-mode SVG step by step keeps one raster alive', async () => {
		const imported = await importSvg(`<svg ${NS} viewBox="0 0 8 8"><text>t</text><rect width="8" height="8" fill="#ff0000"/></svg>`, { nodeId: 'tex' });
		expect(imported.node.mode).toBe('texture');
		const store = createStore(doc([scene('s', [])]));
		const renderer = await makeRenderer({ assets: { loadBytes: async () => utf8(imported.xml) } });
		renderer.setDocument(store.get());
		store.subscribe((next, patches) => renderer.applyPatches(next, patches));
		addImportedSvg(store, { sceneId: 's', layerId: 's-layer' }, imported);
		await renderer.renderAt(0);
		await renderer.whenReady();
		const live: number[] = [];
		// One step per colour-picker input event.
		for (let step = 0; step < 20; step++) {
			setSvgColor(store, 'tex', '#ff0000', `#00${(step * 12).toString(16).padStart(2, '0')}00`);
			await renderer.renderAt(0);
			await renderer.whenReady();
			await renderer.renderAt(0);
			live.push(renderer.stats().texturesLive);
		}
		expect(renderer.getErrors()).toEqual([]);
		expect(new Set(live)).toEqual(new Set([1]));
		expectPixel(await renderer.readPixels(), 4, 4, [0, 228, 0, 255], 2);
	});

	it('importing and deleting SVGs 100 times keeps managed textures flat', async () => {
		const variants = await Promise.all(
			[0, 1, 2].map((i) =>
				importSvg(`<svg ${NS} viewBox="0 0 8 8"><text>${i}</text><rect width="8" height="8" fill="#${['ff0000', '00ff00', '0000ff'][i]}"/></svg>`, { nodeId: `tex-${i}` })
			)
		);
		const vector = await importSvg(`<svg ${NS} viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="#ffffff"/></svg>`, { nodeId: 'vec' });
		const store = createStore(doc([scene('s', [])]));
		const bytes = new Map<string, Uint8Array>();
		for (const item of [...variants, vector]) bytes.set(item.asset.id, utf8(item.xml));
		const renderer = await makeRenderer({ assets: { loadBytes: async (asset) => bytes.get(asset.id)! } });
		renderer.setDocument(store.get());
		store.subscribe((next, patches) => renderer.applyPatches(next, patches));
		const parent = { sceneId: 's', layerId: 's-layer' };
		const counts: number[] = [];
		for (let i = 0; i < 100; i++) {
			const pick = variants[i % 3]!;
			addImportedSvg(store, parent, { ...pick, node: { ...pick.node, id: `t${i}`, width: 16 + (i % 5), height: 16 } });
			addImportedSvg(store, parent, { ...vector, node: { ...vector.node, id: `v${i}` } });
			await renderer.renderAt(0);
			await renderer.whenReady();
			removeNodes(store, [`t${i}`, `v${i}`]);
			await renderer.renderAt(0);
			counts.push(renderer.stats().managedTextures);
		}
		expect(renderer.getErrors()).toEqual([]);
		expect(counts[99]).toBe(counts[9]);
		expect(renderer.stats().texturesLive).toBe(0);
		const last = px(await renderer.readPixels(), 4, 4);
		expect(last).toEqual([0, 0, 0, 255] satisfies RGBA);
	}, 60_000);
});
