// CF-403 follow-up: scenePosterMs, the settled still time PDF pages are drawn at.
import { describe, expect, it } from 'vitest';
import { POSTER_KEYFRAME_SHARE, isInsideClipWindow, proceduralPrimitives, resolveNodeState, resolveTemplate, scenePosterMs, type AudioNode, type EffectRef, type Layer, type Node, type ProceduralNode } from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function procedural(preset: ProceduralNode['preset'], params: ProceduralNode['params'] = {}, extra: Partial<ProceduralNode> = {}): ProceduralNode {
	return { id: `p-${preset}`, type: 'procedural', visible: true, locked: false, transform: { ...identity }, opacity: 1, width: 400, height: 300, preset, seed: 7, params, ...extra };
}

const fx = (...effects: EffectRef[]): { effects: EffectRef[] } => ({ effects });
const poster = (children: Node[], extra: Parameters<typeof scene>[3] = {}, durationMs = 3000): number => scenePosterMs(doc([scene('s', durationMs, children, extra)]), 's');

describe('scenePosterMs', () => {
	it('is 0 when nothing enters (static content, loops only, a camera move)', () => {
		expect(poster([])).toBe(0);
		expect(poster([rect('a'), rect('b', fx({ phase: 'loop', preset: 'float' }))])).toBe(0);
		const camera = { rect: { keyframes: [{ atMs: 0, value: { x: 0, y: 0, w: 1, h: 1 } }, { atMs: 3000, value: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } }] } };
		expect(poster([rect('a')], { camera })).toBe(0);
		// Particles and spectra draw a full field from their first frame.
		expect(poster([procedural('particles'), procedural('spectrum')])).toBe(0);
	});

	it('waits for every in effect: delay and duration, typewriter and bounce included', () => {
		expect(poster([rect('a', fx({ phase: 'in', preset: 'fade' }))])).toBe(500);
		expect(poster([rect('a', fx({ phase: 'in', preset: 'zoom', durationMs: 500 })), rect('b', fx({ phase: 'in', preset: 'slide_up', durationMs: 600, delayMs: 300 }))])).toBe(900);
		expect(poster([rect('a', fx({ phase: 'in', preset: 'bounce', durationMs: 1200 }))])).toBe(1200);
		const text: Node = { id: 't', type: 'text', visible: true, locked: false, transform: { ...identity }, opacity: 1, text: 'Hello', width: 200, height: 40, fontFamily: 'Inter', fontSize: 20, fontWeight: 400, lineHeight: 1.2, align: 'left', fill: '#ffffff', effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1500 }] } as Node;
		expect(poster([text])).toBe(1500);
		const state = resolveNodeState(text, 1500, 3000);
		expect(state.visibleChars ?? 5).toBe(5);
		// Typewriter draws only on text: on a shape it does not count.
		expect(poster([rect('a', fx({ phase: 'in', preset: 'typewriter', durationMs: 1500 }))])).toBe(0);
		// Off the frame grid: rounded up to the next frame (30 fps).
		expect(poster([rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 510 }))])).toBe(533);
		// At the poster time every in effect is complete.
		const nodes = [rect('a', fx({ phase: 'in', preset: 'zoom', durationMs: 500 })), rect('b', fx({ phase: 'in', preset: 'slide_up', durationMs: 600, delayMs: 300 }))];
		const at = poster(nodes);
		for (const node of nodes) expect(resolveNodeState(node, at, 3000)).toMatchObject({ opacity: 1, y: 0, scaleX: 1 });
	});

	it('does not wait for the incoming transition (the scene is held at local 0 while it plays)', () => {
		const withTransition = scenePosterMs(doc([scene('a', 3000), scene('b', 3000, [rect('r', fx({ phase: 'in', preset: 'fade' }))], { transitionIn: { kind: 'fade', durationMs: 800 } })]), 'b');
		expect(withTransition).toBe(500);
	});

	it('shows nodes whose clip window starts later, and leaves out the ones that start during the exit', () => {
		expect(poster([rect('a'), rect('b', { clip: { startMs: 1000, durationMs: 2000 } })])).toBe(1000);
		// An in effect runs from the clip start.
		expect(poster([rect('b', { clip: { startMs: 1000, durationMs: 2000 }, ...fx({ phase: 'in', preset: 'fade', durationMs: 400 }) })])).toBe(1400);
		// A group's clip delays its children; a child's effects count (in the child's own window, as evalEffects times them).
		const group = (durationMs: number): Node => ({ id: 'g', type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, clip: { startMs: 600, durationMs: 2400 }, children: [rect('c', fx({ phase: 'in', preset: 'fade', durationMs }))] }) as Node;
		expect(poster([group(300)])).toBe(600);
		expect(poster([group(900)])).toBe(900);
		// A node appearing once the outgoing transition runs belongs to the exit.
		const document = doc([scene('a', 3000, [rect('r'), rect('late', { clip: { startMs: 2600, durationMs: 400 } })]), scene('b', 3000, [], { transitionIn: { kind: 'fade', durationMs: 600 } })]);
		expect(scenePosterMs(document, 'a')).toBe(0);
		// Hidden nodes and hidden or guide layers do not count.
		expect(poster([rect('h', { visible: false, ...fx({ phase: 'in', preset: 'fade', durationMs: 900 }) })])).toBe(0);
		const layered = scene('s', 3000, []);
		layered.layers = [
			{ id: 'hidden', name: 'Hidden', visible: false, locked: false, opacity: 1, children: [rect('x', fx({ phase: 'in', preset: 'fade', durationMs: 900 }))] },
			{ id: 'guide', name: 'Guide', visible: true, locked: false, opacity: 1, role: 'guide', children: [rect('y', fx({ phase: 'in', preset: 'fade', durationMs: 900 }))] }
		];
		expect(scenePosterMs(doc([layered]), 's')).toBe(0);
	});

	it("waits for a bar chart's grow-in (every bar, staggered) from its clip start", () => {
		const chart = procedural('bar-chart', { values: '4, 7, 3, 9, 6', growMs: 800, staggerMs: 80 });
		// 800 + 4 * 80 = 1120 ms, up to the next 30 fps frame.
		const at = poster([chart]);
		expect(at).toBe(1133);
		const full = proceduralPrimitives(chart, 3000).primitives;
		expect(proceduralPrimitives(chart, at).primitives).toEqual(full);
		expect(proceduralPrimitives(chart, 0).primitives.filter((primitive) => primitive.kind === 'rect').length).toBe(1); // the axis only
		expect(poster([procedural('bar-chart', { growMs: 0 })])).toBe(0);
		expect(poster([{ ...chart, clip: { startMs: 500, durationMs: 2500 } }])).toBe(1633);
	});

	it(`counts keyframes up to ${POSTER_KEYFRAME_SHARE * 100} % of the scene`, () => {
		const entrance = rect('a', { opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 700, value: 1 }] } });
		expect(poster([entrance])).toBe(700);
		const drift = rect('b', { transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 3000, value: 200 }] } } });
		expect(poster([drift])).toBe(1500);
		const blur = rect('c', { filters: [{ type: 'blur', strength: { keyframes: [{ atMs: 0, value: 20 }, { atMs: 400, value: 0 }] } }] });
		expect(poster([blur])).toBe(400);
	});

	it('stays before the first out effect, the outgoing transition and the last frame', () => {
		// The entrance would settle at 2000; the fade out starts at 3000 - 600 = 2400: no clamp.
		expect(poster([rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 2000 }, { phase: 'out', preset: 'fade', durationMs: 600 }))])).toBe(2000);
		// Settling at 2600 is after another node's out fade starts at 2500: the bound wins.
		expect(poster([rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 2600 })), rect('b', fx({ phase: 'out', preset: 'fade', durationMs: 500 }))])).toBe(2500);
		// The next scene's transition plays over this scene's last 800 ms.
		const document = doc([scene('a', 3000, [rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 2600 }))]), scene('b', 3000, [], { transitionIn: { kind: 'wipe', durationMs: 800 } })]);
		expect(scenePosterMs(document, 'a')).toBe(2200);
		// A cut does not.
		const cut = doc([scene('a', 3000, [rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 2600 }))]), scene('b', 3000, [], { transitionIn: { kind: 'cut', durationMs: 0 } })]);
		expect(scenePosterMs(cut, 'a')).toBe(2600);
		// Never past the last frame (3000 ms at 30 fps: frame 89 at 2967 ms).
		expect(poster([rect('a', fx({ phase: 'in', preset: 'fade', durationMs: 5000 }))])).toBe(2967);
		// A transition as long as the scene leaves only the start.
		const whole = doc([scene('a', 1000, [rect('a', fx({ phase: 'in', preset: 'fade' }))]), scene('b', 3000, [], { transitionIn: { kind: 'fade', durationMs: 2000 } })]);
		expect(scenePosterMs(whole, 'a')).toBe(0);
	});

	it('treats keyframes that leave the settled state as an exit, not an entrance', () => {
		// In over 0..500, held, out over 1500..2000: the end of the entrance, where the node is fully visible.
		const inOut = rect('a', { opacity: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 500, value: 1 }, { atMs: 1500, value: 1 }, { atMs: 2000, value: 0 }] } });
		for (const duration of [4000, 6000]) {
			const at = poster([inOut], {}, duration);
			expect(at).toBe(500);
			expect(resolveNodeState(inOut, at, duration).opacity).toBe(1);
		}
		// A keyframed fade out bounds the poster like an out effect: another node's 2000 ms fade in is cut at its start.
		const fadeOut = rect('b', { opacity: { keyframes: [{ atMs: 0, value: 1 }, { atMs: 1500, value: 1 }, { atMs: 2000, value: 0 }] } });
		expect(poster([fadeOut, rect('c', fx({ phase: 'in', preset: 'fade', durationMs: 2000 }))], {}, 4000)).toBe(1500);
		// Alone, a keyframed exit is no entrance: the scene start.
		expect(poster([fadeOut], {}, 4000)).toBe(0);
		// Scale to 0, blur rising, a move after a hold: exits.
		const scaleOut = rect('d', { transform: { ...identity, scaleX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 400, value: 1 }, { atMs: 1200, value: 0 }] } } });
		expect(poster([scaleOut], {}, 4000)).toBe(400);
		const blurOut = rect('e', { filters: [{ type: 'blur', strength: { keyframes: [{ atMs: 0, value: 10 }, { atMs: 300, value: 0 }, { atMs: 900, value: 0 }, { atMs: 1300, value: 12 }] } }] });
		expect(poster([blurOut], {}, 4000)).toBe(300);
		const slideOff = rect('f', { transform: { ...identity, x: { keyframes: [{ atMs: 0, value: -200 }, { atMs: 600, value: 100 }, { atMs: 1400, value: 100 }, { atMs: 1800, value: 900 }] } } });
		expect(poster([slideOff], {}, 4000)).toBe(600);
		const spinAway = rect('g', { transform: { ...identity, rotation: { keyframes: [{ atMs: 0, value: -90 }, { atMs: 700, value: 0 }, { atMs: 1000, value: 0 }, { atMs: 1300, value: 180 }] } } });
		expect(poster([spinAway], {}, 4000)).toBe(700);
		// Moves without a hold are one entrance, turns included (an overshoot settling back); a scale between non-zero
		// values is a move.
		const overshoot = rect('i', { transform: { ...identity, y: { keyframes: [{ atMs: 0, value: 340 }, { atMs: 900, value: 400 }, { atMs: 1200, value: 380 }] } } });
		expect(poster([overshoot], {}, 4000)).toBe(1200);
		const glide = rect('h', { transform: { ...identity, x: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 300, value: 50 }, { atMs: 900, value: 80 }] }, scaleY: { keyframes: [{ atMs: 0, value: 1.2 }, { atMs: 800, value: 1 }] } } });
		expect(poster([glide], {}, 4000)).toBe(900);
	});

	it('treats a clip window that ends inside the scene as an exit', () => {
		// A cuts out at 1500; B settles at 1700: the last frame before A's end, where A is still drawn.
		const a = rect('a', { clip: { startMs: 0, durationMs: 1500 } });
		const b = rect('b', fx({ phase: 'in', preset: 'fade', delayMs: 1200, durationMs: 500 }));
		const at = poster([a, b], {}, 4000);
		expect(at).toBe(1467);
		expect(isInsideClipWindow(a, at, 4000)).toBe(true);
		const title = rect('title', { clip: { startMs: 0, durationMs: 1000 } });
		const late = poster([title, rect('c', fx({ phase: 'in', preset: 'fade', durationMs: 2000 }))], {}, 6000);
		expect(late).toBe(967);
		expect(resolveNodeState(title, late, 6000).visible).toBe(true);
		// A group's window ends its children too.
		const group: Node = { id: 'g', type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, clip: { startMs: 0, durationMs: 1000 }, children: [rect('k')] } as Node;
		expect(poster([group, rect('c', fx({ phase: 'in', preset: 'fade', durationMs: 2000 }))], {}, 6000)).toBe(967);
		// A window that runs to the scene's end is no exit.
		expect(poster([rect('d', { clip: { startMs: 0, durationMs: 4000 } }), b], {}, 4000)).toBe(1700);
	});

	it('ignores audio nodes (never drawn)', () => {
		const sfx: AudioNode = { id: 'sfx', type: 'audio', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId: 'snd', trimInMs: 0, volume: 1, clip: { startMs: 3000, durationMs: 500 }, effects: [{ phase: 'in', preset: 'fade', durationMs: 400 }] };
		const a = rect('a', { clip: { startMs: 0, durationMs: 2500 } });
		expect(poster([a, sfx], {}, 4000)).toBe(0);
		expect(poster([a], {}, 4000)).toBe(0);
	});

	it('counts the mask targets of drawn nodes, from hidden and guide layers too', () => {
		const target = (visible = true): Node => rect('m', { visible, transform: { ...identity, scaleX: { keyframes: [{ atMs: 0, value: 0 }, { atMs: 1000, value: 1 }] } } });
		const content = rect('c', { mask: { nodeId: 'm' } });
		const masked = (layerExtra: Partial<Layer>, mask: Node = target()): number => {
			const s = scene('s', 4000, [content]);
			s.layers.push({ id: 'masks', name: 'Masks', visible: true, locked: false, opacity: 1, children: [mask], ...layerExtra });
			return scenePosterMs(doc([s]), 's');
		};
		expect(masked({ role: 'guide' })).toBe(1000);
		expect(masked({ visible: false })).toBe(1000);
		expect(masked({})).toBe(1000);
		// A hidden target covers nothing whenever: it does not count; nor does an unused mask shape.
		expect(masked({ role: 'guide' }, target(false))).toBe(0);
		const unused = scene('s', 4000, [rect('c')]);
		unused.layers.push({ id: 'masks', name: 'Masks', visible: true, locked: false, opacity: 1, role: 'guide', children: [target()] });
		expect(scenePosterMs(doc([unused]), 's')).toBe(0);
	});

	it('times a template-bound chart by its resolved values (pass the document as drawn)', () => {
		const chart = procedural('bar-chart', { values: '{{ sales }}', growMs: 1200, staggerMs: 120 });
		const template = doc([scene('s', 4000, [chart])], { variables: { sales: { type: 'text', default: '3, 5, 4, 7, 6, 9' } } });
		const resolved = resolveTemplate(template, null);
		expect(scenePosterMs(resolved, 's')).toBe(1800);
		const node = resolved.scenes[0]!.layers[0]!.children[0] as ProceduralNode;
		expect(proceduralPrimitives(node, 1800).primitives).toEqual(proceduralPrimitives(node, 3999).primitives);
	});

	it('is deterministic and rejects an unknown scene', () => {
		const document = doc([scene('s', 3000, [procedural('bar-chart'), rect('a', fx({ phase: 'in', preset: 'zoom', delayMs: 200 }))])]);
		const first = scenePosterMs(document, 's');
		expect(scenePosterMs(structuredClone(document), 's')).toBe(first);
		expect(scenePosterMs(document, 's')).toBe(first);
		expect(Number.isInteger(first)).toBe(true);
		expect(() => scenePosterMs(document, 'nope')).toThrow(/nope/);
	});
});
