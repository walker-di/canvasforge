<!--
@component
Elements panel (CF-208): buttons that insert a rectangle, ellipse, polygon,
star, line, arrow (lines and arrows are path nodes), text, a bar chart,
particles or a spectrum (procedural nodes, CF-307), an image from a
file, or an SVG file into the active scene. Each insert is centred in the
visible part of the stage, goes on top of the layer of the selection (or the
top-most visible, unlocked content layer), is ONE undo step and is selected.
A new text element starts inline editing with its text selected, so typing
replaces it. Images: PNG, JPEG, GIF or WebP up to 25 MB, stored in the
document as a `data:` URL with their pixel size. Videos (CF-303): WebM or
MP4 up to 200 MB and 5 minutes, probed by the editor's media module. Audio
(CF-304): WAV, MP3, Ogg, WebM or M4A up to 50 MB and 20 minutes (the
editor's `audioLimits`), inserted as an audio node of the active scene (not
drawn; listed in Layers). 3D (CF-308, when the editor has 3D on): a cube,
torus, crystal or phone mockup primitive, or a GLB, single-file glTF or OBJ
model file up to 30 MB, checked by the 3D bridge (the 3D module and Three are
loaded on first use). SVG files go through the
editor's SVG import (sanitised, CF-206). A live region reports what was
inserted or why nothing was.

