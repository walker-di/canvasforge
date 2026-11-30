import type { CFDocument, Node, Scene } from '@canvasforge/editor';

/** Font files of the demo document, by asset id (URLs the asset loader fetches). */
export interface DemoFonts {
	/** Inter 400 (woff2). */
	regular: string;
	/** Inter 700 (woff2). */
	bold: string;
}

const W = 1280;
const H = 720;

const identity = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 };

function at(x: number, y: number, extra: Partial<typeof identity> = {}) {
	return { ...identity, x, y, ...extra };
}

/** Readable layer name from an id: `cover-sun` → `Sun`, `shapes-tag-a` → `Tag a` (the Studio's status line shows it). */
function label(id: string): string {
	const words = id.split('-').slice(1).join(' ');
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function shape(id: string, kind: 'rect' | 'ellipse' | 'polygon' | 'star', x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Node {
	return { id, name: label(id), type: 'shape', shape: kind, visible: true, locked: false, transform: at(x, y), opacity: 1, width: w, height: h, ...extra } as Node;
}

function text(id: string, value: string, x: number, y: number, width: number, size: number, weight: number, fill: string, align: 'left' | 'center' = 'left'): Node {
	return {
		id,
		name: label(id),
		type: 'text',
		visible: true,
		locked: false,
		transform: at(x, y),
		opacity: 1,
		width,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align, lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: size, fontWeight: weight, italic: false, fill, letterSpacing: 0 }
	};
}

function group(id: string, name: string, children: Node[]): Node {
	return { id, type: 'group', name, visible: true, locked: false, transform: at(0, 0), opacity: 1, children };
}

function scene(id: string, name: string, background: string, children: Node[], extra: Partial<Scene> = {}): Scene {
	return { id, name, background, durationMs: 3000, layers: [{ id: `${id}-content`, name: 'Content', visible: true, locked: false, opacity: 1, children }], ...extra };
}

/**
 * The Studio demo: three 1280×720 scenes of shapes and text with a cut, a
 * crossfade and a slide. Text uses Inter (OFL) from `fonts`. Scenes 1 and 2
 * each hold a group, a rotated node and an ellipse, so selection, handles,
 * rotation and grouping (CF-201) can be tried on them.
 */
export function demoDocument(fonts: DemoFonts): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'studio-demo',
		title: 'CanvasForge demo',
		width: W,
		height: H,
		fps: 30,
		background: '#ffffff',
		fonts: [
			{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter-400' },
			{ family: 'Inter', weight: 700, style: 'normal', assetId: 'inter-700' }
		],
		assets: {
			'inter-400': { id: 'inter-400', kind: 'font', src: fonts.regular, mime: 'font/woff2' },
			'inter-700': { id: 'inter-700', kind: 'font', src: fonts.bold, mime: 'font/woff2' }
		},
		variables: {},
		scenes: [
			scene('cover', 'Cover', '#101522', [
				shape('cover-band', 'rect', 0, 520, W, 200, {
					fill: { type: 'linear', angle: 0, stops: [{ offset: 0, color: '#3446c7' }, { offset: 1, color: '#9a3fc4' }] }
				}),
				shape('cover-sun', 'ellipse', 900, 120, 260, 260, { fill: '#ffb547' }),
				// Rotated 18° about its centre (anchor 0.5, so x/y is the centre).
				shape('cover-star', 'star', 1155, 465, 90, 90, {
					fill: '#ffffff',
					points: 5,
					innerRatio: 0.45,
					transform: at(1155, 465, { rotation: 18, anchorX: 0.5, anchorY: 0.5 })
				}),
				group('cover-heading', 'Heading', [
					text('cover-title', 'CanvasForge', 96, 200, 800, 112, 700, '#ffffff'),
					text('cover-subtitle', 'An open-source engine for design and video editors', 100, 350, 760, 36, 400, '#c9d1e6')
				])
			]),
			scene(
				'shapes',
				'Shapes',
				'#f4f1ea',
				[
					shape('shapes-rect', 'rect', 140, 200, 280, 280, { fill: '#3446c7', cornerRadius: 36 }),
					shape('shapes-ellipse', 'ellipse', 500, 200, 280, 280, { fill: '#e0533d' }),
					shape('shapes-polygon', 'polygon', 1000, 340, 280, 280, {
						fill: '#2f9e6e',
						points: 6,
						stroke: { color: '#14532d', width: 8, join: 'round' },
						transform: at(1000, 340, { rotation: 15, anchorX: 0.5, anchorY: 0.5 })
					}),
					group('shapes-tags', 'Tags', [
						shape('shapes-tag-a', 'rect', 140, 110, 120, 40, { fill: '#1b1d22', cornerRadius: 20 }),
						shape('shapes-tag-b', 'ellipse', 280, 110, 40, 40, { fill: '#e0533d' })
					]),
					text('shapes-caption', 'Shapes and text, described by one JSON document', 140, 560, 1000, 40, 700, '#1b1d22', 'center')
				],
				{ transitionIn: { kind: 'crossfade', durationMs: 600, easing: 'ease_in_out' } }
			),
			scene(
				'timeline',
				'Timeline',
				'#0d3b3a',
				[
					shape('timeline-track', 'rect', 140, 420, 1000, 16, { fill: '#2b6e6b', cornerRadius: 8 }),
					shape('timeline-clip-a', 'rect', 140, 400, 300, 56, { fill: '#ffd166', cornerRadius: 12 }),
					shape('timeline-clip-b', 'rect', 470, 400, 420, 56, { fill: '#06d6a0', cornerRadius: 12 }),
					shape('timeline-clip-c', 'rect', 920, 400, 220, 56, { fill: '#ef476f', cornerRadius: 12 }),
					text('timeline-title', 'Scenes, transitions and export', 140, 200, 1000, 72, 700, '#ffffff'),
					text('timeline-hint', 'Press Space to play, Page Up / Page Down to switch scenes', 140, 520, 1000, 30, 400, '#bfe3df')
				],
				{ transitionIn: { kind: 'slide', direction: 'left', durationMs: 500, easing: 'ease_out' } }
			)
		],
		audioTracks: []
	};
}
