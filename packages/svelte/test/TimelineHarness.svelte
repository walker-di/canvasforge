<!--
Test harness: the CF-306 timeline (and optionally the Inspector) under <EditorProvider> (no <Studio>).
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { EditorProvider, Inspector, Timeline, type MessageOverrides } from '../src/index.js';

	const { editor, messages, inspector = false, height = 260 }: { editor: Editor; messages?: MessageOverrides; inspector?: boolean; height?: number } = $props();
</script>

<EditorProvider {editor}>
	<Timeline {messages} {height} />
	{#if inspector}<Inspector {messages} />{/if}
</EditorProvider>
