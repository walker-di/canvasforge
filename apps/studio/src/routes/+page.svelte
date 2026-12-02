<script lang="ts">
	import { createMemoryAssetLoader, type CFDocument, type PdfModuleLoader, type SvgExporter } from '@canvasforge/editor';
	import { documentFontFaces, toSVGDetailed } from '@canvasforge/exporter-svg';
	import { STUDIO_VIEWS, Studio, type StudioView } from '@canvasforge/svelte';
	import { onMount } from 'svelte';
	// WOFF (not WOFF2): the PDF export outlines text from the document's font files, and opentype.js reads WOFF 1.0.
	import interBold from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
	import interRegular from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
	import { demoGreenScreenPng } from '../lib/demo-greenscreen.js';
	import { demoPhotoPng } from '../lib/demo-photo.js';
	import demoAudio from '../lib/demo-audio.webm?url';
	import demoModel from '../lib/demo-model.glb?url';
	import demoVideo from '../lib/demo-video.webm?url';
	import { DEMO_AUDIO_ASSET, DEMO_GREEN_SCREEN_ASSET, DEMO_MODEL_ASSET, DEMO_PHOTO_ASSET, DEMO_VIDEO_ASSET, demoDocument } from '../lib/demo.js';

	const PRODUCTION_URL = 'https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=studio';

	let document: CFDocument = $state.raw(demoDocument({ regular: interRegular, bold: interBold }));
	const assets = createMemoryAssetLoader({
		'inter-400': interRegular,
		'inter-700': interBold,
		[DEMO_PHOTO_ASSET]: demoPhotoPng(),
		[DEMO_GREEN_SCREEN_ASSET]: demoGreenScreenPng(),
		// Fetched (and @canvasforge/video + mediabunny loaded) only when the Timeline scene is drawn.
		[DEMO_VIDEO_ASSET]: demoVideo,
		// The music bed (CF-304): decoded in the background once the media module loads, heard on Play.
		[DEMO_AUDIO_ASSET]: demoAudio,
		// CF-308: the synthetic animated glTF of the Depth scene (the 3D module and Three load with the document).
		[DEMO_MODEL_ASSET]: demoModel
	});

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
		const hash = typeof location === 'undefined' ? '' : decodeURIComponent(location.hash.slice(1));
		return (STUDIO_VIEWS as readonly string[]).includes(hash) ? (hash as StudioView) : 'design';
	}
	// Read after hydration: the page is prerendered without a hash.
	let view: StudioView = $state('design');
	let hashRead = $state(false);
	onMount(() => {
		view = viewFromHash();
		hashRead = true;
	});
	$effect(() => {
		if (!hashRead) return;
		const hash = view === 'design' ? '' : `#${view}`;
		if (location.hash !== hash) history.replaceState(history.state, '', hash === '' ? location.pathname + location.search : hash);
	});
</script>

<svelte:window onhashchange={() => (view = viewFromHash())} />

<svelte:head>
	<title>CanvasForge Studio</title>
</svelte:head>

<main class="page">
	<!-- The Studio is the whole page: its title is the page heading and it takes page-level shortcuts. -->
	<Studio {document} {assets} {options} headingLevel={1} pageShortcuts timelineOpen bind:view onchange={(next) => (document = next)}>
		{#snippet actions()}
			<a class="production" href={PRODUCTION_URL} rel="noopener">Used in production: <strong>AI Maker Lab Storyboard</strong></a>
		{/snippet}
	</Studio>
</main>

<style>
	:global(html, body) {
		height: 100%;
		margin: 0;
	}

	.page {
		height: 100dvh;
	}

	.production {
		color: var(--cf-ink);
		font-size: 0.875rem;
		text-underline-offset: 3px;
	}

	.production:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
		border-radius: 2px;
	}
</style>
