// CF-306: the framework-free timeline model (rows, clip windows, keyframe planners, snapping) and
// the editor's timeline commands and drags (node environment, fake renderer).
import { CommandError, findNode, parseDocument, type AudioNode, type CFDocument, type GroupNode, type Node, type ShapeNode } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
	adjacentKeyframeTime,
	animatableAt,
	animatedProperties,
	copyKeyframes,
	easingIssue,
	existingKeyframes,
	frameStepMs,
	keyframeValueRange,
	keyframesEasing,
	lastPlayheadMs,
	nearestSnap,
	planAddKeyframe,
	planAudioClipMove,
	planClipWindow,
	planKeyframeDelete,
	planKeyframeEasing,
	planKeyframeMove,
	planKeyframePaste,
	planSetClipWindow,
	playheadKeyframes,
	timelineRows,
	timelineSnapTargets,
	type KeyframeRef,
	type TimelineNodeRow
} from '../src/timeline.js';
import { doc, identity, layer, makeEditor, rect, scene, type Harness } from './helpers.js';

function group(id: string, children: Node[], extra: Partial<GroupNode> = {}): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children, ...extra };
}

/** `a`: x keyframed at 0/500/1000 (ease_out on 500), opacity at 200/800. */
function animated(id: string, extra: Partial<ShapeNode> = {}): ShapeNode {
	return rect(id, {
		transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 50, easing: 'ease_out' }, { atMs: 1000, value: 100 }] } },
		opacity: { keyframes: [{ atMs: 200, value: 1 }, { atMs: 800, value: 0.5 }] },
		...extra
	});
}

/**
 * Scene s1 (1000 ms): layer `back` [a (animated), b (clip 100..400), g(c1, c2 locked)] and layer `front`
 * [f (clip 600..900, blur keyframed)]; scene s2 (2000 ms); one audio track over both scenes.
 */
function fixture(): CFDocument {
	const s1 = scene('s1', 1000);
	s1.layers = [
		layer('back', [animated('a'), rect('b', { clip: { startMs: 100, durationMs: 300 } }), group('g', [rect('c1'), rect('c2', { locked: true })])]),
		layer('front', [rect('f', { clip: { startMs: 600, durationMs: 300 }, filters: [{ type: 'color', hue: 10 }, { type: 'blur', strength: { keyframes: [{ atMs: 300, value: 2 }, { atMs: 700, value: 8 }] } }] })])
	];
	const audio: AudioNode = { id: 'snd', type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'aud', trimInMs: 0, volume: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1000, value: 0 }] } };
	return doc([s1, scene('s2', 2000, [audio])], {
		assets: { aud: { id: 'aud', kind: 'audio', src: 'asset:a.webm', mime: 'audio/webm', durationMs: 5000 } },
		audioTracks: [{ id: 'music', name: 'Music', clips: [{ assetId: 'aud', startMs: 500, trimInMs: 0, durationMs: 1000, volume: 1 }, { assetId: 'aud', startMs: 2500, trimInMs: 0, durationMs: 400, volume: 1 }] }]
	});
}

const valid = (document: CFDocument): void => {
	const result = parseDocument(JSON.parse(JSON.stringify(document)));
	expect(result.ok, result.ok ? '' : JSON.stringify(result.issues)).toBe(true);
};

const xOf = (document: CFDocument, id = 'a'): unknown => (findNode(document, id)!.node as ShapeNode).transform.x;

