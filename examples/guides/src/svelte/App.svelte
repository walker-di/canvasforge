<!-- Sample of docs/guides/getting-started.md and framework-bindings.md (Svelte 5). Type-checked by `bun run check:docs`. -->
<!-- #region svelte-studio -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	// The first document; later ones come from onchange.
	let document = $state.raw(untrack(() => initial));
	const assets = createMemoryAssetLoader({});
</script>

<div style="height: 100dvh">
	<Studio {document} {assets} onchange={(next) => (document = next)} />
</div>
<!-- #endregion svelte-studio -->
