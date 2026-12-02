// Test documents of @canvasforge/react (CF-502). Types only from the editor: the SSR test imports this in
// Node without loading the editor module.
import type { CFDocument, FrameScheduler, Node, Scene } from '@canvasforge/editor';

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

/** Two 1-second 64×48 scenes, "Red" then "Blue" (crossfade in), 30 fps. */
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
