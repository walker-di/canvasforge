<!--
Test harness: the three CF-208 panels laid out by a host under <EditorProvider> (no <Studio>).
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { EditorProvider, ElementsPanel, Inspector, LayersPanel } from '../src/index.js';

	const { editor }: { editor: Editor } = $props();
</script>

<EditorProvider {editor}>
	<div data-cf-panel="left"><ElementsPanel /><LayersPanel /></div>
	<div data-cf-panel="right"><Inspector /></div>
</EditorProvider>