describe('timelineRows', () => {
	it('lists nodes in layer order with levels, clip windows, keyframe times and states', () => {
		const document = fixture();
		const rows = timelineRows(document, 's1', new Set());
		expect(rows.map((row) => `${row.kind}:${row.level}:${row.id.replace('\u0000', '|')}`)).toEqual(['node:1:f', 'node:1:g', 'node:2:c2', 'node:2:c1', 'node:1:b', 'node:1:a', 'audio:1:audio|music']);
		const byId = new Map(rows.map((row) => [row.id, row]));
		expect(byId.get('b')).toMatchObject({ clip: { startMs: 100, durationMs: 300 }, windowStartMs: 100, windowEndMs: 400, properties: [] });
		expect(byId.get('a')).toMatchObject({ clip: null, windowStartMs: 0, windowEndMs: 1000, properties: ['transform.x', 'opacity'], keyframeTimes: [0, 200, 500, 800, 1000], position: 3, setSize: 3 });
		expect(byId.get('f')).toMatchObject({ properties: ['filters.1.strength'], keyframeTimes: [300, 700] });
		expect((byId.get('c2') as TimelineNodeRow).locked).toBe(true);
		expect((byId.get('c1') as TimelineNodeRow).locked).toBe(false);
		// The audio row places the clips overlapping the scene on its time axis.
		const audio = byId.get('audio\u0000music');
		expect(audio?.kind === 'audio' && audio.clips.map((clip) => [clip.index, clip.startMs, clip.endMs])).toEqual([[0, 500, 1500]]);
		const second = timelineRows(document, 's2', new Set());
		const track = second.at(-1)!;
		expect(track.kind === 'audio' && track.clips.map((clip) => [clip.index, clip.startMs])).toEqual([[0, -500], [1, 1500]]);
	});

	it('lists property rows under expanded nodes and inherits lock and visibility', () => {
		const document = fixture();
		const locked = structuredClone(document);
		locked.scenes[0]!.layers[0]!.locked = true;
		locked.scenes[0]!.layers[1]!.visible = false;
		const rows = timelineRows(locked, 's1', new Set(['a', 'f']));
		const props = rows.filter((row) => row.kind === 'property');
		expect(props.map((row) => row.kind === 'property' && `${row.nodeId}:${row.property}:${row.level}:${row.keyframes.length}`)).toEqual(['f:filters.1.strength:2:2', 'a:transform.x:2:3', 'a:opacity:2:2']);
		const a = rows.find((row) => row.id === 'a') as TimelineNodeRow;
		expect(a).toMatchObject({ expanded: true, locked: true, hidden: false });
		expect(rows.find((row) => row.id === 'f')).toMatchObject({ hidden: true, locked: false });
		expect(props.every((row) => row.kind !== 'property' || row.locked === (row.nodeId === 'a'))).toBe(true);
	});

	it('limits the visible part of a row to the clip windows of the groups above it', () => {
		const document = fixture();
		const g = findNode(document, 'g')!.node as GroupNode;
		g.clip = { startMs: 0, durationMs: 300 };
		(g.children[1] as ShapeNode).clip = { startMs: 500, durationMs: 300 };
		const rows = new Map(timelineRows(document, 's1', new Set()).map((row) => [row.id, row as TimelineNodeRow]));
		const span = (id: string): number[] => {
			const row = rows.get(id)!;
			return [row.windowStartMs, row.windowEndMs, row.visibleStartMs, row.visibleEndMs];
		};
		// The group shows 0..300, so its child without a clip only shows there; c2's own window lies outside: empty.
		expect(span('g')).toEqual([0, 300, 0, 300]);
		expect(span('c1')).toEqual([0, 1000, 0, 300]);
		expect(span('c2')).toEqual([500, 800, 300, 300]);
		// A layer child is never limited.
		expect(span('a')).toEqual([0, 1000, 0, 1000]);
		expect(span('b')).toEqual([100, 400, 100, 400]);
	});

	it('reuses row objects that did not change', () => {
		const document = fixture();
		const first = timelineRows(document, 's1', new Set(['a']));
		const edited = structuredClone(document);
		(edited.scenes[0]!.layers[1]!.children[0] as ShapeNode).fill = '#00ff00';
		// Only the front layer's node changed identity; the back layer's nodes are the same objects.
		edited.scenes[0]!.layers[0] = document.scenes[0]!.layers[0]!;
		edited.audioTracks = document.audioTracks;
		const second = timelineRows(edited, 's1', new Set(['a']), first);
		for (const id of ['a', 'b', 'g', 'c1', 'c2', 'a\u0000transform.x', 'audio\u0000music']) {
			expect(second.find((row) => row.id === id)).toBe(first.find((row) => row.id === id));
		}
		expect(second.find((row) => row.id === 'f')).not.toBe(first.find((row) => row.id === 'f'));
		expect(timelineRows(document, 'missing', new Set())).toEqual([]);
	});
});

describe('properties', () => {
	it('reads every keyframable property and lists the animated ones', () => {
		const document = fixture();
		const a = findNode(document, 'a')!.node;
		expect(animatedProperties(a)).toEqual(['transform.x', 'opacity']);
		expect(animatableAt(a, 'transform.y')).toBe(0);
		expect(animatableAt(a, 'volume')).toBeUndefined();
		expect(animatableAt(a, 'rotX')).toBeUndefined();
		expect(animatableAt(findNode(document, 'f')!.node, 'filters.0.strength')).toBeUndefined();
		expect(animatedProperties(findNode(document, 'snd')!.node)).toEqual(['volume']);
	});
});

describe('snapping and frames', () => {
	it('collects targets and snaps within the threshold', () => {
		const document = fixture();
		expect(timelineSnapTargets(document, 's1', 333.4)).toEqual([0, 100, 200, 300, 333, 400, 500, 600, 700, 800, 900, 1000]);
		expect(timelineSnapTargets(document, 's1', 0, { clipsOf: ['b'], keyframesOf: ['a\u0000transform.x'] })).toEqual([0, 200, 300, 600, 700, 800, 900, 1000]);
		expect(nearestSnap(104, [0, 100, 110], 6)).toBe(100);
		expect(nearestSnap(105, [100, 110], 6)).toBe(100);
		expect(nearestSnap(120, [100], 6)).toBeNull();
	});

	it('steps whole frames on the frame grid', () => {
		expect(frameStepMs(0, 1, 30)).toBe(33);
		expect(frameStepMs(33, 1, 30)).toBe(34);
		expect(frameStepMs(40, 1, 30)).toBe(27);
		expect(frameStepMs(1000, -10, 30)).toBe(-333);
		expect(frameStepMs(80, 3, 25)).toBe(120);
		expect(frameStepMs(100, 3, 25)).toBe(100);
		expect(frameStepMs(500, 1, 25)).toBe(20);
		expect(frameStepMs(500, -1, 25)).toBe(-20);
	});
});

