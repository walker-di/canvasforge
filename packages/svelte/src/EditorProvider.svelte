<!--
@component
Provides `editor` to descendants through `useEditor()` and renders `children`.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import type { Snippet } from 'svelte';
	import { setEditorContext } from './context.js';

	interface Props {
		/** The editor descendants get from `useEditor()`. Read once, when the provider is created. */
		editor: Editor;
		/** Content that can call `useEditor()`. */
		children: Snippet;
	}

	const { editor, children }: Props = $props();
	// svelte-ignore state_referenced_locally
	setEditorContext(editor);
</script>

{@render children()}
