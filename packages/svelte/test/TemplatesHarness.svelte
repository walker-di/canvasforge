<!--
Test harness: <TemplatesPanel> on its own under <EditorProvider> (no <Studio>), with optional messages.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { EditorProvider, TemplatesPanel, type MessageOverrides } from '../src/index.js';

	const { editor, messages }: { editor: Editor; messages?: MessageOverrides } = $props();
</script>

<EditorProvider {editor}>
	<TemplatesPanel {messages} />
</EditorProvider>
