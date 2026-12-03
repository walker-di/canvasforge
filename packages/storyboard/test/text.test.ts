import { describe, expect, it } from 'vitest';
import { describeTransition, ekonteRows, markdownCell, toBeatSheet, toShotListMarkdown } from '../src/index.js';
import { documentOf, sampleBoard, scene } from './fixtures.js';

describe('toShotListMarkdown', () => {
	it('matches the snapshot in seconds', () => {
		expect(toShotListMarkdown(sampleBoard())).toMatchInlineSnapshot(`
			"# Harbour morning

			- **Size:** 1280 × 720
			- **FPS:** 24
			- **Cuts:** 4
			- **Total duration:** 9.5s (00:09.5)

			| Cut | Scene | Duration | Shot | Angle | Move | Transition | Action | Dialogue | Sound | Telop / notes |
			| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
			| 1 | Opening | 3.5s | WS | high | pan_right | — | Clouds drift over a quiet harbour. | — | SE: gulls, low wind | — |
			| 2 | Dock | 1.5s | INSERT | low | static | — | A rope \\| tightens on a post. | — | SE: creak | — |
			| 3 | Face | 2.5s | MCU | eye | dolly_in | crossfade 400 ms | She looks up and smiles. | Right on time. | BGM: soft piano | Telop: MORNING |
			| 4 | End | 2.0s | CU | — | — | slide left 600 ms | Logo card. | — | — | Telop: THE END; Reuse; Stage: outcome; Emotion: Calm |
			"
		`);
	});

	it('matches the snapshot in seconds plus frames with translated labels', () => {
		const text = toShotListMarkdown(sampleBoard(), { timing: 'sec_frames', labels: { cut: 'カット', duration: '秒数', totalDuration: undefined } });
		expect(text.split('\n').slice(5, 10)).toMatchInlineSnapshot(`
			[
			  "- **Total duration:** 9+12 (00:09.5)",
			  "",
			  "| カット | Scene | 秒数 | Shot | Angle | Move | Transition | Action | Dialogue | Sound | Telop / notes |",
			  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
			  "| 1 | Opening | 3+12 | WS | high | pan_right | — | Clouds drift over a quiet harbour. | — | SE: gulls, low wind | — |",
			]
		`);
	});

	it('falls back to positions and dashes for scenes without storyboard fields', () => {
		const text = toShotListMarkdown(documentOf([scene('a', 1000), scene('b', 1000)], { title: '  Two\nlines ' }));
		expect(text.startsWith('# Two lines\n')).toBe(true);
		expect(text).toContain('| 2 | b | 1.0s | — | — | — | — | — | — | — | — |');
		const escapedHeader = toShotListMarkdown(documentOf([scene('a', 1000)]), { labels: { cut: 'Cut|No\nX' } });
		expect(escapedHeader).toContain('| Cut\\|No X | Scene |');
	});

	it('escapes cells', () => {
		expect(markdownCell('a|b\\c\r\nd')).toBe('a\\|b\\\\c d');
		expect(markdownCell('  ')).toBe('—');
		expect(markdownCell(undefined)).toBe('—');
	});

	it('describes every transition shape', () => {
		expect(describeTransition(null)).toBe('—');
		expect(describeTransition({ kind: 'cut' })).toBe('—');
		expect(describeTransition({ kind: 'iris', durationMs: 800 })).toBe('iris 800 ms');
		expect(describeTransition({ kind: 'wipe', direction: 'diagonal', durationMs: 700 })).toBe('wipe diagonal 700 ms');
		expect(describeTransition({ kind: 'fade_color', color: '#000000', durationMs: 500 })).toBe('fade_color #000000 500 ms');
	});
});

describe('toBeatSheet', () => {
	it('matches the snapshot and is JSON-ready', () => {
		const sheet = toBeatSheet(sampleBoard());
		expect(JSON.parse(JSON.stringify(sheet))).toEqual(sheet);
		expect(sheet).toMatchSnapshot();
	});

	it('times transitions over the tail of the previous cut without changing the total (D6)', () => {
		const sheet = toBeatSheet(sampleBoard());
		expect(sheet.totalDurationMs).toBe(9500);
		expect(sheet.beats.map((beat) => beat.transitionWindow)).toEqual([null, null, { startMs: 4600, endMs: 5000 }, { startMs: 6900, endMs: 7500 }]);
		// A transition longer than the previous cut is cut to that cut's length.
		const short = toBeatSheet(documentOf([scene('a', 300), scene('b', 1000, { transitionIn: { kind: 'crossfade', durationMs: 900 } })]));
		expect(short.beats[1]!.transitionWindow).toEqual({ startMs: 0, endMs: 300 });
	});
});

describe('ekonteRows (RF-15)', () => {
	it('maps CUT, PICTURE, ACTION/CAMERA, DIALOGUE/SE/BGM and TIME', () => {
		const rows = ekonteRows(sampleBoard());
		expect(rows).toHaveLength(4);
		expect(rows[2]).toEqual({
			sceneId: 'face',
			index: 2,
			cut: '3',
			cutNumber: '3',
			name: 'Face',
			picture: { sceneId: 'face', atMs: 0, width: 1280, height: 720 },
			action: 'She looks up\nand smiles.',
			camera: { shotSize: 'MCU', cameraAngle: 'eye', cameraMove: 'dolly_in' },
			transition: { kind: 'crossfade', durationMs: 400 },
			dialogue: 'Right on time.',
			sound: 'BGM: soft piano',
			telop: 'MORNING',
			reuse: false,
			time: { startMs: 5000, endMs: 7500, durationMs: 2500 }
		});
		expect(rows[3]!.camera).toEqual({ shotSize: 'CU' });
		expect(rows[3]!.reuse).toBe(true);
	});

	it('uses the scene size, the poster time and empty texts for bare scenes', () => {
		const fade = {
			id: 'title',
			type: 'shape' as const,
			shape: 'rect' as const,
			visible: true,
			locked: false,
			transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
			opacity: 1,
			width: 10,
			height: 10,
			effects: [{ phase: 'in' as const, preset: 'fade' as const, durationMs: 500 }]
		};
		const doc = documentOf([scene('a', 2000, { width: 640, height: 480, layers: [{ id: 'l', name: 'L', visible: true, locked: false, opacity: 1, children: [fade] }] })]);
		const [row] = ekonteRows(doc);
		expect(row!.picture).toEqual({ sceneId: 'a', atMs: 500, width: 640, height: 480 });
		expect([row!.cut, row!.action, row!.dialogue, row!.sound, row!.telop]).toEqual(['1', '', '', '', '']);
		expect(row!.camera).toEqual({});
		expect(row!.transition).toBeNull();
	});
});
