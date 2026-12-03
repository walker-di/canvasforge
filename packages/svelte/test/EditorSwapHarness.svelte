<!--
Test harness: mounts a single Svelte component with a reactive `editor` prop and exposes `setEditor`
to swap from `editorA` to `editorB` cleanly without unmounting.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import {
		AnimaticPlayer,
		BoardView,
		EkonteView,
		ElementsPanel,
		Inspector,
		LayersPanel,
		TemplatesPanel,
		Timeline
	} from '../src/index.js';

	export type HarnessKind = 'layers' | 'inspector' | 'elements' | 'templates' | 'timeline' | 'board' | 'ekonte' | 'animatic';

	interface Props {
		editor: Editor;
		kind: HarnessKind;
		pictures?: boolean;
	}

	const { editor: initialEditor, kind, pictures = false }: Props = $props();
	// svelte-ignore state_referenced_locally
	let editor: Editor = $state(initialEditor);

	export function setEditor(next: Editor): void {
		editor = next;
	}
</script>

<div style="height: 700px; width: 1024px; display: flex; flex-direction: column;">
	{#if kind === 'layers'}
		<LayersPanel {editor} />
	{:else if kind === 'inspector'}
		<Inspector {editor} />
	{:else if kind === 'elements'}
		<ElementsPanel {editor} />
	{:else if kind === 'templates'}
		<TemplatesPanel {editor} />
	{:else if kind === 'timeline'}
		<Timeline {editor} />
	{:else if kind === 'board'}
		<BoardView {editor} {pictures} />
	{:else if kind === 'ekonte'}
		<EkonteView {editor} {pictures} />
	{:else}
		<AnimaticPlayer {editor} />
	{/if}
</div>
