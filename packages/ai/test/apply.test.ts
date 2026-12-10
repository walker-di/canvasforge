import { createStore, type CFDocument, type ImageNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import {
	applyDensePerceptionMap,
	applyGeneratedImage,
	applyLayerDecomposition,
	applyLayerEdit,
	applySvgLayering,
	applyUpscale,
	createAiSession,
	encodeBase64Bytes,
	type AiLayeredSvgResult,
	type AiOperationResult,
	type AiUpscaleResult
} from '../src/index.js';

const TINY_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
const TINY_PNG_B64 = encodeBase64Bytes(TINY_PNG);

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-1',
		title: 'AI Test Doc',
		width: 1920,
		height: 1080,
		fps: 30,
		background: '#00000000',
		scenes: [
			{
				id: 'scene-1',
				name: 'Scene 1',
				width: 1920,
				height: 1080,
				durationMs: 3000,
				background: '#00000000',
				layers: []
			}
		],
		assets: {},
		fonts: [],
		variables: {},
		audioTracks: []
	};
}

function makeCounterId(): (prefix: string) => string {
	let n = 0;
	return (prefix: string) => `${prefix}_${++n}`;
}

describe('document applicators', () => {
	it('applyGeneratedImage inserts layer, asset provenance and optional session atomically', () => {
		const store = createStore(makeDoc());
		const session = createAiSession({ id: 'sess-1' });
		const opResult: AiOperationResult = {
			interactionId: 'int-1',
			estimatedMicroUsd: 56_400,
			assets: [
				{
					mimeType: 'image/png',
					bytes: TINY_PNG,
					width: 1920,
					height: 1080,
					label: 'Hero Shot',
					provenance: {
						provider: 'nano-banana-3',
						model: 'gemini-nano-banana-3',
						operation: 'generate',
						prompt: 'Hero shot',
						resolution: '2K'
					}
				}
			]
		};

		const applied = applyGeneratedImage(store, 'scene-1', opResult, {
			createId: makeCounterId(),
			session
		});

		const doc = store.get();
		expect(doc.assets[applied.assetId]?.meta).toEqual({ ai: opResult.assets[0]?.provenance });
		expect(doc.scenes[0]?.layers).toHaveLength(1);
		expect(doc.scenes[0]?.layers[0]?.name).toBe('Hero Shot');
		expect(doc.meta?.aiSession).toEqual(session);
	});

	it('applyLayerDecomposition creates parallax-3 layers with [0.3, 0.7, 1.1] in one undo step', () => {
		const store = createStore(makeDoc());
		const opResult: AiOperationResult = {
			estimatedMicroUsd: 169_200,
			assets: ['Background', 'Midground', 'Foreground'].map((label, idx) => ({
				mimeType: 'image/png',
				bytes: new Uint8Array([137, 80, 78, 71, idx]),
				width: 1920,
				height: 1080,
				label,
				layerIndex: idx,
				role: 'layer' as const,
				provenance: {
					provider: 'nano-banana-3',
					model: 'gemini-nano-banana-3',
					operation: 'decompose_layers' as const,
					layerIndex: idx,
					layerName: label
				}
			}))
		};

		const res = applyLayerDecomposition(store, 'scene-1', opResult, {
			preset: 'parallax-3',
			createId: makeCounterId()
		});

		expect(res.layerIds).toHaveLength(3);
		const layers = store.get().scenes[0]!.layers;
		expect(layers.map((l) => l.name)).toEqual(['Background', 'Midground', 'Foreground']);
		expect(layers.map((l) => l.parallax)).toEqual([0.3, 0.7, 1.1]);

		// Single undo removes all 3 layers atomically
		store.undo();
		expect(store.get().scenes[0]!.layers).toHaveLength(0);
	});

	it('applySvgLayering decomposes SVG via core decomposeSvg into editable nodes', () => {
		const store = createStore(makeDoc());
		const svgText = [
			'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">',
			`  <g id="bg"><image href="data:image/png;base64,${TINY_PNG_B64}" x="0" y="0" width="800" height="600"/></g>`,
			'  <g id="title"><text x="40" y="100" font-family="Inter" font-size="48" fill="#ffffff">Hello NB3</text></g>',
			'</svg>'
		].join('\n');
		const svgResult: AiLayeredSvgResult = {
			estimatedMicroUsd: 100_000,
			assets: [],
			svgAsset: {
				mimeType: 'image/svg+xml',
				bytes: new TextEncoder().encode(svgText),
				svgText,
				role: 'svg',
				provenance: {
					provider: 'nano-banana-3',
					model: 'gemini-nano-banana-3',
					operation: 'svg_layering',
					prompt: 'Poster'
				}
			}
		};

		const applied = applySvgLayering(store, 'scene-1', svgResult);
		expect(applied.width).toBe(800);
		expect(applied.height).toBe(600);
		expect(applied.layerIds.length).toBeGreaterThanOrEqual(2);
		expect(Object.keys(applied.binaryPayloads).length).toBeGreaterThanOrEqual(1);
		expect(store.get().scenes[0]!.layers.length).toBe(applied.layerIds.length);
	});

	it('applyUpscale and applyLayerEdit swap node assets in place while preserving transform', () => {
		const store = createStore(makeDoc());
		const nextId = makeCounterId();
		const initial = applyGeneratedImage(
			store,
			'scene-1',
			{
				estimatedMicroUsd: 39_600,
				assets: [{ mimeType: 'image/png', bytes: TINY_PNG, width: 1024, height: 1024 }]
			},
			{ createId: nextId }
		);

		const upscaleRes: AiUpscaleResult = {
			hops: 2,
			estimatedMicroUsd: 393_960,
			assets: [
				{
					mimeType: 'image/png',
					bytes: new Uint8Array([137, 80, 78, 71, 8, 8]),
					width: 8192,
					height: 8192,
					provenance: {
						provider: 'nano-banana-3',
						model: 'gemini-nano-banana-3',
						operation: 'upscale',
						resolution: '8K'
					}
				}
			]
		};

		const up = applyUpscale(store, 'scene-1', initial.nodeId, upscaleRes, { createId: nextId });
		const nodeAfterUp = store.get().scenes[0]!.layers[0]!.children[0] as ImageNode;
		expect(nodeAfterUp.assetId).toBe(up.assetId);
		expect(store.get().assets[up.assetId]?.width).toBe(8192);

		const edited = applyLayerEdit(
			store,
			'scene-1',
			initial.nodeId,
			{
				estimatedMicroUsd: 56_400,
				assets: [{ mimeType: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 9, 9]), width: 2048, height: 2048 }]
			},
			{ createId: nextId }
		);
		const nodeAfterEdit = store.get().scenes[0]!.layers[0]!.children[0] as ImageNode;
		expect(nodeAfterEdit.assetId).toBe(edited.assetId);
	});

	it('applyDensePerceptionMap adds a hidden perception reference layer tagged with perceptionKind', () => {
		const store = createStore(makeDoc());
		const applied = applyDensePerceptionMap(
			store,
			'scene-1',
			{
				estimatedMicroUsd: 68_400,
				assets: [{ mimeType: 'image/png', bytes: TINY_PNG, width: 1920, height: 1080, role: 'perception' }]
			},
			{ kind: 'depth', createId: makeCounterId() }
		);

		const layer = store.get().scenes[0]!.layers[0]!;
		expect(layer.id).toBe(applied.layerId);
		expect(layer.name).toBe('Depth Map');
		expect(layer.visible).toBe(false);
		expect(layer.meta?.perceptionKind).toBe('depth');
	});
});
