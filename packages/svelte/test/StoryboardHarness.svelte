<!--
Test harness: one storyboard view (CF-501) for an editor, without <Studio>.
-->
<script lang="ts">
	import type { Editor } from '@canvasforge/editor';
	import { AnimaticPlayer, BoardView, EkonteView, type MessageOverrides } from '../src/index.js';

	interface Props {
		editor: Editor;
		view: 'board' | 'ekonte' | 'animatic';
		messages?: MessageOverrides;
		pictures?: boolean;
		onopen?: (sceneId: string) => void;
	}

	const { editor, view, messages, pictures = true, onopen }: Props = $props();
</script>

<div style="height: 640px; display: flex; flex-direction: column;">
	{#if view === 'board'}
		<BoardView {editor} {messages} {pictures} {onopen} />
	{:else if view === 'ekonte'}
		<EkonteView {editor} {messages} {pictures} />
	{:else}
		<AnimaticPlayer {editor} {messages} />
	{/if}
</div>
