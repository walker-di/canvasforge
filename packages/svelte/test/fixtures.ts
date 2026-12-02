import { createMemoryAssetLoader, type CFDocument, type FrameScheduler, type Node, type Scene } from '@canvasforge/editor';

/** A full-canvas rectangle. */
function fill(id: string, color: string): Node {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 64,
		height: 48,
		fill: color
	};
}

function scene(id: string, name: string, color: string, extra: Partial<Scene> = {}): Scene {
	return { id, name, durationMs: 1000, layers: [{ id: `${id}-layer`, name: 'Content', visible: true, locked: false, opacity: 1, children: [fill(`${id}-fill`, color)] }], ...extra };
}

/** Two 1-second scenes, "Red" then "Blue" (crossfade in). */
export function twoScenes(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Two scenes',
		width: 64,
		height: 48,
		fps: 30,
		background: '#000000',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [scene('red', 'Red', '#ff0000'), scene('blue', 'Blue', '#0000ff', { transitionIn: { kind: 'crossfade', durationMs: 300 } })],
		audioTracks: []
	};
}

/** An empty asset loader. */
export const noAssets = createMemoryAssetLoader({});

/** A font loader with nothing to load. */
export const noFonts = { ensure: async (): Promise<void> => {} };

/** A frame scheduler that never fires on its own; `frame(now)` runs the waiting callbacks. */
export function manualScheduler(): FrameScheduler & { frame(nowMs: number): void } {
	let next = 1;
	const queue = new Map<number, (now: number) => void>();
	return {
		request(cb) {
			const handle = next++;
			queue.set(handle, cb);
			return handle;
		},
		cancel(handle) {
			queue.delete(handle);
		},
		frame(nowMs) {
			const callbacks = [...queue.values()];
			queue.clear();
			for (const cb of callbacks) cb(nowMs);
		}
	};
}

function box(id: string, x: number, y: number, width: number, height: number, color: string, extra: Record<string, unknown> = {}): Node {
	return {
		id,
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: { x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width,
		height,
		fill: color,
		...extra
	} as Node;
}

/**
 * A 400×200 document for stage editing. Scene "Edit": rect `a` (40,40 80×40, "Box A"),
 * rect `b` (200,40 80×40, "Box B"), ellipse `e` (300,110 60×60) and group `g` at (40,120)
 * holding `c1` (0,0 40×40) and `c2` (50,0 40×40). Scene "Other": rect `z`.
 */
export function editingScenes(): CFDocument {
	const group: Node = {
		id: 'g',
		type: 'group',
		name: 'Pair',
		visible: true,
		locked: false,
		transform: { x: 40, y: 120, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		children: [box('c1', 0, 0, 40, 40, '#7c3aed'), box('c2', 50, 0, 40, 40, '#db2777')]
	};
	return {
		schemaVersion: '1.0',
		id: 'edit-doc',
		title: 'Editing',
		width: 400,
		height: 200,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: {},
		scenes: [
			{
				id: 'edit',
				name: 'Edit',
				durationMs: 1000,
				layers: [
					{
						id: 'edit-layer',
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							box('a', 40, 40, 80, 40, '#ef4444', { name: 'Box A' }),
							box('b', 200, 40, 80, 40, '#22c55e', { name: 'Box B' }),
							box('e', 300, 110, 60, 60, '#f59e0b', { shape: 'ellipse' }),
							group
						]
					}
				]
			},
			scene('other', 'Other', '#0000ff')
		],
		audioTracks: []
	};
}

function photo(id: string, x: number, y: number, assetId: string, extra: Record<string, unknown> = {}): Node {
	return {
		id,
		type: 'image',
		visible: true,
		locked: false,
		transform: { x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		assetId,
		width: 160,
		height: 80,
		fit: 'cover',
		...extra
	} as Node;
}

/**
 * A 400×200 document for crop (CF-203). Image `p` "Photo" (40,40 160×80, cover) over a 640×160
 * asset (its extent is 320×80: horizontal travel only), image `n` "No size" (220,40) whose asset
 * declares no size, locked image `l` (220,120), and rect `r` (40,140 40×40).
 */
export function cropScenes(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'crop-doc',
		title: 'Cropping',
		width: 400,
		height: 200,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {
			wide: { id: 'wide', kind: 'image', src: 'asset:wide.png', mime: 'image/png', width: 640, height: 160 },
			unsized: { id: 'unsized', kind: 'image', src: 'asset:unsized.png', mime: 'image/png' }
		},
		variables: {},
		scenes: [
			{
				id: 'crop',
				name: 'Crop',
				durationMs: 1000,
				layers: [
					{
						id: 'crop-layer',
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							photo('p', 40, 40, 'wide', { name: 'Photo' }),
							photo('n', 220, 40, 'unsized', { name: 'No size' }),
							photo('l', 220, 120, 'wide', { name: 'Locked', locked: true, height: 60 }),
							box('r', 40, 140, 40, 40, '#22c55e')
						]
					}
				]
			}
		],
		audioTracks: []
	};
}

/** Three 1-second storyboard cuts at 24 fps: "Wide" (no captions), "Close" (crossfade 400 ms in, telop + dialogue), "End" (slide in, telop). Synthetic copy. */
export function storyboardScenes(): CFDocument {
	const meta = (cutNumber: string, extra: Record<string, unknown> = {}) => ({ cutNumber, action: '', dialogue: '', sound: '', telop: '', ...extra });
	return {
		...twoScenes(),
		id: 'board',
		title: 'Storyboard test',
		fps: 24,
		scenes: [
			scene('wide', 'Wide', '#d04040', { storyboard: meta('1', { shotSize: 'WS', cameraMove: 'pan_right', action: 'A field at dawn.' }) }),
			scene('close', 'Close', '#4060d0', { transitionIn: { kind: 'crossfade', durationMs: 400 }, storyboard: meta('2', { shotSize: 'CU', action: 'She turns.', dialogue: 'Ready?', sound: 'SE: wind', telop: 'DAWN' }) }),
			scene('end', 'End', '#40a060', { transitionIn: { kind: 'slide', direction: 'left', durationMs: 300 }, storyboard: meta('3', { telop: 'THE END', reuse: true }) })
		]
	};
}
