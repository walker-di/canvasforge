// Test helpers of @canvasforge/react (CF-502): a react-dom/client root inside `act`, and a renderer
// factory that counts the Pixi renderers (and so the WebGL contexts) editors create and destroy.
import { createRenderer, type Renderer, type RendererOptions } from '@canvasforge/renderer-pixi';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Rendered {
	container: HTMLElement;
	root: Root;
	rerender(element: ReactElement): Promise<void>;
	unmount(): Promise<void>;
}

const mounted = new Set<Rendered>();

/** Render `element` into a fresh 640×400 container in a new root. */
export async function render(element: ReactElement): Promise<Rendered> {
	const container = document.createElement('div');
	container.style.width = '640px';
	container.style.height = '400px';
	container.style.display = 'flex';
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => root.render(element));
	let gone = false;
	const rendered: Rendered = {
		container,
		root,
		rerender: (next) => act(async () => root.render(next)),
		async unmount() {
			if (gone) return;
			gone = true;
			mounted.delete(rendered);
			await act(async () => root.unmount());
			container.remove();
		}
	};
	mounted.add(rendered);
	return rendered;
}

/** Unmount whatever a test left mounted. */
export async function cleanup(): Promise<void> {
	for (const rendered of [...mounted]) await rendered.unmount();
}

/** A renderer factory over renderer-pixi's `createRenderer` that records every renderer and whether it was destroyed. */
export function countingRenderers(): { factory: (options: RendererOptions) => Promise<Renderer>; created: Renderer[]; live(): Renderer[] } {
	const created: Renderer[] = [];
	const destroyed = new Set<Renderer>();
	return {
		created,
		async factory(options) {
			const renderer = await createRenderer(options);
			created.push(renderer);
			const destroy = renderer.destroy.bind(renderer);
			renderer.destroy = () => {
				destroyed.add(renderer);
				destroy();
			};
			return renderer;
		},
		live: () => created.filter((renderer) => !destroyed.has(renderer))
	};
}
