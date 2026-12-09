<!--
@component
Shows `editor.canvas` on a checkerboard backdrop. The canvas (and the
editor's selection overlay, which the editor lays over it) is moved into this
component's mount element on creation and taken out again on destroy; with
`zoom="fit"` (the default) it fits the space the stage is given, less a
32 px margin on every side that keeps the selection handles reachable (the
rotate handle sits 24 px outside the box, so a node at the canvas edge
still has it on screen). The overlay is focusable, so Tab reaches the stage
for keyboard editing; its focus ring is drawn outside the canvas, on the
stage backdrop, so scene colours never hide it.

The scene camera (CF-309) is drawn over the canvas while editing in the
canvas view (see `CameraFrame`); in the camera view (`editor.camera.setView`)
the stage shows the output through the camera, view-only, with a note.

Give the stage a size (it fills its flex or grid parent: `min-height: 0`
on a flex column is enough). A stage sized by its content would grow with
the canvas.
-->
<script lang="ts">
	import { colorAlpha, type Editor, type EditorZoom } from '@canvasforge/editor';
	import CameraFrame from './CameraFrame.svelte';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor whose canvas is shown. */
		editor: Editor;
		/** Zoom applied on creation and whenever this prop changes. Default `'fit'`. */
		zoom?: EditorZoom;
		/** Message overrides (`stage`, `untitledScene`). */
		messages?: MessageOverrides;
		/** Show the camera-view note while paused in the camera view. Default `true`; the animatic player (CF-501) turns it off. */
		cameraNote?: boolean;
		/** Accessible name of the stage group; default the `stage` message with the scene name. */
		label?: string;
	}

	const { editor, zoom = 'fit', messages, cameraNote = true, label }: Props = $props();

	let host: HTMLDivElement | undefined = $state();
	/** The editor's overlay once mounted (the camera frame goes into it). */
	let overlay: HTMLElement | null = $state(null);
	const m = $derived(resolveMessages(messages));
	const scene = $derived($editor.document.scenes[$editor.activeSceneIndex]);
	const sceneName = $derived(scene?.name || formatMessage(m.untitledScene, { number: $editor.activeSceneIndex + 1 }));
	const scrollable = $derived($editor.zoom !== 'fit');
	const transparentScene = $derived(colorAlpha(scene?.background ?? $editor.document.background) < 1);

	$effect(() => {
		const target = host;
		if (!target) return;
		const current = editor;
		current.mount(target);
		overlay = current.overlay;
		return () => {
			overlay = null;
			// The editor may already be destroyed (unmount is safe then) or mounted elsewhere.
			if (current.canvas.parentElement === target) current.unmount();
		};
	});

	$effect(() => {
		editor.setZoom(zoom);
	});
</script>

<div class="cf-stage" role="group" aria-label={label ?? formatMessage(m.stage, { scene: sceneName })} data-cf-transparent={transparentScene ? 'true' : undefined}>
	<div
		class="cf-stage__mount"
		class:cf-stage__mount--scroll={scrollable}
		class:cf-stage__mount--transparent={transparentScene}
		bind:this={host}
	></div>
	{#if overlay}
		<CameraFrame {editor} {overlay} {m} />
	{/if}
	{#if cameraNote && $editor.stageView === 'camera' && !$editor.playing}
		<p class="cf-stage__note" data-cf-camera-view-note="">{m.cameraViewNote}</p>
	{/if}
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

	/* The padding is part of the clip box: handles and the rotate knob overflow the canvas into it.
	   The editor's fit scale excludes it. */
	.cf-stage__mount {
		position: absolute;
		inset: 0;
		display: flex;
		box-sizing: border-box;
		padding: 32px;
		overflow: hidden;
	}

	.cf-stage__mount--scroll {
		overflow: auto;
	}

	.cf-stage__mount :global(.cf-editor-overlay:focus-visible) {
		/* Outside the canvas edge, on the stage backdrop (inside the mount's padding, so not clipped):
		   it contrasts with the theme's stage colours, not with whatever the scene shows. */
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 3px;
	}

	.cf-stage__note {
		position: absolute;
		top: 6px;
		left: 50%;
		z-index: 1;
		max-width: calc(100% - 16px);
		margin: 0;
		padding: 2px 10px;
		transform: translateX(-50%);
		border-radius: 4px;
		background: #111318;
		color: #ffffff;
		font-size: 0.75rem;
		line-height: 1.4;
		text-align: center;
		pointer-events: none;
	}

	.cf-stage__mount :global(canvas) {
		flex: none;
		margin: auto;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.25), 0 6px 24px rgb(0 0 0 / 0.12);
	}

	.cf-stage__mount--transparent :global(canvas) {
		background-color: var(--cf-alpha-light, #ffffff);
		background-image: conic-gradient(var(--cf-alpha-dark, #d0d5dd) 25%, transparent 0 50%, var(--cf-alpha-dark, #d0d5dd) 0 75%, transparent 0);
		background-size: 16px 16px;
	}
</style>
