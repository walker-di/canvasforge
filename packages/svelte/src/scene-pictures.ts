import type { CFDocument, Editor } from '@canvasforge/editor';

/** A scene picture of {@link ScenePictures}: an object URL once drawn, or `failed`. */
export interface ScenePicture {
	readonly url: string | null;
	readonly failed: boolean;
}

/** What to draw: a scene at a scene-local time (storyboard `ekonteRows(doc)[i].picture`). */
export interface PictureRequest {
	readonly sceneId: string;
	readonly atMs: number;
}

/** Small pictures of scenes for the Board and Ekonte views, drawn by the editor's PNG export. */
export interface ScenePictures {
	/** Ask for pictures of these scenes; only scenes whose picture inputs changed are drawn again. */
	update(document: CFDocument, requests: readonly PictureRequest[]): void;
	/** The picture of a scene, or `undefined` before it was asked for. */
	get(sceneId: string): ScenePicture | undefined;
	/** Revoke every object URL and stop drawing. */
	destroy(): void;
}

interface Entry {
	key: readonly unknown[];
	url: string | null;
	failed: boolean;
}

/** The inputs a scene's picture depends on (frozen documents: identity says whether a part changed). */
function pictureKey(document: CFDocument, sceneId: string, atMs: number, preview: unknown): readonly unknown[] | null {
	const scene = document.scenes.find((item) => item.id === sceneId);
	if (!scene) return null;
	return [scene.layers, scene.background, scene.width, scene.height, scene.camera, atMs, document.assets, document.variables, document.fonts, document.width, document.height, document.background, preview];
}

/** The values a picture shows: the stage's template preview when one is on, else every variable's default (not the `{{name}}` placeholders). */
function pictureValues(document: CFDocument, preview: Readonly<Record<string, string>> | null): Readonly<Record<string, string>> {
	if (preview) return preview;
	return Object.fromEntries(Object.entries(document.variables).map(([name, variable]) => [name, variable.default]));
}

function sameKey(a: readonly unknown[], b: readonly unknown[]): boolean {
	return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

/**
 * Draws scene pictures one at a time through `editor.export.png` (JPEG, at
 * `width` CSS px wide times the device pixel ratio, at the requested
 * scene-local time) and calls `onchange` when one is ready. Template text
 * shows the stage's preview values when a preview is on, otherwise each
 * variable's default. A picture is drawn again only when what it shows
 * changed: the scene's layers, background, size or camera, the time, the
 * document's assets, variables, fonts, size or background, or the template
 * preview (storyboard text edits do not redraw it). Call `update` again
 * after a template preview change. Requests made while drawing are coalesced; a failed picture is
 * not retried until its inputs change.
 */
export function createScenePictures(editor: Editor, options: { width: number; onchange: () => void }): ScenePictures {
	const entries = new Map<string, Entry>();
	let pending: { document: CFDocument; requests: readonly PictureRequest[] } | null = null;
	let running = false;
	let destroyed = false;

	async function drain(): Promise<void> {
		if (running) return;
		running = true;
		try {
			while (pending && !destroyed) {
				const { document, requests } = pending;
				pending = null;
				for (const request of requests) {
					if (destroyed || pending) break;
					const preview = editor.getState().templatePreview;
					const key = pictureKey(document, request.sceneId, request.atMs, preview);
					if (!key) continue;
					const current = entries.get(request.sceneId);
					if (current && sameKey(current.key, key)) continue;
					const scene = document.scenes.find((item) => item.id === request.sceneId)!;
					const sceneWidth = scene.width ?? document.width;
					const ratio = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? Math.min(devicePixelRatio, 2) : 1;
					const scale = Math.min(1, (options.width * ratio) / sceneWidth);
					let url: string | null = null;
					let failed = false;
					try {
						const blob = await editor.export.png({ sceneId: request.sceneId, atMs: request.atMs, scale, format: 'jpeg', variables: pictureValues(document, preview) });
						if (!destroyed) url = URL.createObjectURL(blob);
					} catch {
						// The scene may have been removed, or the editor destroyed, while it was drawn.
						failed = true;
					}
					if (destroyed) {
						if (url) URL.revokeObjectURL(url);
						return;
					}
					const previous = entries.get(request.sceneId);
					if (previous?.url) URL.revokeObjectURL(previous.url);
					entries.set(request.sceneId, { key, url, failed });
					options.onchange();
				}
			}
		} finally {
			running = false;
		}
	}

	return {
		update(document, requests) {
			if (destroyed) return;
			// Forget scenes that are gone.
			const wanted = new Set(requests.map((request) => request.sceneId));
			for (const [sceneId, entry] of entries) {
				if (wanted.has(sceneId)) continue;
				if (entry.url) URL.revokeObjectURL(entry.url);
				entries.delete(sceneId);
			}
			pending = { document, requests };
			void drain();
		},
		get(sceneId) {
			return entries.get(sceneId);
		},
		destroy() {
			destroyed = true;
			pending = null;
			for (const entry of entries.values()) if (entry.url) URL.revokeObjectURL(entry.url);
			entries.clear();
		}
	};
}