describe('clip windows', () => {
	it('moves a window inside the scene and keeps its length', () => {
		const document = fixture();
		expect(planClipWindow(document, 's1', 'b', 'move', 250).clip).toEqual({ startMs: 350, durationMs: 300 });
		expect(planClipWindow(document, 's1', 'b', 'move', 5000).clip).toEqual({ startMs: 700, durationMs: 300 });
		expect(planClipWindow(document, 's1', 'b', 'move', -5000).clip).toEqual({ startMs: 0, durationMs: 300 });
		expect(planClipWindow(document, 's1', 'b', 'move', 10.6).edits).toEqual([{ id: 'b', patch: { clip: { startMs: 111, durationMs: 300 } } }]);
		expect(planClipWindow(document, 's1', 'b', 'move', 0).edits).toEqual([]);
	});

	it('trims either edge to at least one frame inside the scene', () => {
		const document = fixture();
		expect(planClipWindow(document, 's1', 'b', 'start', 1000).clip).toEqual({ startMs: 367, durationMs: 33 });
		expect(planClipWindow(document, 's1', 'b', 'start', -500).clip).toEqual({ startMs: 0, durationMs: 400 });
		expect(planClipWindow(document, 's1', 'b', 'end', -1000).clip).toEqual({ startMs: 100, durationMs: 33 });
		expect(planClipWindow(document, 's1', 'b', 'end', 1000).clip).toEqual({ startMs: 100, durationMs: 900 });
	});

	it('creates a window on a node without one and keeps none for the whole scene', () => {
		const document = fixture();
		expect(planClipWindow(document, 's1', 'a', 'start', 200).edits).toEqual([{ id: 'a', patch: { clip: { startMs: 200, durationMs: 800 } } }]);
		expect(planClipWindow(document, 's1', 'a', 'move', 300).edits).toEqual([]);
		expect(planClipWindow(document, 's1', 'a', 'end', 0).edits).toEqual([]);
	});

	it('snaps the closer edge to the playhead, scene edges, clip edges and keyframes unless snapping is off', () => {
		const document = fixture();
		const targets = timelineSnapTargets(document, 's1', 455, { clipsOf: ['b'] });
		// 2 px per ms: the threshold is 3 ms. The start lands 2 ms from 200 (a keyframe of a).
		expect(planClipWindow(document, 's1', 'b', 'move', 98, { snap: { pxPerMs: 2 }, targets })).toMatchObject({ clip: { startMs: 200, durationMs: 300 }, snappedTo: 200 });
		// The end lands 2 ms from the playhead at 455 and snaps there.
		expect(planClipWindow(document, 's1', 'b', 'move', 57, { snap: { pxPerMs: 2 }, targets })).toMatchObject({ clip: { startMs: 155, durationMs: 300 }, snappedTo: 455 });
		// Shift (no snap) keeps the raw shift.
		expect(planClipWindow(document, 's1', 'b', 'move', 98, { targets }).clip.startMs).toBe(198);
		// 0.1 px per ms: 60 ms; the end edge snaps to the frame at f's start (600).
		expect(planClipWindow(document, 's1', 'b', 'end', 160, { snap: { pxPerMs: 0.1 }, targets }).clip).toEqual({ startMs: 100, durationMs: 500 });
	});

	it('refuses locked and unknown nodes and clamps explicit windows', () => {
		const document = fixture();
		expect(() => planClipWindow(document, 's1', 'c2', 'move', 10)).toThrow(CommandError);
		expect(() => planClipWindow(document, 's1', 'nope', 'move', 10)).toThrow(/not found/);
		expect(planSetClipWindow(document, 's1', 'a', { startMs: -10.4, durationMs: 5000 })).toEqual([{ id: 'a', patch: { clip: { startMs: 0, durationMs: 1000 } } }]);
		expect(planSetClipWindow(document, 's1', 'b', { startMs: 990, durationMs: 1 })).toEqual([{ id: 'b', patch: { clip: { startMs: 967, durationMs: 33 } } }]);
		expect(planSetClipWindow(document, 's1', 'b', null)).toEqual([{ id: 'b', patch: { clip: undefined } }]);
		expect(planSetClipWindow(document, 's1', 'a', null)).toEqual([]);
		expect(() => planSetClipWindow(document, 's1', 'b', { startMs: Number.NaN, durationMs: 1 })).toThrow(/finite/);
	});
});

