<!--
@component
The scene camera's frame on the stage (CF-309), drawn while editing in the
canvas view when the active scene has a camera: the part of the scene
outside the frame is dimmed and the frame is labelled "Camera". It lives in
the editor's overlay element (DOM over the canvas), so it is never drawn by
the renderer, never exported and never hit-tested as an element. Only its
edge strips, tag and corners take the pointer, and they all lie outside the
frame's rect, so every element inside it (up to the scene edge with a
full-frame camera) stays selectable. The frame sits below the stage
interaction's selection overlay, so an element's transform handles win
where they overlap the frame's.

- Drag just outside an edge, or the tag, to move the frame; its centre snaps to the scene
  centre within 6 px. Drag a corner to resize it: the frame keeps its aspect
  (Shift frees it), Alt resizes from the centre. Each drag is one undo step;
  Escape, a cancelled pointer or lost pointer capture cancel it.
- Focus the frame (Tab) and use the arrow keys to move it by 1 % of the
  scene (Shift: 10 %), + and - to resize it around its centre; quick
  repeats are one undo step. Delete, Backspace and Enter do nothing on the
  frame (they never reach the stage selection); Escape returns focus to the
  stage.
- On a keyframed camera every edit sets the keyframe at the playhead.

Rendered by `<Stage>`; pass `editor` and the overlay element.
-->
<script lang="ts">
	import { CAMERA_NUDGE_STEP, CAMERA_NUDGE_STEP_LARGE, CAMERA_SNAP_PX, sceneCameraRect, type CameraDrag, type CameraDragHandle, type Editor } from '@canvasforge/editor';
	import { formatMessage, type Messages } from './messages.js';

	interface Props {
		editor: Editor;
		/** The editor's overlay element (`editor.overlay`); the frame is moved into it. */
		overlay: HTMLElement;
		/** Messages (already resolved). */
		m: Messages;
	}

	const { editor, overlay, m }: Props = $props();
	const uid = $props.id();

	let root: HTMLDivElement | undefined = $state();
	const scene = $derived($editor.document.scenes[$editor.activeSceneIndex]);
	const shown = $derived(scene?.camera !== undefined && !$editor.playing && $editor.stageView === 'canvas');
	const rect = $derived(scene ? sceneCameraRect(scene, $editor.sceneLocalMs) : { x: 0, y: 0, w: 1, h: 1 });
	const pct = (value: number): string => `${Math.round(value * 1e6) / 1e4}%`;
	const label = $derived(
		formatMessage(m.cameraFrameLabel, {
			x: Math.round(rect.x * 1000) / 10,
			y: Math.round(rect.y * 1000) / 10,
			w: Math.round(rect.w * 1000) / 10,
			h: Math.round(rect.h * 1000) / 10
		})
	);

	// The frame lives in the overlay, over the canvas (percent positions follow the zoom). Its
	// listeners are native ones on the frame's root: they run before the stage interaction's on the
	// overlay, so stopping propagation keeps presses and keys on the frame away from it (Svelte's
	// delegated handlers would run only after the event reached the document).
	$effect(() => {
		const element = root;
		if (!element) return;
		// First in the overlay: the interaction's selection layer (later sibling) paints above the frame
		// and takes presses on element handles that overlap the frame's hit zones.
		overlay.prepend(element);
		const handleOf = (event: Event): CameraDragHandle | null => {
			const target = event.target instanceof Element ? event.target.closest('[data-cf-camera-handle]') : null;
			return target && element.contains(target) ? (target.getAttribute('data-cf-camera-handle') as CameraDragHandle) : null;
		};
		const down = (event: PointerEvent): void => {
			const handle = handleOf(event);
			if (handle !== null) onDown(event, handle);
		};
		const listeners: [string, (event: never) => void][] = [
			['pointerdown', down],
			['pointermove', onMove],
			['pointerup', onUp],
			['pointercancel', cancel],
			['lostpointercapture', cancel],
			['keydown', onKeydown]
		];
		for (const [type, fn] of listeners) element.addEventListener(type, fn as EventListener);
		return () => {
			cancel();
			for (const [type, fn] of listeners) element.removeEventListener(type, fn as EventListener);
			element.remove();
		};
	});

	$effect(() => {
		if (!shown) cancel();
	});

	let drag: { handle: CameraDragHandle; drag: CameraDrag; x: number; y: number; width: number; height: number; pointerId: number } | null = null;

	function onDown(event: PointerEvent, handle: CameraDragHandle): void {
		// The stage interaction never sees presses on the frame.
		event.stopPropagation();
		if (drag !== null && !drag.drag.active) drag = null;
		if (event.button !== 0 || drag !== null) return;
		event.preventDefault();
		const box = overlay.getBoundingClientRect();
		if (!(box.width > 0 && box.height > 0)) return;
		let started: CameraDrag;
		try {
			started = editor.camera.beginDrag(handle);
		} catch {
			return;
		}
		drag = { handle, drag: started, x: event.clientX, y: event.clientY, width: box.width, height: box.height, pointerId: event.pointerId };
		try {
			(event.currentTarget as Element).setPointerCapture(event.pointerId);
		} catch {
			// not an active pointer
		}
		root?.querySelector<HTMLElement>('[data-cf-camera-focus]')?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
	}

	function onMove(event: PointerEvent): void {
		if (!drag) return;
		event.stopPropagation();
		if (!drag || event.pointerId !== drag.pointerId) return;
		const dx = (event.clientX - drag.x) / drag.width;
		const dy = (event.clientY - drag.y) / drag.height;
		drag.drag.update(dx, dy, {
			keepAspect: !event.shiftKey,
			fromCentre: event.altKey,
			...(drag.handle === 'move' ? { snap: { x: CAMERA_SNAP_PX / drag.width, y: CAMERA_SNAP_PX / drag.height } } : {})
		});
	}

	function onUp(event: PointerEvent): void {
		if (!drag) return;
		event.stopPropagation();
		if (!drag || event.pointerId !== drag.pointerId) return;
		const current = drag;
		drag = null;
		current.drag.commit();
	}

	function cancel(event?: Event): void {
		if (!drag) return;
		event?.stopPropagation();
		const current = drag;
		drag = null;
		current.drag.cancel();
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && drag) {
			event.preventDefault();
			event.stopPropagation();
			cancel();
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'Escape') {
			// Back to the stage (the selection stays as it is).
			event.preventDefault();
			event.stopPropagation();
			overlay.focus({ preventScroll: true });
			return;
		}
		if (event.key === 'Delete' || event.key === 'Backspace' || event.key === 'Enter') {
			// Stage shortcuts that would act on the (hidden) element selection: no-ops on the frame.
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const step = event.shiftKey ? CAMERA_NUDGE_STEP_LARGE : CAMERA_NUDGE_STEP;
		const moves: Record<string, readonly [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
		const move = moves[event.key];
		let handled = true;
		try {
			if (move) editor.camera.nudge(move[0], move[1]);
			else if (event.key === '+' || event.key === '=') editor.camera.resizeBy(step * 2);
			else if (event.key === '-' || event.key === '_') editor.camera.resizeBy(-step * 2);
			else handled = false;
		} catch {
			handled = true;
		}
		if (handled) {
			// Keep the key from the stage interaction (which would nudge the selection) and the page.
			event.preventDefault();
			event.stopPropagation();
		}
	}

	const corners: readonly CameraDragHandle[] = ['nw', 'ne', 'sw', 'se'];
</script>

<div class="cf-camera" bind:this={root} hidden={!shown} data-cf-camera="">
	{#if shown}
		<div class="cf-camera__dim" aria-hidden="true">
			<div class="cf-camera__hole" style:left={pct(rect.x)} style:top={pct(rect.y)} style:width={pct(rect.w)} style:height={pct(rect.h)}></div>
		</div>
		<!-- A focusable group (Tab) that takes arrow keys (native listeners above): no ARIA role fits a 2D-movable frame better. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="cf-camera__frame"
			style:left={pct(rect.x)}
			style:top={pct(rect.y)}
			style:width={pct(rect.w)}
			style:height={pct(rect.h)}
			role="group"
			tabindex="0"
			aria-label={label}
			aria-describedby="{uid}-keys"
			aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + -"
			data-cf-camera-focus=""
			data-cf-camera-frame=""
		>
			{#each ['n', 'e', 's', 'w'] as side (side)}
				<div
					class="cf-camera__edge cf-camera__edge--{side}"
					aria-hidden="true"
					data-cf-camera-handle="move"
				></div>
			{/each}
			<div
				class="cf-camera__tag"
				aria-hidden="true"
				data-cf-camera-handle="move"
				data-cf-camera-tag=""
			>
				{m.cameraFrameTag}
			</div>
			{#each corners as corner (corner)}
				<div
					class="cf-camera__corner cf-camera__corner--{corner}"
					aria-hidden="true"
					data-cf-camera-handle={corner}
				></div>
			{/each}
		</div>
		<p id="{uid}-keys" class="cf-camera__hidden">{m.cameraFrameKeys}</p>
	{/if}
</div>

<style>
	/* Fixed colours: the frame sits on scene pixels of any colour, so it is a white line between two
	   near-black ones (3:1 or better against any background), like the selection outline. */
	.cf-camera {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	.cf-camera[hidden] {
		display: none;
	}

	.cf-camera__dim {
		position: absolute;
		inset: 0;
		overflow: hidden;
	}

	.cf-camera__hole {
		position: absolute;
		box-shadow: 0 0 0 100000px rgb(0 0 0 / 0.45);
	}

	.cf-camera__frame {
		position: absolute;
		box-sizing: border-box;
		border: 2px solid #ffffff;
		outline: 1px solid #111318;
		box-shadow: inset 0 0 0 1px #111318;
	}

	.cf-camera__frame:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-camera__edge {
		position: absolute;
		pointer-events: auto;
		cursor: move;
		touch-action: none;
	}

	/* Hit strips and corners lie wholly outside the frame's outer edge (the 2px border starts at -2px from
	   these padding-box offsets), so they never cover scene content inside the frame. */
	.cf-camera__edge--n,
	.cf-camera__edge--s {
		left: -2px;
		right: -2px;
		height: 12px;
	}

	.cf-camera__edge--n {
		top: -14px;
	}

	.cf-camera__edge--s {
		bottom: -14px;
	}

	.cf-camera__edge--e,
	.cf-camera__edge--w {
		top: -2px;
		bottom: -2px;
		width: 12px;
	}

	.cf-camera__edge--e {
		right: -14px;
	}

	.cf-camera__edge--w {
		left: -14px;
	}

	.cf-camera__tag {
		position: absolute;
		left: -2px;
		bottom: calc(100% + 2px);
		padding: 2px 8px;
		border-radius: 4px 4px 0 0;
		background: #111318;
		color: #ffffff;
		font: 600 11px/16px system-ui, sans-serif;
		white-space: nowrap;
		pointer-events: auto;
		cursor: move;
		touch-action: none;
		user-select: none;
	}

	.cf-camera__corner {
		position: absolute;
		width: 12px;
		height: 12px;
		box-sizing: border-box;
		border: 1px solid #111318;
		background: #ffffff;
		pointer-events: auto;
		touch-action: none;
	}

	/* A larger invisible hit area for touch, growing away from the frame only. */
	.cf-camera__corner::before {
		content: '';
		position: absolute;
	}

	.cf-camera__corner--nw {
		left: -14px;
		top: -14px;
		cursor: nwse-resize;
	}

	.cf-camera__corner--nw::before {
		inset: -8px 0 0 -8px;
	}

	.cf-camera__corner--ne::before {
		inset: -8px -8px 0 0;
	}

	.cf-camera__corner--sw::before {
		inset: 0 0 -8px -8px;
	}

	.cf-camera__corner--se::before {
		inset: 0 -8px -8px 0;
	}

	.cf-camera__corner--ne {
		right: -14px;
		top: -14px;
		cursor: nesw-resize;
	}

	.cf-camera__corner--sw {
		left: -14px;
		bottom: -14px;
		cursor: nesw-resize;
	}

	.cf-camera__corner--se {
		right: -14px;
		bottom: -14px;
		cursor: nwse-resize;
	}

	.cf-camera__hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
