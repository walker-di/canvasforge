import { describe, expect, it } from 'vitest';
import { parseDocument, type CFDocument, type Node } from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function issuesOf(raw: unknown): string[] {
	const result = parseDocument(raw);
	return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

describe('parseDocument (RF-03: node tree and types; RF-10: versioned schema)', () => {
	it('accepts a minimal document and returns it unchanged', () => {
		const input = doc([scene('s1', 4000, [rect('n1')])]);
		const result = parseDocument(structuredClone(input));
		expect(result).toEqual({ ok: true, value: input });
	});

	it('accepts every node type, nested groups, keyframes and storyboard metadata', () => {
		const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 } as const;
		const nodes: Node[] = [
			{
				...base,
				id: 'g1',
				type: 'group',
				children: [rect('r1', { opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 1, easing: 'ease_out' }] } })]
			},
			{ ...base, id: 'p1', type: 'path', d: 'M0 0L10 10', stroke: { color: '#ffffff', width: 2 } },
			{
				...base,
				id: 't1',
				type: 'text',
				width: 400,
				autoHeight: true,
				text: 'Hello 絵コンテ',
				runs: [{ start: 0, end: 5, style: { fontWeight: 700 } }],
				paragraph: { align: 'left', lineHeight: 1.2 },
				base: { fontFamily: 'Inter', fontSize: 48, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
			},
			{ ...base, id: 'i1', type: 'image', assetId: 'img', width: 200, height: 100, fit: 'cover' },
			{ ...base, id: 'i2', type: 'image', assetId: { var: 'photo' }, width: 200, height: 100, fit: 'contain' },
			{ ...base, id: 'v1', type: 'svg', assetId: 'icon', mode: 'vector', width: 64, height: 64 },
			{
				...base,
				id: 'vid',
				type: 'video',
				assetId: 'clip',
				width: 640,
				height: 360,
				trimInMs: 0,
				playbackRate: 1,
				loop: false,
				volume: 1,
				muted: false,
				mask: { nodeId: 'p1' }
			},
			{ ...base, id: 'a1', type: 'audio', assetId: 'bgm', trimInMs: 0, volume: 0.8 },
			{
				...base,
				id: 'm1',
				type: 'model3d',
				width: 300,
				height: 300,
				source: { kind: 'primitive', shape: 'torus' },
				rotX: 0,
				rotY: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 4000, value: 360 }] },
				rotZ: 0,
				camera: { fov: 45, distance: 4 },
				environment: 'room'
			},
			{ ...base, id: 'j1', type: 'procedural', width: 300, height: 200, preset: 'particles', seed: 7, params: { count: 40 } }
		];
		const input: CFDocument = doc(
			[
				scene('s1', 4000, nodes, {
					transitionIn: { kind: 'cut' },
					camera: { rect: { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } }, { atMs: 4000, value: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }] } },
					storyboard: { cutNumber: 'C1', shotSize: 'WS', cameraMove: 'dolly_in', action: 'Opens', dialogue: '', sound: 'BGM in', telop: '' }
				}),
				scene('s2', 2000, [], { transitionIn: { kind: 'cube3d', durationMs: 800 } })
			],
			{
				assets: {
					img: { id: 'img', kind: 'image', src: 'asset:assets/a.png', mime: 'image/png' },
					icon: { id: 'icon', kind: 'svg', src: 'asset:assets/i.svg', mime: 'image/svg+xml' },
					clip: { id: 'clip', kind: 'video', src: 'asset:assets/c.mp4', mime: 'video/mp4', durationMs: 9000, hasAudio: true },
					bgm: { id: 'bgm', kind: 'audio', src: 'asset:assets/b.mp3', mime: 'audio/mpeg' }
				},
				variables: { photo: { type: 'image', default: 'img' } }
			}
		);
		expect(issuesOf(input)).toEqual([]);
	});

	it('rejects an unknown schema version before anything else', () => {
		expect(issuesOf({ schemaVersion: '2.0' })).toEqual([
			'schemaVersion: unsupported schemaVersion "2.0"; expected "1.0"'
		]);
		expect(parseDocument(null).ok).toBe(false);
	});

	it('reports the path of a bad field', () => {
		const input = doc([scene('s1', 4000, [rect('n1', { width: -5 })])]);
		expect(issuesOf(input).some((line) => line.startsWith('scenes.0.layers.0.children.0'))).toBe(true);
	});

	it('rejects a scene duration outside 200 ms to 10 min', () => {
		expect(parseDocument(doc([scene('s1', 199)])).ok).toBe(false);
		expect(parseDocument(doc([scene('s1', 600_001)])).ok).toBe(false);
		expect(parseDocument(doc([scene('s1', 200)])).ok).toBe(true);
	});

	it('rejects unsorted keyframes', () => {
		const input = doc([
			scene('s1', 4000, [rect('n1', { opacity: { keyframes: [{ atMs: 500, value: 1 }, { atMs: 500, value: 0 }] } })])
		]);
		expect(parseDocument(input).ok).toBe(false);
	});

	it('rejects duplicate ids across scenes, layers and nodes', () => {
		const input = doc([scene('s1', 1000, [rect('same')]), scene('s2', 1000, [rect('same')])]);
		expect(issuesOf(input)).toEqual(['scenes.1.layers.0.children.0.id: duplicate id "same"']);
	});

	it('rejects references to assets, variables and mask nodes that do not exist', () => {
		const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 } as const;
		const input = doc([
			scene('s1', 1000, [
				{ ...base, id: 'i1', type: 'image', assetId: 'missing', width: 10, height: 10, fit: 'fill' },
				{ ...base, id: 'i2', type: 'image', assetId: { var: 'nope' }, width: 10, height: 10, fit: 'fill' },
				rect('r1', { mask: { nodeId: 'ghost' } })
			])
		]);
		expect(issuesOf(input)).toEqual([
			'scenes.0.layers.0.children.0.assetId: unknown asset "missing"',
			'scenes.0.layers.0.children.1.assetId.var: unknown variable "nope"',
			'scenes.0.layers.0.children.2.mask.nodeId: mask node "ghost" is not in this scene'
		]);
	});

	it('rejects overlapping text runs', () => {
		const base = { visible: true, locked: false, transform: { ...identity }, opacity: 1 } as const;
		const input = doc([
			scene('s1', 1000, [
				{
					...base,
					id: 't1',
					type: 'text',
					width: 100,
					autoHeight: true,
					text: 'abcdef',
					runs: [
						{ start: 0, end: 4, style: { italic: true } },
						{ start: 3, end: 6, style: { italic: false } }
					],
					paragraph: { align: 'left', lineHeight: 1.2 },
					base: { fontFamily: 'Inter', fontSize: 20, fontWeight: 400, italic: false, fill: '#000000', letterSpacing: 0 }
				}
			])
		]);
		expect(parseDocument(input).ok).toBe(false);
	});

	it('returns issues instead of RangeError on deeply nested objects and rejects prototype asset names', () => {
		let nested: Node = rect('leaf');
		for (let i = 0; i < 250; i++) {
			nested = { id: `g${i}`, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children: [nested] };
		}
		const deepDoc = doc([scene('s1', 1000, [nested])]);
		const deepResult = parseDocument(deepDoc);
		expect(deepResult.ok).toBe(false);

		const protoAssetRef = doc([
			scene('s1', 1000, [{ id: 'i1', type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'toString', width: 10, height: 10, fit: 'fill' }])
		]);
		expect(issuesOf(protoAssetRef)).toEqual(['scenes.0.layers.0.children.0.assetId: unknown asset "toString"']);
	});
});