describe('keyframe planners (RF-08)', () => {
	const x = (atMs: number): KeyframeRef => ({ nodeId: 'a', property: 'transform.x', atMs });
	const opacity = (atMs: number): KeyframeRef => ({ nodeId: 'a', property: 'opacity', atMs });

	it('moves one keyframe between its neighbours, never onto or past them', () => {
		const document = fixture();
		const plan = planKeyframeMove(document, 's1', [x(500)], 120.4);
		expect(plan.deltaMs).toBe(120);
		expect(plan.refs).toEqual([x(620)]);
		expect(plan.edits[0]!.patch).toEqual({ transform: { x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 620, value: 50, easing: 'ease_out' }, { atMs: 1000, value: 100 }] } } });
		expect(planKeyframeMove(document, 's1', [x(500)], 800).deltaMs).toBe(499);
		expect(planKeyframeMove(document, 's1', [x(500)], -800).deltaMs).toBe(-499);
		expect(planKeyframeMove(document, 's1', [x(0)], -10).deltaMs).toBe(0);
		expect(planKeyframeMove(document, 's1', [x(1000)], 10).edits).toEqual([]);
	});

	it('moves a multi-selection together, keeping order inside each property and the scene', () => {
		const document = fixture();
		// x 500 and 1000 move together; 1000 cannot leave the scene.
		expect(planKeyframeMove(document, 's1', [x(500), x(1000)], 50).deltaMs).toBe(0);
		const back = planKeyframeMove(document, 's1', [x(500), x(1000), opacity(200)], -300);
		// x 500 stops 1 ms after x 0: -499 allowed; opacity 200 at most -200.
		expect(back.deltaMs).toBe(-200);
		expect(back.refs).toEqual([x(300), x(800), opacity(0)]);
		const next = structuredClone(document);
		(findNode(next, 'a')!.node as ShapeNode).transform.x = back.edits[0]!.patch['transform'] ? ((back.edits[0]!.patch['transform'] as Record<string, never>)['x'] as never) : 0;
		expect(xOf(next)).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 300, value: 50, easing: 'ease_out' }, { atMs: 800, value: 100 }] });
		// One edit for the node with both properties.
		expect(back.edits).toHaveLength(1);
		expect(Object.keys(back.edits[0]!.patch)).toEqual(['transform', 'opacity']);
	});

	it('snaps the anchor keyframe and ignores locked or missing refs', () => {
		const document = fixture();
		const plan = planKeyframeMove(document, 's1', [x(500), opacity(800)], 96, { snap: { pxPerMs: 1 }, anchor: x(500), localMs: 600 });
		// 500 + 96 = 596 snaps to the playhead (600) or f's clip start (600).
		expect(plan).toMatchObject({ deltaMs: 100, snappedTo: 600 });
		expect(planKeyframeMove(document, 's1', [x(500)], 96).deltaMs).toBe(96);
		expect(planKeyframeMove(document, 's1', [x(123), { nodeId: 'c2', property: 'opacity', atMs: 0 }], 10)).toEqual({ deltaMs: 0, refs: [], edits: [], snappedTo: null });
	});

	it('deletes keyframes; a property left without any becomes static at its playhead value', () => {
		const document = fixture();
		expect(planKeyframeDelete(document, 's1', [x(500)], 0)).toEqual([{ id: 'a', patch: { transform: { x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] } } } }]);
		expect(planKeyframeDelete(document, 's1', [opacity(200), opacity(800)], 500)).toEqual([{ id: 'a', patch: { opacity: 0.75 } }]);
		expect(planKeyframeDelete(document, 's1', [opacity(200)], 0)[0]!.patch).toEqual({ opacity: { keyframes: [{ atMs: 800, value: 0.5 }] } });
		expect(planKeyframeDelete(document, 's1', [x(1)], 0)).toEqual([]);
		// The blur filter keeps its other filters.
		const blur = planKeyframeDelete(document, 's1', [{ nodeId: 'f', property: 'filters.1.strength', atMs: 300 }, { nodeId: 'f', property: 'filters.1.strength', atMs: 700 }], 500);
		expect(blur[0]!.patch).toEqual({ filters: [{ type: 'color', hue: 10 }, { type: 'blur', strength: 5 }] });
	});

	it('validates and sets easings', () => {
		expect(easingIssue('ease_in')).toBeNull();
		expect(easingIssue({ cubicBezier: [0.25, -0.5, 0.75, 1.5] })).toBeNull();
		expect(easingIssue('bounce')).toMatch(/unknown/);
		expect(easingIssue({ cubicBezier: [1.2, 0, 0.5, 1] })).toMatch(/between 0 and 1/);
		expect(easingIssue({ cubicBezier: [0.2, 0, -0.1, 1] })).toMatch(/between 0 and 1/);
		expect(easingIssue({ cubicBezier: [0.2, Number.NaN, 0.5, 1] })).toMatch(/finite/);
		expect(easingIssue({ cubicBezier: [0.2, 0, 0.5] })).toMatch(/four/);
		expect(easingIssue(null)).toMatch(/preset/);
		const document = fixture();
		expect(() => planKeyframeEasing(document, 's1', [x(0)], { cubicBezier: [2, 0, 0, 1] })).toThrow(CommandError);
		const edits = planKeyframeEasing(document, 's1', [x(0), x(500)], { cubicBezier: [0.42, 0, 0.58, 1] });
		expect((edits[0]!.patch['transform'] as { x: { keyframes: unknown[] } }).x.keyframes.slice(0, 2)).toEqual([
			{ atMs: 0, value: 0, easing: { cubicBezier: [0.42, 0, 0.58, 1] } },
			{ atMs: 500, value: 50, easing: { cubicBezier: [0.42, 0, 0.58, 1] } }
		]);
		// Linear removes the field; keyframes that already have the easing are left alone.
		expect((planKeyframeEasing(document, 's1', [x(500)], 'linear')[0]!.patch['transform'] as { x: { keyframes: unknown[] } }).x.keyframes[1]).toEqual({ atMs: 500, value: 50 });
		expect(planKeyframeEasing(document, 's1', [x(500)], 'ease_out')).toEqual([]);
		expect(keyframesEasing(document, [x(500)])).toBe('ease_out');
		expect(keyframesEasing(document, [x(0), x(500)])).toBe('mixed');
		expect(keyframesEasing(document, [x(0), x(1000)])).toBeUndefined();
		expect(keyframesEasing(document, [x(3)])).toBeNull();
	});

	it('adds a keyframe at the playhead with the current value', () => {
		const document = fixture();
		const plan = planAddKeyframe(document, 's1', 'a', 'transform.x', 250.4);
		expect(plan.ref).toEqual(x(250));
		expect((plan.edits[0]!.patch['transform'] as { x: { keyframes: unknown[] } }).x.keyframes[1]).toEqual({ atMs: 250, value: 25 });
		// After an eased keyframe: the new one takes its easing and its sampled value.
		const eased = planAddKeyframe(document, 's1', 'a', 'transform.x', 750);
		expect((eased.edits[0]!.patch['transform'] as { x: { keyframes: unknown[] } }).x.keyframes[2]).toEqual({ atMs: 750, value: 50 + 50 * (1 - 0.25), easing: 'ease_out' });
		expect(planAddKeyframe(document, 's1', 'a', 'transform.x', 500).edits).toEqual([]);
		// Clamped to the last ms the playhead reaches in s1 (999: its end belongs to s2).
		expect(planAddKeyframe(document, 's1', 'a', 'transform.y', 4000)).toEqual({ ref: { nodeId: 'a', property: 'transform.y', atMs: 999 }, edits: [{ id: 'a', patch: { transform: { y: { keyframes: [{ atMs: 999, value: 0 }] } } } }] });
		expect(() => planAddKeyframe(document, 's1', 'a', 'volume', 0)).toThrow(/no animatable/);
		expect(() => planAddKeyframe(document, 's1', 'c2', 'opacity', 0)).toThrow(/locked/);
	});

	it('copies and pastes keyframes relative to the playhead', () => {
		const document = fixture();
		const clipboard = copyKeyframes(document, [x(500), opacity(800), x(9)])!;
		expect(clipboard.items).toEqual([
			{ property: 'transform.x', offsetMs: 0, value: 50, easing: 'ease_out' },
			{ property: 'opacity', offsetMs: 300, value: 0.5 }
		]);
		expect(copyKeyframes(document, [x(9)])).toBeNull();
		const pasted = planKeyframePaste(document, 's1', clipboard, 'b', 600);
		expect(pasted.refs).toEqual([{ nodeId: 'b', property: 'transform.x', atMs: 600 }, { nodeId: 'b', property: 'opacity', atMs: 900 }]);
		expect(pasted.edits).toEqual([{ id: 'b', patch: { transform: { x: { keyframes: [{ atMs: 600, value: 50, easing: 'ease_out' }] } }, opacity: { keyframes: [{ atMs: 900, value: 0.5 }] } } }]);
		// Past the scene end the keyframe is skipped; existing keyframes at the same time are replaced.
		const late = planKeyframePaste(document, 's1', clipboard, 'a', 800);
		expect(late.skipped).toBe(1);
		expect((late.edits[0]!.patch['transform'] as { x: { keyframes: unknown[] } }).x.keyframes).toEqual([
			{ atMs: 0, value: 0 },
			{ atMs: 500, value: 50, easing: 'ease_out' },
			{ atMs: 800, value: 50, easing: 'ease_out' },
			{ atMs: 1000, value: 100 }
		]);
		// One copied property onto another property row, the value clamped into its range.
		const single = copyKeyframes(document, [x(1000)])!;
		expect(planKeyframePaste(document, 's1', single, 'a', 0, 'opacity').edits[0]!.patch).toEqual({ opacity: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 200, value: 1 }, { atMs: 800, value: 0.5 }] } });
		// A property the node does not have is skipped.
		const volume = copyKeyframes(document, [{ nodeId: 'snd', property: 'volume', atMs: 0 }])!;
		expect(planKeyframePaste(document, 's1', volume, 'a', 0)).toEqual({ refs: [], edits: [], skipped: 1 });
		expect(() => planKeyframePaste(document, 's1', volume, 'c2', 0)).toThrow(/locked/);
	});

	it('finds adjacent keyframes and drops refs that no longer exist', () => {
		const document = fixture();
		expect(adjacentKeyframeTime(document, 's1', ['a'], 250, 1)).toBe(500);
		expect(adjacentKeyframeTime(document, 's1', ['a'], 250, -1)).toBe(200);
		expect(adjacentKeyframeTime(document, 's1', ['a'], 250, -1, 'transform.x')).toBe(0);
		expect(adjacentKeyframeTime(document, 's1', ['a', 'f'], 210, 1)).toBe(300);
		expect(adjacentKeyframeTime(document, 's1', ['a'], 1000, 1)).toBeNull();
		const refs = [x(500), x(501)];
		expect(existingKeyframes(document, 's1', refs)).toEqual([x(500)]);
		const all = [x(500)];
		expect(existingKeyframes(document, 's1', all)).toBe(all);
	});

	it('moves an audio clip start, never before the document start', () => {
		const document = fixture();
		expect(planAudioClipMove(document, 'music', 0, -800)).toEqual({ startMs: 0, snappedTo: null });
		expect(planAudioClipMove(document, 'music', 0, 120.6)).toEqual({ startMs: 621, snappedTo: null });
		expect(planAudioClipMove(document, 'music', 0, 495, { snap: { pxPerMs: 1 }, targets: [1000, 2500] })).toEqual({ startMs: 1000, snappedTo: 1000 });
		expect(planAudioClipMove(document, 'music', 0, 495, { snap: { pxPerMs: 1 }, targets: [2000] })).toEqual({ startMs: 1000, snappedTo: 2000 });
		expect(() => planAudioClipMove(document, 'music', 5, 0)).toThrow(/not found/);
	});
});

