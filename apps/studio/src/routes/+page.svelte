<script lang="ts">
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';
	import interBold from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
	import interRegular from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
	import { demoGreenScreenPng } from '../lib/demo-greenscreen.js';
	import { demoPhotoPng } from '../lib/demo-photo.js';
	import { DEMO_GREEN_SCREEN_ASSET, DEMO_PHOTO_ASSET, demoDocument } from '../lib/demo.js';

	const PRODUCTION_URL = 'https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=studio';

	let document: CFDocument = $state.raw(demoDocument({ regular: interRegular, bold: interBold }));
	const assets = createMemoryAssetLoader({
		'inter-400': interRegular,
		'inter-700': interBold,
		[DEMO_PHOTO_ASSET]: demoPhotoPng(),
		[DEMO_GREEN_SCREEN_ASSET]: demoGreenScreenPng()
	});
</script>

<svelte:head>
	<title>CanvasForge Studio</title>
</svelte:head>

<main class="page">
	<!-- The Studio is the whole page: its title is the page heading and it takes page-level shortcuts. -->
	<Studio {document} {assets} headingLevel={1} pageShortcuts onchange={(next) => (document = next)}>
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
