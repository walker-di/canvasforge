<!--
@component
Shows `editor.canvas` on a checkerboard backdrop. The canvas is moved into
this component's mount element on creation and taken out again on destroy;
with `zoom="fit"` (the default) it fits the space the stage is given.

Give the stage a size (it fills its flex or grid parent: `min-height: 0`
on a flex column is enough). A stage sized by its content would grow with
the canvas.
-->
<script lang="ts">
	import type { Editor, EditorZoom } from '@canvasforge/editor';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor whose canvas is shown. */
		editor: Editor;
		/** Zoom applied on creation and whenever this prop changes. Default `'fit'`. */
		zoom?: EditorZoom;
		/** Message overrides (`stage`, `untitledScene`). */
		messages?: MessageOverrides;
	}

	const { editor, zoom = 'fit', messages }: Props = $props();

	let host: HTMLDivElement | undefined = $state();
	const m = $derived(resolveMessages(messages));
	const scene = $derived($editor.document.scenes[$editor.activeSceneIndex]);
	const sceneName = $derived(scene?.name || formatMessage(m.untitledScene, { number: $editor.activeSceneIndex + 1 }));
	const scrollable = $derived($editor.zoom !== 'fit');

	$effect(() => {
		const target = host;
		if (!target) return;
		editor.mount(target);
		return () => {
			// The editor may already be destroyed (unmount is safe then) or mounted elsewhere.
			if (editor.canvas.parentElement === target) editor.unmount();
		};
	});

	$effect(() => {
		editor.setZoom(zoom);
	});
</script>

<div class="cf-stage" role="img" aria-label={formatMessage(m.stage, { scene: sceneName })}>
	<div class="cf-stage__mount" class:cf-stage__mount--scroll={scrollable} bind:this={host}></div>
</div>

<style>
	.cf-stage {
		position: relative;
		flex: 1 1 auto;
		min-width: 0;
		min-height: 0;
		background-color: var(--cf-stage, #e9ebef);
		background-image: conic-gradient(var(--cf-checker, #dde0e6) 25%, transparent 0 50%, var(--cf-checker, #dde0e6) 0 75%, transparent 0);
		background-size: 24px 24px;
	}

	.cf-stage__mount {
		position: absolute;
		inset: 16px;
		display: flex;
		overflow: hidden;
	}

	.cf-stage__mount--scroll {
		overflow: auto;
	}

	.cf-stage__mount :global(canvas) {
		flex: none;
		margin: auto;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.25), 0 6px 24px rgb(0 0 0 / 0.12);
	}
</style>