describe('editor.timeline', () => {
	let harness: Harness | undefined;
	afterEach(() => {
		harness?.editor.destroy();
		harness = undefined;
	});

	const labels = (h: Harness): string[] => h.editor.store.history().map((entry) => entry.label);

	it('runs every command as one labelled undo step', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		const t = editor.timeline;
		editor.seek(250);
		expect(t.addKeyframe('a', 'transform.x')).toEqual({ nodeId: 'a', property: 'transform.x', atMs: 250 });
		t.setClipWindow('a', { startMs: 100, durationMs: 600 });
		t.setClipWindow('a', null);
		t.moveKeyframes([{ nodeId: 'a', property: 'transform.x', atMs: 250 }], 50);
		t.setEasing([{ nodeId: 'a', property: 'transform.x', atMs: 300 }], { cubicBezier: [0.1, 0.7, 0.9, 0.3] });
		t.deleteKeyframes([{ nodeId: 'a', property: 'transform.x', atMs: 300 }]);
		expect(t.copyKeyframes([{ nodeId: 'a', property: 'opacity', atMs: 200 }])).toBe(1);
		expect(t.pasteKeyframes('b').refs).toEqual([{ nodeId: 'b', property: 'opacity', atMs: 250 }]);
		expect(labels(harness)).toEqual(['timeline-add-keyframe', 'timeline-set-clip', 'timeline-clear-clip', 'timeline-move-keyframes', 'timeline-easing', 'timeline-delete-keyframes', 'timeline-paste-keyframes']);
		valid(editor.store.get());
		for (let i = 0; i < 7; i++) expect(editor.undo()).toBe(true);
		expect(editor.store.get()).toEqual(fixture());
		expect(() => t.setClipWindow('c2', null)).toThrow(/locked/);
		expect(() => t.setClipWindow('c2', { startMs: 0, durationMs: 100 })).toThrow(/locked/);
		expect(() => t.setEasing([{ nodeId: 'a', property: 'opacity', atMs: 200 }], { cubicBezier: [0, 0, 1.5, 1] })).toThrow(CommandError);
	});

	it('coalesces keyboard nudges of the same keyframes into one step', async () => {
		harness = await makeEditor(fixture());
		const t = harness.editor.timeline;
		let refs: readonly KeyframeRef[] = [{ nodeId: 'a', property: 'transform.x', atMs: 500 }];
		for (let i = 0; i < 4; i++) refs = t.nudgeKeyframes(refs, 1).refs;
		expect(refs).toEqual([{ nodeId: 'a', property: 'transform.x', atMs: 633 }]);
		refs = t.nudgeKeyframes(refs, -10).refs;
		expect(refs[0]!.atMs).toBe(300);
		expect(labels(harness)).toEqual(['timeline-nudge-keyframes']);
		refs = t.moveKeyframesToEdge(refs, 'end').refs;
		expect(refs[0]!.atMs).toBe(999);
		t.nudgeClip('b', 'move', 1);
		t.nudgeClip('b', 'move', 1);
		expect(t.nudgeClip('b', 'end', 10)).toEqual({ startMs: 167, durationMs: 633 });
		expect(labels(harness)).toEqual(['timeline-nudge-keyframes', 'timeline-move-keyframes', 'timeline-nudge-clip', 'timeline-nudge-clip']);
		expect(t.clipToPlayhead('b', 'start')).toEqual({ startMs: 0, durationMs: 800 });
		expect(labels(harness).at(-1)).toBe('timeline-set-clip');
	});

	it('does not merge nudges of another selection into the previous step', async () => {
		harness = await makeEditor(fixture());
		const t = harness.editor.timeline;
		const first = t.nudgeKeyframes([{ nodeId: 'a', property: 'opacity', atMs: 200 }], 1).refs;
		// Another keyframe of the same property, nudged right after: its own undo step.
		t.nudgeKeyframes([{ nodeId: 'a', property: 'opacity', atMs: 800 }], -1);
		expect(labels(harness)).toEqual(['timeline-nudge-keyframes', 'timeline-nudge-keyframes']);
		// Back to the first keyframe (where its nudge left it): a new step again, not merged into the second.
		t.nudgeKeyframes(first, 1);
		expect(labels(harness)).toHaveLength(3);
		const opacity = (): unknown => (findNode(harness!.editor.store.get(), 'a')!.node as ShapeNode).opacity;
		expect(opacity()).toEqual({ keyframes: [{ atMs: 267, value: 1 }, { atMs: 767, value: 0.5 }] });
		harness.editor.undo();
		expect(opacity()).toEqual({ keyframes: [{ atMs: 233, value: 1 }, { atMs: 767, value: 0.5 }] });
		harness.editor.undo();
		expect(opacity()).toEqual({ keyframes: [{ atMs: 233, value: 1 }, { atMs: 800, value: 0.5 }] });
	});

	it('keeps keyframes where the playhead can reach them on a scene that is not the last', async () => {
		const document = fixture();
		expect(lastPlayheadMs(document, 's1')).toBe(999);
		expect(lastPlayheadMs(document, 's2')).toBe(2000);
		const opacity = (atMs: number): KeyframeRef => ({ nodeId: 'a', property: 'opacity', atMs });
		// Move, add and paste stop at 999 in s1 (its end belongs to s2), at 2000 in the last scene.
		expect(planKeyframeMove(document, 's1', [opacity(800)], 400)).toMatchObject({ deltaMs: 199, refs: [opacity(999)] });
		expect(planAddKeyframe(document, 's1', 'b', 'opacity', 1000).ref.atMs).toBe(999);
		expect(planAddKeyframe(document, 's2', 'snd', 'volume', 2000).ref.atMs).toBe(2000);
		const clipboard = copyKeyframes(document, [opacity(200), opacity(800)])!;
		expect(planKeyframePaste(document, 's1', clipboard, 'b', 400)).toMatchObject({ refs: [{ nodeId: 'b', property: 'opacity', atMs: 400 }], skipped: 1 });
		expect(planKeyframePaste(document, 's1', clipboard, 'b', 399).refs.map((ref) => ref.atMs)).toEqual([399, 999]);

		harness = await makeEditor(document);
		const { editor } = harness;
		const t = editor.timeline;
		expect(t.moveKeyframesToEdge([opacity(800)], 'end').refs).toEqual([opacity(999)]);
		// The keyframe is reachable: next goes there, the toggle sees it and removes it.
		editor.seek(500);
		expect(t.seekKeyframe(1, ['a'], 'opacity')).toBe(999);
		expect(editor.getState().sceneLocalMs).toBe(999);
		expect(t.keyframesAtPlayhead(['a'], 'opacity')).toEqual([opacity(999)]);
		expect(t.seekKeyframe(1, ['a'], 'opacity')).toBeNull();
		expect(t.toggleKeyframe(['a'], 'opacity')).toBe('removed');
		expect((findNode(editor.store.get(), 'a')!.node as ShapeNode).opacity).toEqual({ keyframes: [{ atMs: 200, value: 1 }] });
		// A keyframe already on the scene end (x at 1000) counts as at the playhead's last ms: no stuck
		// "next", and the toggle removes it instead of adding a twin at 999.
		editor.seek(500);
		expect(t.seekKeyframe(1, ['a'], 'transform.x')).toBe(1000);
		expect(editor.getState().sceneLocalMs).toBe(999);
		expect(t.seekKeyframe(1, ['a'], 'transform.x')).toBeNull();
		expect(playheadKeyframes(editor.store.get(), 's1', ['a'], 999, 'transform.x')).toEqual([{ nodeId: 'a', property: 'transform.x', atMs: 1000 }]);
		expect(playheadKeyframes(editor.store.get(), 's1', ['a'], 998, 'transform.x')).toEqual([]);
		expect(t.toggleKeyframe(['a'], 'transform.x')).toBe('removed');
		expect(xOf(editor.store.get())).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 50, easing: 'ease_out' }] });
	});

	it('records a clip drag as one step, snapping unless asked not to, and restores on cancel', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		const commits: string[] = [];
		editor.on('commit', (_doc, entry) => commits.push(entry.label));
		const changes: string[] = [];
		editor.on('change', (_doc, _patches, source) => changes.push(source));
		editor.seek(455);
		const drag = editor.timeline.beginDrag({ kind: 'clip', nodeId: 'b', edge: 'move' });
		expect(drag.update(30)).toMatchObject({ deltaMs: 30, clip: { startMs: 130, durationMs: 300 } });
		expect(findNode(editor.store.get(), 'b')!.node.clip).toEqual({ startMs: 130, durationMs: 300 });
		expect(drag.update(57, { snap: { pxPerMs: 2 } })).toMatchObject({ snappedTo: 455, clip: { startMs: 155, durationMs: 300 } });
		expect(drag.update(0)).toMatchObject({ deltaMs: 0, clip: { startMs: 100, durationMs: 300 } });
		expect(findNode(editor.store.get(), 'b')!.node.clip).toEqual({ startMs: 100, durationMs: 300 });
		drag.update(200);
		expect(editor.store.history()).toHaveLength(0);
		expect(drag.commit()?.label).toBe('timeline-move-clip');
		expect(drag.active).toBe(false);
		expect(commits).toEqual(['timeline-move-clip']);
		expect(changes.every((source) => source === 'gesture')).toBe(true);
		expect(findNode(editor.store.get(), 'b')!.node.clip).toEqual({ startMs: 300, durationMs: 300 });
		expect(labels(harness)).toEqual(['timeline-move-clip']);
		editor.undo();
		expect(findNode(editor.store.get(), 'b')!.node.clip).toEqual({ startMs: 100, durationMs: 300 });

		const trim = editor.timeline.beginDrag({ kind: 'clip', nodeId: 'a', edge: 'end' });
		trim.update(-400);
		expect(findNode(editor.store.get(), 'a')!.node.clip).toEqual({ startMs: 0, durationMs: 600 });
		trim.cancel();
		expect(findNode(editor.store.get(), 'a')!.node.clip).toBeUndefined();
		expect(trim.update(10)).toMatchObject({ clip: { durationMs: 600 } });
		expect(editor.store.get()).toEqual(fixture());
		// A drag that ends where it began records nothing.
		const still = editor.timeline.beginDrag({ kind: 'clip', nodeId: 'b', edge: 'start' });
		still.update(50);
		still.update(0);
		expect(still.commit()).toBeNull();
		expect(() => editor.timeline.beginDrag({ kind: 'clip', nodeId: 'c2', edge: 'move' })).toThrow(/locked/);
		expect(editor.store.activeGesture()).toBeNull();
	});

	it('records a keyframe drag as one step; undo during the drag cancels it', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		const refs: KeyframeRef[] = [
			{ nodeId: 'a', property: 'transform.x', atMs: 500 },
			{ nodeId: 'a', property: 'opacity', atMs: 800 }
		];
		const drag = editor.timeline.beginDrag({ kind: 'keyframes', refs, anchor: refs[0] });
		for (let delta = 10; delta <= 150; delta += 10) drag.update(delta);
		// The opacity keyframe stops at the last ms the playhead reaches in s1 (999; the end belongs to s2): the shared shift is 199.
		expect(drag.update(400)).toMatchObject({ deltaMs: 199, refs: [{ ...refs[0], atMs: 699 }, { ...refs[1], atMs: 999 }] });
		expect(drag.commit()?.label).toBe('timeline-move-keyframes');
		expect(labels(harness)).toEqual(['timeline-move-keyframes']);
		valid(editor.store.get());
		const again = editor.timeline.beginDrag({ kind: 'keyframes', refs: [{ nodeId: 'a', property: 'transform.x', atMs: 699 }] });
		again.update(-100);
		expect(editor.undo()).toBe(true);
		expect(again.active).toBe(false);
		expect(labels(harness)).toEqual(['timeline-move-keyframes']);
		expect(xOf(editor.store.get())).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 699, value: 50, easing: 'ease_out' }, { atMs: 1000, value: 100 }] });
		expect(editor.undo()).toBe(true);
		expect(editor.store.get()).toEqual(fixture());
		// Another command during a drag ends the drag first (restoring the start document).
		const third = editor.timeline.beginDrag({ kind: 'keyframes', refs: [{ nodeId: 'a', property: 'transform.x', atMs: 500 }] });
		third.update(100);
		editor.timeline.addKeyframe('b', 'opacity');
		expect(third.active).toBe(false);
		expect(labels(harness)).toEqual(['timeline-add-keyframe']);
		expect(xOf(editor.store.get())).toEqual(xOf(fixture()));
	});

	it('drags an audio clip start in document time', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		editor.seek(1200);
		const drag = editor.timeline.beginDrag({ kind: 'audio-clip', trackId: 'music', index: 0 });
		expect(drag.update(-600)).toMatchObject({ startMs: 0, deltaMs: -500 });
		// Start 2 ms: the end (1002 ms) snaps to the first scene's end (1000 ms), so the start cannot stay >= 0 and the snap is dropped.
		expect(drag.update(-498, { snap: { pxPerMs: 1 } })).toMatchObject({ startMs: 0, snappedTo: 1000 });
		drag.update(200);
		expect(drag.commit()?.label).toBe('timeline-move-audio-clip');
		expect(editor.store.get().audioTracks[0]!.clips[0]!.startMs).toBe(700);
		editor.undo();
		expect(editor.store.get().audioTracks[0]!.clips[0]!.startMs).toBe(500);
	});

	it('nudges an audio clip start by frames, coalescing repeats, never before the document start', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		const t = editor.timeline;
		// 30 fps: 500 ms is frame 15; one frame on is 533, ten back from there 200.
		expect(t.nudgeAudioClip('music', 0, 1)).toBe(533);
		expect(t.nudgeAudioClip('music', 0, -10)).toBe(200);
		expect(labels(harness)).toEqual(['timeline-nudge-audio-clip']);
		expect(t.nudgeAudioClip('music', 0, -100)).toBe(0);
		expect(editor.store.get().audioTracks[0]!.clips[0]!.startMs).toBe(0);
		expect(t.nudgeAudioClip('music', 0, -1)).toBe(0);
		expect(labels(harness)).toEqual(['timeline-nudge-audio-clip']);
		editor.undo();
		expect(editor.store.get().audioTracks[0]!.clips[0]!.startMs).toBe(500);
		expect(() => t.nudgeAudioClip('music', 9, 1)).toThrow(/not found/);
	});

	it('toggles keyframes at the playhead over a selection and seeks between keyframes', async () => {
		harness = await makeEditor(fixture());
		const { editor } = harness;
		const t = editor.timeline;
		editor.seek(500);
		expect(t.keyframesAtPlayhead(['a'])).toEqual([{ nodeId: 'a', property: 'transform.x', atMs: 500 }]);
		expect(t.toggleKeyframe(['a', 'b', 'c2'], 'transform.x')).toBe('added');
		expect(animatedProperties(findNode(editor.store.get(), 'b')!.node)).toEqual(['transform.x']);
		expect(t.toggleKeyframe(['a', 'b'], 'transform.x')).toBe('removed');
		expect(findNode(editor.store.get(), 'b')!.node.transform.x).toBe(0);
		expect(xOf(editor.store.get())).toEqual({ keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 100 }] });
		expect(labels(harness)).toEqual(['timeline-add-keyframe', 'timeline-remove-keyframe']);
		expect(t.toggleKeyframe(['c2'], 'opacity')).toBeNull();
		expect(t.seekKeyframe(1, ['a'])).toBe(800);
		expect(editor.getState().sceneLocalMs).toBe(800);
		expect(t.seekKeyframe(-1, ['a'], 'transform.x')).toBe(0);
		expect(t.seekKeyframe(-1, ['a'])).toBeNull();
		t.seekLocal(5000);
		// The end of the first scene belongs to the next one: the playhead stops 1 ms before.
		expect(editor.getState()).toMatchObject({ activeSceneId: 's1', sceneLocalMs: 999 });
		expect(() => t.pasteKeyframes('a')).toThrow(/clipboard is empty/);
		expect(keyframeValueRange('rotX')).toEqual({ min: -3600, max: 3600 });
		expect(keyframeValueRange('rotY')).toEqual({ min: -3600, max: 3600 });
		expect(keyframeValueRange('rotZ')).toEqual({ min: -3600, max: 3600 });
	});
});
