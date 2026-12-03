<script lang="ts">
	import { createMemoryAssetLoader, type AssetLoader, type AssetRef, type CFDocument, type Editor, type PdfModuleLoader, type SvgExporter } from '@canvasforge/editor';
	import { documentFontFaces, toSVGDetailed } from '@canvasforge/exporter-svg';
	import { STUDIO_VIEWS, Studio, type StudioView } from '@canvasforge/svelte';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	// WOFF (not WOFF2): the PDF export outlines text from the document's font files, and opentype.js reads WOFF 1.0.
	import interBold from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
	import interRegular from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
	import ProjectActions from '../lib/ProjectActions.svelte';
	import { demoGreenScreenPng } from '../lib/demo-greenscreen.js';
	import { demoPhotoPng } from '../lib/demo-photo.js';
	import { docsUrl } from '../lib/docs-url.js';
	import demoAudio from '../lib/demo-audio.webm?url';
	import demoModel from '../lib/demo-model.glb?url';
	import demoVideo from '../lib/demo-video.webm?url';
	import { DEMO_AUDIO_ASSET, DEMO_GREEN_SCREEN_ASSET, DEMO_MODEL_ASSET, DEMO_PHOTO_ASSET, DEMO_VIDEO_ASSET } from '../lib/demo.js';
	import { createAutosave, createProjectKeeper, type AutosaveStatus } from '../lib/persistence.js';
	import { BUNDLE_EXTENSION, BUNDLE_MIME, assetBlob, exportBundle, fileStem, importBundle, type AssetSources } from '../lib/project.js';
	import { showcaseDocument } from '../lib/showcase.js';
	import { previewTemplateDefaults } from '../lib/template-preview.js';
	import { connectStudioWebMcp } from '../lib/webmcp.js';

	const PRODUCTION_URL = 'https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=studio';
	/**
	 * The guides and API reference (CF-504): `docs/` next to the Studio in the Pages build, the hosted site
	 * elsewhere (see docs-url.ts). `rel="external"` makes it a full page load, since the docs are not a SvelteKit route.
	 */
	const DOCS_URL = docsUrl(import.meta.env.VITE_DOCS_URL);

	const fonts = { regular: interRegular, bold: interBold };
	/**
	 * Bytes of the showcase's own assets, by id: generated pictures, and URLs of the bundled media
	 * (fetched, and @canvasforge/video + mediabunny or the 3D module loaded, only when a cut needs them).
	 * They are never stored: the page can always supply them.
	 */
	const builtins: AssetSources = {
		'inter-400': interRegular,
		'inter-700': interBold,
		[DEMO_PHOTO_ASSET]: demoPhotoPng(),
		[DEMO_GREEN_SCREEN_ASSET]: demoGreenScreenPng(),
		[DEMO_VIDEO_ASSET]: demoVideo,
		[DEMO_AUDIO_ASSET]: demoAudio,
		[DEMO_MODEL_ASSET]: demoModel
	};

	/** One editing session: the Studio is recreated (fresh editor, asset loader and history) for each. */
	interface Session {
		key: number;
		document: CFDocument;
		sources: AssetSources;
		assets: AssetLoader;
	}
	let sessionKey = 0;
	function session(document: CFDocument, sources: AssetSources): Session {
		return { key: ++sessionKey, document, sources, assets: createMemoryAssetLoader(sources) };
	}

	/** `null` until the saved project has been looked up (the prerendered page shows a loading line). */
	let current: Session | null = $state.raw(null);
	/** The document as last reported by the Studio (what autosave and Export .cfz use). */
	let latest: CFDocument | null = null;
	/** The editor of the current Studio (`bind:editor`). */
	let editor: Editor | undefined = $state();
	let status = $state('');
	let statusProblem = $state(false);

	/** Whether the page supplies `asset` itself (the showcase media it ships), so it is not stored. */
	function isBuiltin(asset: AssetRef): boolean {
		return current !== null && Object.hasOwn(builtins, asset.id) && current.sources[asset.id] === builtins[asset.id];
	}

	function describe(state: AutosaveStatus): void {
		if (state.state === 'saving') {
			status = 'Saving…';
			statusProblem = false;
		} else if (state.state === 'saved') {
			const time = new Date(state.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
			statusProblem = state.nearQuota;
			status = state.nearQuota ? `Saved in this browser at ${time}, but its storage is over 80 % full: export a .cfz to keep your work.` : `Saved in this browser at ${time}`;
		} else {
			statusProblem = true;
			status =
				state.reason === 'quota'
					? 'Not saved: this browser’s storage is full. Export a .cfz to keep your work, or remove large videos.'
					: state.reason === 'asset'
						? `Not saved: a file of the project could not be read (${state.message}).`
						: `Not saved: this browser’s storage refused the project (${state.message}).`;
		}
	}

	/** The project saved in this browser (IndexedDB) and its autosave. */
	const keeper = createProjectKeeper({
		// At load time no session is open yet: the built-in ids are supplied by the page.
		supplied: (asset) => Object.hasOwn(builtins, asset.id),
		autosave: (store) => createAutosave({ store, isBuiltin, blob: (asset) => assetBlob(asset, current?.sources ?? builtins), onstatus: describe })
	});

	/** Open `next` in a new Studio; `focusProject` moves focus to the project controls of the new header (the old ones are gone). */
	async function start(next: Session, focusProject = false): Promise<void> {
		current = next;
		latest = next.document;
		if (!focusProject) return;
		await tick();
		document.querySelector<HTMLButtonElement>('[data-studio-project] button')?.focus();
	}

	onMount(() => {
		let mounted = true;
		void (async () => {
			let restored: Session | null = null;
			try {
				const opening = await keeper.open();
				if (!mounted) return;
				if (opening.state === 'saved') {
					restored = session(opening.project.document, { ...builtins, ...Object.fromEntries(opening.project.assets) });
					status = 'Restored the project saved in this browser';
				} else if (opening.state === 'refused') {
					const reason = opening.error instanceof Error ? opening.error.message : String(opening.error);
					statusProblem = true;
					status = `The project saved in this browser could not be opened, so the showcase is shown (${reason}). The saved copy is kept, and edits are not saved, until you import a .cfz or reset to the showcase.`;
				} else if (opening.state === 'unavailable') {
					status = 'This browser does not allow local saving: export a .cfz to keep your work.';
				}
			} catch (error) {
				if (!mounted) return;
				const reason = error instanceof Error ? error.message : String(error);
				statusProblem = true;
				status = `This browser could not open local storage, so the showcase is shown (${reason}).`;
			}
			if (!mounted) return;
			await start(restored ?? session(showcaseDocument(fonts), builtins));
		})();
		return () => {
			mounted = false;
		};
	});

	function onchange(next: CFDocument): void {
		latest = next;
		keeper.schedule(next);
	}

	// Save what is pending when the tab is hidden or closed (best effort: the browser may not wait for it).
	function onhide(): void {
		if (document.visibilityState === 'hidden') void keeper.flush();
	}

	onDestroy(() => keeper.dispose());

	// Each Studio opens with its template variables drawn at their defaults (the cover's `{{headline}}` reads
	// "CanvasForge"); the Templates panel's toggle turns the preview off to show the placeholders.
	$effect(() => {
		const target = editor;
		if (target) untrack(() => previewTemplateDefaults(target));
	});

	async function importFile(file: File): Promise<void> {
		const opened = await importBundle(file);
		statusProblem = false;
		// Dispose any in-flight autosave of the old session before swapping `current`, then save the imported project.
		await keeper.replace(opened.document, () => start(session(opened.document, opened.sources), true));
		if (!statusProblem) status = `Opened “${file.name}”`;
	}

	async function exportFile(): Promise<void> {
		if (!current || !latest) return;
		const bytes = await exportBundle(latest, current.sources);
		const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: BUNDLE_MIME }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `${fileStem(latest.title)}${BUNDLE_EXTENSION}`;
		document.body.appendChild(link);
		try {
			link.click();
		} finally {
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		}
	}

	async function reset(): Promise<void> {
		// Waits for a save in progress, so it cannot write the old project back after the deletion.
		await keeper.reset();
		await start(session(showcaseDocument(fonts), builtins), true);
		status = 'The showcase is back; the copy saved in this browser was deleted';
		statusProblem = false;
	}

	/**
	 * Export SVG (CF-207). The editor and the Svelte bindings may not depend on an exporter (plan
	 * section 2.1), so the app passes one: toSVG with the stage's measurer, the editor's asset
	 * loader and node rasterizer, and the scene's fonts embedded so the file shows Inter anywhere.
	 */
	const svgExporter: SvgExporter = async (input) =>
		toSVGDetailed(input.document, input.sceneId, {
			...input,
			fontFaces: await documentFontFaces(input.document, { sceneId: input.sceneId, loadAsset: input.loadAsset })
		});
	/**
	 * Export PDF (CF-403): the exporter (with jsPDF and svg2pdf.js) is a chunk of its own, loaded on the
	 * first PDF export only (plan D17).
	 */
	const pdf: PdfModuleLoader = () => import('@canvasforge/exporter-pdf');
	const options = { svgExporter, pdf };

	/**
	 * The Studio's view (CF-501: Design, Board, Ekonte, Animatic) follows the URL hash, so
	 * `#board`, `#ekonte` and `#animatic` open a storyboard view directly and can be shared.
	 */
	function viewFromHash(): StudioView {
		if (typeof location === 'undefined') return 'design';
		let hash = '';
		try {
			hash = decodeURIComponent(location.hash.slice(1));
		} catch {
			return 'design';
		}
		return (STUDIO_VIEWS as readonly string[]).includes(hash) ? (hash as StudioView) : 'design';
	}
	// Read after hydration: the page is prerendered without a hash.
	let view: StudioView = $state('design');
	let hashRead = $state(false);
	function syncHashForView(next: StudioView): void {
		if (typeof location === 'undefined') return;
		const hash = next === 'design' ? '' : `#${next}`;
		if (location.hash !== hash) history.replaceState(history.state, '', hash === '' ? location.pathname + location.search : hash);
	}
	function setView(next: StudioView): void {
		view = next;
		if (hashRead) syncHashForView(next);
	}
	onMount(() => {
		view = viewFromHash();
		hashRead = true;
	});
	$effect(() => {
		if (!hashRead) return;
		syncHashForView(view);
	});
	$effect(() => {
		const target = editor;
		if (!target) return;
		return connectStudioWebMcp(target, {
			getView: () => view,
			setView: (next) => setView(next)
		});
	});
