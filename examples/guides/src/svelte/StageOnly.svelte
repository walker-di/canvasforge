<!-- Sample of docs/guides/framework-bindings.md: your own layout around the stage. Type-checked by `bun run check:docs`. -->
<!-- #region svelte-stage -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { createEditor, createMemoryAssetLoader, type CFDocument, type Editor } from '@canvasforge/editor';
	import { EditorProvider, Inspector, PlaybackBar, SceneStrip, Stage } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	let editor: Editor | null = $state(null);

	// The editor is created once; <Stage> moves its canvas into the page.
	const ready = createEditor({ document: untrack(() => initial), assets: createMemoryAssetLoader({}) }).then((created) => (editor = created));
	onDestroy(() => void ready.then((created) => created.destroy()));
</script>

{#if editor}
	<EditorProvider {editor}>
		<div style="display: grid; grid-template-columns: 1fr 280px; height: 100dvh">
			<div style="display: flex; flex-direction: column; min-height: 0">
				<Stage {editor} />
				<PlaybackBar {editor} />
				<SceneStrip {editor} />
			</div>
			<Inspector />
		</div>
	</EditorProvider>
{/if}
<!-- #endregion svelte-stage -->