Use it inside `<Studio>` or `<EditorProvider>` (or pass `editor`).
-->
<script lang="ts">
	import {
		AUDIO_ACCEPT,
		MAX_IMAGE_BYTES,
		MAX_MODEL3D_FILE_BYTES,
		MODEL3D_ACCEPT,
		MODEL3D_PRIMITIVES,
		VIDEO_MIME_TYPES,
		findNode,
		type Editor,
		type ElementDefaults,
		type ElementKind as EditorElementKind,
		type Model3dPrimitive
	} from '@canvasforge/editor';
	import { untrack } from 'svelte';
	import { useEditor } from './context.js';
	import { audioInsertErrorText, audioLimitsText as limitsTextOf, insertErrorText, model3dInsertErrorText, model3dWarningsText, svgImportErrorText, videoInsertErrorText, videoLimitValues } from './import-errors.js';
	import { formatMessage, resolveMessages, type ElementKind, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor; default the one from `useEditor()`. */
		editor?: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Colours and text of new elements (default: themed for the scene background, text from `messages.newText`). */
		defaults?: ElementDefaults;
		/** Heading level of the panel title (1-6). Default 3. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
	}

	const { editor: editorProp, messages, defaults, headingLevel = 3 }: Props = $props();
	const contextEditor = untrack(() => editorProp) === undefined ? useEditor() : undefined;
	const editor = $derived(editorProp ?? contextEditor!);

	const m = $derived(resolveMessages(messages));
	const playing = $derived($editor.playing);
	const headingTag = $derived(`h${Math.min(6, Math.max(1, Math.round(headingLevel) || 3))}`);
	let status = $state('');
	// The status describes the document and scene it was written for: any later change (an undo,
	// another edit, another scene) makes it stale, so it is hidden instead of misleading.
	let statusFor: { document: unknown; sceneId: string } | undefined = $state.raw();
	const shownStatus = $derived(statusFor && statusFor.document === $editor.document && statusFor.sceneId === $editor.activeSceneId ? status : '');
	let editorGeneration = 0;

	function setStatus(text: string): void {
		const state = editor.getState();
		status = text;
		statusFor = { document: state.document, sceneId: state.activeSceneId };
	}
	let busy = $state(false);
	$effect.pre(() => {
		void editor;
		untrack(() => {
			editorGeneration++;
			status = '';
			statusFor = undefined;
			busy = false;
		});
	});
	let imageInput: HTMLInputElement | undefined = $state();
	let svgInput: HTMLInputElement | undefined = $state();
	let videoInput: HTMLInputElement | undefined = $state();
	let audioInput: HTMLInputElement | undefined = $state();
	let modelInput: HTMLInputElement | undefined = $state();
	const uid = $props.id();

	const shapes: readonly EditorElementKind[] = ['rect', 'ellipse', 'polygon', 'star', 'line', 'arrow', 'text', 'chart', 'particles', 'spectrum'];

	function nameOf(id: string, kind: ElementKind): string {
		const node = findNode(editor.getState().document, id)?.node;
		return node?.name || m.elementKinds[kind];
	}

	function insert(kind: EditorElementKind): void {
		try {
			const id = editor.insertElement(kind, { defaults: { text: m.newText, ...defaults } });
			setStatus(formatMessage(m.insertedElement, { name: nameOf(id, kind) }));
			// A new text starts inline editing with its text selected: typing replaces it.
			if (kind === 'text') editor.beginTextEdit(id);
		} catch (error) {
			setStatus(insertErrorText(error, m));
		}
	}

	function insert3d(shape: Model3dPrimitive): void {
		try {
			const id = editor.insertModel3d(shape);
			setStatus(formatMessage(m.insertedElement, { name: nameOf(id, shape) }));
		} catch (error) {
			setStatus(insertErrorText(error, m));
		}
	}

	const model3dLimitsText = $derived(formatMessage(m.model3dLimits, { maxMb: Math.round((MAX_MODEL3D_FILE_BYTES / (1024 * 1024)) * 10) / 10 }));

	async function onModel(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const target = editor;
		const gen = editorGeneration;
		busy = true;
		try {
			const { nodeId, warnings } = await target.insertModel3dFile(file);
			if (gen !== editorGeneration) return;
			const inserted = formatMessage(m.insertedElement, { name: findNode(target.getState().document, nodeId)?.node.name || m.nodeTypes.model3d });
			// Import warnings (many triangles, downscaled textures) follow the inserted status.
			const warned = model3dWarningsText(warnings, m);
			setStatus(warned ? `${inserted} ${warned}` : inserted);
		} catch (error) {
			if (gen === editorGeneration) setStatus(model3dInsertErrorText(error, m, MAX_MODEL3D_FILE_BYTES));
		} finally {
			if (gen === editorGeneration) busy = false;
		}
	}

	async function onImage(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const target = editor;
		const gen = editorGeneration;
		busy = true;
		try {
			const { nodeId } = await target.insertImage(file);
			if (gen === editorGeneration) setStatus(formatMessage(m.insertedElement, { name: findNode(target.getState().document, nodeId)?.node.name || m.nodeTypes.image }));
		} catch (error) {
			if (gen === editorGeneration) setStatus(insertErrorText(error, m));
		} finally {
			if (gen === editorGeneration) busy = false;
		}
	}

	/** The video button description with the editor's limits (`videoLimits` option of the editor). */
	const videoLimitsText = $derived(formatMessage(m.videoLimits, videoLimitValues(editor.videoLimits)));

	async function onVideo(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const target = editor;
		const gen = editorGeneration;
		busy = true;
		try {
			const { nodeId } = await target.insertVideo(file);
			if (gen === editorGeneration) setStatus(formatMessage(m.insertedElement, { name: findNode(target.getState().document, nodeId)?.node.name || m.nodeTypes.video }));
		} catch (error) {
			if (gen === editorGeneration) setStatus(videoInsertErrorText(error, m, target.videoLimits));
		} finally {
			if (gen === editorGeneration) busy = false;
		}
	}

	/** The audio button description with the editor's limits (`audioLimits` option of the editor). */
	const audioLimitsText = $derived(limitsTextOf(m, editor.audioLimits));

	async function onAudio(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const target = editor;
		const gen = editorGeneration;
		busy = true;
		try {
			const { nodeId } = await target.insertAudio(file);
			if (gen !== editorGeneration) return;
			const name = nodeId === null ? undefined : findNode(target.getState().document, nodeId)?.node.name;
			setStatus(formatMessage(m.insertedElement, { name: name || m.nodeTypes.audio }));
		} catch (error) {
			if (gen === editorGeneration) setStatus(audioInsertErrorText(error, m, target.audioLimits));
		} finally {
			if (gen === editorGeneration) busy = false;
		}
	}

	async function onSvg(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const target = editor;
		const gen = editorGeneration;
		busy = true;
		try {
			const result = await target.importSvg(file);
			if (gen !== editorGeneration) return;
			const name = findNode(target.getState().document, result.nodeId)?.node.name || m.nodeTypes.svg;
			setStatus(formatMessage(result.warnings.some((warning) => warning.code === 'sanitized') ? m.importedSvgCleaned : m.importedSvg, { name }));
		} catch (error) {
			if (gen === editorGeneration) setStatus(svgImportErrorText(error, m));
		} finally {
			if (gen === editorGeneration) busy = false;
		}
	}
</script>

{#snippet icon(kind: ElementKind | 'image' | 'video' | 'audio' | 'model3d')}
	<svg class="cf-elements__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
		{#if kind === 'rect'}<rect x="3" y="6" width="18" height="12" rx="2" />
		{:else if kind === 'ellipse'}<ellipse cx="12" cy="12" rx="9" ry="7" />
		{:else if kind === 'polygon'}<polygon points="12,3 20,8 20,16 12,21 4,16 4,8" />
		{:else if kind === 'star'}<polygon points="12,3 14.6,9 21,9.3 16,13.4 17.6,20 12,16.4 6.4,20 8,13.4 3,9.3 9.4,9" />
		{:else if kind === 'line'}<line x1="4" y1="18" x2="20" y2="6" class="cf-elements__stroke" />
		{:else if kind === 'arrow'}<path d="M4 18 L20 6 M13 6 H20 V13" class="cf-elements__stroke" />
		{:else if kind === 'text'}<path d="M5 6 H19 M12 6 V19" class="cf-elements__stroke" />
		{:else if kind === 'chart'}<rect x="4" y="12" width="4" height="8" /><rect x="10" y="6" width="4" height="14" /><rect x="16" y="9" width="4" height="11" />
		{:else if kind === 'particles'}<circle cx="6" cy="16" r="2" /><circle cx="11" cy="8" r="1.5" /><circle cx="17" cy="13" r="2.5" /><circle cx="15" cy="5" r="1" /><circle cx="8" cy="20" r="1" /><circle cx="19" cy="19" r="1.5" />
		{:else if kind === 'spectrum'}<path d="M4 14 V10 M8 17 V7 M12 19 V5 M16 15 V9 M20 13 V11" class="cf-elements__stroke" />
		{:else if kind === 'video'}<rect x="3" y="5" width="18" height="14" rx="2" class="cf-elements__stroke" /><path d="M10 9 L15 12 L10 15 Z" />
		{:else if kind === 'audio'}<path d="M4 9 H8 L13 5 V19 L8 15 H4 Z" /><path d="M16 9 C17.5 10.5 17.5 13.5 16 15 M18.5 6.5 C21.5 9.5 21.5 14.5 18.5 17.5" class="cf-elements__stroke" />
		{:else if kind === 'cube'}<path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z M4 7.5 L12 12 L20 7.5 M12 12 V21" class="cf-elements__stroke" />
		{:else if kind === 'torus'}<ellipse cx="12" cy="12" rx="9" ry="6" class="cf-elements__stroke" /><ellipse cx="12" cy="11" rx="3.5" ry="1.8" class="cf-elements__stroke" />
		{:else if kind === 'crystal'}<path d="M12 2 L19 12 L12 22 L5 12 Z M5 12 H19 M12 2 L10 12 L12 22 M12 2 L14 12 L12 22" class="cf-elements__stroke" />
		{:else if kind === 'mockup'}<rect x="7" y="2.5" width="10" height="19" rx="2" class="cf-elements__stroke" /><rect x="8.5" y="4.5" width="7" height="14" rx="0.8" />
		{:else if kind === 'model3d'}<path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z M4 7.5 L12 12 L20 7.5 M12 12 V21" class="cf-elements__stroke" /><path d="M15 17 H21 M18 14 V20" class="cf-elements__stroke" />
		{:else if kind === 'image'}<rect x="3" y="5" width="18" height="14" rx="2" class="cf-elements__stroke" /><path d="M5 17 L10 11 L14 15 L16 13 L19 17 Z" />
		{:else}<path d="M7 4 H14 L18 8 V20 H7 Z" class="cf-elements__stroke" /><path d="M10 13 L12 16 L15 11" class="cf-elements__stroke" />{/if}
	</svg>
{/snippet}

<section class="cf-elements" aria-labelledby="{uid}-title">
	<svelte:element this={headingTag} id="{uid}-title" class="cf-elements__title">{m.elementsPanel}</svelte:element>
	<div class="cf-elements__grid">
		{#each shapes as kind (kind)}
			<button
				type="button"
				class="cf-elements__button"
				aria-label={formatMessage(m.insertElement, { element: m.elementKinds[kind] })}
				data-cf-element={kind}
				disabled={playing}
				onclick={() => insert(kind)}
			>
				{@render icon(kind)}<span aria-hidden="true">{m.elementKinds[kind]}</span>
			</button>
		{/each}
		<button
			type="button"
			class="cf-elements__button"
			aria-label={m.insertImageLabel}
			aria-describedby="{uid}-image-hint"
			title={m.imageLimits}
			data-cf-element="image"
			disabled={playing || busy}
			onclick={() => imageInput?.click()}
		>
			{@render icon('image')}<span aria-hidden="true">{m.insertImage}</span>
		</button>
		<button
			type="button"
			class="cf-elements__button"
			aria-label={m.insertVideoLabel}
			aria-describedby="{uid}-video-hint"
			title={videoLimitsText}
			data-cf-element="video"
			disabled={playing || busy}
			onclick={() => videoInput?.click()}
		>
			{@render icon('video')}<span aria-hidden="true">{m.insertVideo}</span>
		</button>
		<button
			type="button"
			class="cf-elements__button"
			aria-label={m.insertAudioLabel}
			aria-describedby="{uid}-audio-hint"
			title={audioLimitsText}
			data-cf-element="audio"
			disabled={playing || busy}
			onclick={() => audioInput?.click()}
		>
			{@render icon('audio')}<span aria-hidden="true">{m.insertAudio}</span>
		</button>
		<button type="button" class="cf-elements__button" aria-label={m.insertSvgLabel} data-cf-element="svg" disabled={playing || busy} onclick={() => svgInput?.click()}>
			{@render icon('svg')}<span aria-hidden="true">{m.elementKinds.svg}</span>
		</button>
		{#if editor.model3dAvailable}
			{#each MODEL3D_PRIMITIVES as shape (shape)}
				<button
					type="button"
					class="cf-elements__button"
					aria-label={formatMessage(m.insertElement, { element: m.elementKinds[shape] })}
					data-cf-element={shape}
					disabled={playing}
					onclick={() => insert3d(shape)}
				>
					{@render icon(shape)}<span aria-hidden="true">{m.elementKinds[shape]}</span>
				</button>
			{/each}
			<button
				type="button"
				class="cf-elements__button"
				aria-label={m.insertModel3dLabel}
				aria-describedby="{uid}-model3d-hint"
				title={model3dLimitsText}
				data-cf-element="model3d"
				disabled={playing || busy}
				onclick={() => modelInput?.click()}
			>
				{@render icon('model3d')}<span aria-hidden="true">{m.insertModel3d}</span>
			</button>
		{/if}
	</div>
	<span id="{uid}-image-hint" class="cf-elements__hidden">{m.imageLimits}</span>
	<span id="{uid}-video-hint" class="cf-elements__hidden">{videoLimitsText}</span>
	<span id="{uid}-audio-hint" class="cf-elements__hidden">{audioLimitsText}</span>
	<span id="{uid}-model3d-hint" class="cf-elements__hidden">{model3dLimitsText}</span>
	<input
		bind:this={imageInput}
		type="file"
		accept="image/png,image/jpeg,image/gif,image/webp"
		class="cf-elements__hidden"
		tabindex="-1"
		aria-hidden="true"
		data-cf-image-input=""
		data-max-bytes={MAX_IMAGE_BYTES}
		onchange={onImage}
	/>
	<input
		bind:this={videoInput}
		type="file"
		accept={VIDEO_MIME_TYPES.join(',')}
		class="cf-elements__hidden"
		tabindex="-1"
		aria-hidden="true"
		data-cf-video-input=""
		data-max-bytes={editor.videoLimits.maxBytes}
		onchange={onVideo}
	/>
	<input
		bind:this={audioInput}
		type="file"
		accept={AUDIO_ACCEPT}
		class="cf-elements__hidden"
		tabindex="-1"
		aria-hidden="true"
		data-cf-audio-input=""
		data-max-bytes={editor.audioLimits.maxBytes}
		onchange={onAudio}
	/>
	{#if editor.model3dAvailable}
		<input
			bind:this={modelInput}
			type="file"
			accept={MODEL3D_ACCEPT}
			class="cf-elements__hidden"
			tabindex="-1"
			aria-hidden="true"
			data-cf-model3d-input=""
			data-max-bytes={MAX_MODEL3D_FILE_BYTES}
			onchange={onModel}
		/>
	{/if}
	<input bind:this={svgInput} type="file" accept=".svg,image/svg+xml" class="cf-elements__hidden" tabindex="-1" aria-hidden="true" data-cf-elements-svg-input="" onchange={onSvg} />
	<p class="cf-elements__status" role="status">{shownStatus}</p>
</section>

<style>
	.cf-elements {
		display: grid;
		gap: 8px;
		min-width: 0;
	}

	.cf-elements__title {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--cf-muted, #575d6b);
	}

	.cf-elements__grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
		gap: 6px;
	}

	.cf-elements__button {
		display: grid;
		justify-items: center;
		gap: 2px;
		min-height: 52px;
		padding: 6px 4px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.75rem;
		cursor: pointer;
	}

	.cf-elements__button:hover:not(:disabled) {
		border-color: var(--cf-accent, #3446c7);
	}

	.cf-elements__button:focus-visible {
		outline: 3px solid var(--cf-focus, #1a5fd1);
		outline-offset: 2px;
	}

	.cf-elements__button:disabled {
		color: var(--cf-muted, #575d6b);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-elements__icon {
		width: 22px;
		height: 22px;
		fill: currentColor;
		stroke: none;
	}

	.cf-elements__icon .cf-elements__stroke {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.cf-elements__status {
		min-height: 1.2em;
		margin: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-elements__hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}
</style>
