import type { CFDocument, Scene, StoryboardMeta } from '@canvasforge/core';

/** A scene with one empty layer. */
export function scene(id: string, durationMs: number, extra: Partial<Scene> = {}): Scene {
	return { id, name: id, durationMs, layers: [{ id: `${id}-layer`, name: 'Layer 1', visible: true, locked: false, opacity: 1, children: [] }], ...extra };
}

export function meta(cutNumber: string, extra: Partial<StoryboardMeta> = {}): StoryboardMeta {
	return { cutNumber, action: '', dialogue: '', sound: '', telop: '', ...extra };
}

export function documentOf(scenes: Scene[], extra: Partial<CFDocument> = {}): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc',
		title: 'Storyboard',
		width: 1280,
		height: 720,
		fps: 24,
		background: '#000000',
		fonts: [],
		assets: {},
		variables: {},
		scenes,
		audioTracks: [],
		...extra
	};
}

/** Four cuts with full storyboard fields, a crossfade into cut 3 and a slide into cut 4. Synthetic copy. */
export function sampleBoard(): CFDocument {
	return documentOf(
		[
			scene('opening', 3500, {
				name: 'Opening',
				storyboard: meta('1', { shotSize: 'WS', cameraAngle: 'high', cameraMove: 'pan_right', action: 'Clouds drift over a quiet harbour.', sound: 'SE: gulls, low wind' })
			}),
			scene('dock', 1500, {
				name: 'Dock',
				storyboard: meta('2', { shotSize: 'INSERT', cameraAngle: 'low', cameraMove: 'static', action: 'A rope | tightens on a post.', sound: 'SE: creak' })
			}),
			scene('face', 2500, {
				name: 'Face',
				transitionIn: { kind: 'crossfade', durationMs: 400 },
				storyboard: meta('3', {
					shotSize: 'MCU',
					cameraAngle: 'eye',
					cameraMove: 'dolly_in',
					action: 'She looks up\nand smiles.',
					dialogue: 'Right on time.',
					sound: 'BGM: soft piano',
					telop: 'MORNING'
				})
			}),
			scene('end', 2000, {
				name: 'End',
				transitionIn: { kind: 'slide', direction: 'left', durationMs: 600 },
				storyboard: meta('4', { shotSize: 'CU', reuse: true, action: 'Logo card.', telop: 'THE END', ux: { stage: 'outcome', emotion: 'Calm' } })
			})
		],
		{ title: 'Harbour morning' }
	);
}