</script>

<svelte:window onhashchange={() => (view = viewFromHash())} onpagehide={() => void keeper.flush()} />
<svelte:document onvisibilitychange={onhide} />

<svelte:head>
	<title>CanvasForge Studio</title>
</svelte:head>

<main class="page">
	{#if current}
		{#key current.key}
			<!-- The Studio is the whole page: its title is the page heading and it takes page-level shortcuts. -->
			<Studio document={current.document} assets={current.assets} {options} headingLevel={1} pageShortcuts timelineOpen bind:view bind:editor {onchange}>
				{#snippet actions()}
					<ProjectActions onimport={importFile} onexport={exportFile} onreset={reset} {status} {statusProblem} />
					<a class="docs" href={DOCS_URL} rel="external">Docs</a>
					<a class="production" href={PRODUCTION_URL} rel="noopener">Used in production: <strong>AI Maker Lab Storyboard</strong></a>
				{/snippet}
			</Studio>
		{/key}
	{:else}
		<p class="loading" role="status">Opening the CanvasForge Studio…</p>
	{/if}
</main>

<style>
	:global(html, body) {
		height: 100%;
		margin: 0;
	}

	.page {
		height: 100dvh;
	}

	.loading {
		margin: 0;
		padding: 24px;
		font: 1rem system-ui, sans-serif;
	}

	.docs,
	.production {
		color: var(--cf-ink);
		font-size: 0.875rem;
		text-underline-offset: 3px;
	}

	.docs:focus-visible,
	.production:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
		border-radius: 2px;
	}
</style>
