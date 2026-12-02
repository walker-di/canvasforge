<!--
Test harness: ProjectActions with an autosave status the test changes
(`setStatus`), as the page changes it after each save.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import ProjectActions from '../ProjectActions.svelte';

	interface Props {
		onexport: () => Promise<void>;
		status?: string;
	}

	const { onexport, status: initial = '' }: Props = $props();
	let status = $state(untrack(() => initial));

	/** Replace the autosave status. */
	export function setStatus(next: string): void {
		status = next;
	}
</script>

<ProjectActions onimport={async () => undefined} {onexport} onreset={async () => undefined} {status} />
