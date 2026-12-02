<!--
@component
The Studio page's project controls (CF-503), shown in the `<Studio>` header:
Import .cfz (a file picker; the page opens the bundle, and a typed bundle
error is shown in an alert with its code and first issues), Export .cfz,
Reset to showcase (asks first in a modal dialog, Cancel focused), the
autosave status (a polite live region; problems as an alert) and the note
that server rendering is off here, linking to the render server's
self-hosting guide. English only, like the rest of the page.
-->
<script lang="ts">
	import { describeBundleError, type BundleErrorReport } from './project.js';

	interface Props {
		/** Open a bundle file; reject with its error (shown here). */
		onimport: (file: File) => Promise<void>;
		/** Export the project as a bundle download; reject with its error (shown here). */
		onexport: () => Promise<void>;
		/** Replace the project with the showcase and forget the local copy (after the person confirms). */
		onreset: () => Promise<void>;
		/** Autosave status text (empty for none). */
		status?: string;
		/** Whether `status` describes a problem (shown as an alert). */
		statusProblem?: boolean;
	}

	let { onimport, onexport, onreset, status = '', statusProblem = false }: Props = $props();

	/** The render server's self-hosting guide (server rendering is off on this static site). */
	const SERVER_GUIDE_URL = 'https://github.com/walker-di/canvasforge/tree/main/packages/render-server#readme';

	let input: HTMLInputElement | undefined = $state();
	let dialog: HTMLDialogElement | undefined = $state();
	let busy: 'import' | 'export' | 'reset' | null = $state(null);
	let failure: (BundleErrorReport & { action: string }) | null = $state(null);
	let notice = $state('');

	// A new autosave status (Saving…, Saved at …) replaces an action's notice, so later saves are shown and announced.
	$effect.pre(() => {
		void status;
		notice = '';
	});

	/** Run one action; `success` is announced here (import and reset replace the Studio, so the page announces those). */
	async function run(kind: 'import' | 'export' | 'reset', action: string, work: () => Promise<void>, success = ''): Promise<void> {
		busy = kind;
		failure = null;
		notice = '';
		try {
			await work();
			notice = success;
		} catch (error) {
			failure = { ...describeBundleError(error), action };
		} finally {
			busy = null;
		}
	}

	function onfile(event: Event): void {
		const field = event.currentTarget as HTMLInputElement;
		const file = field.files?.[0];
		field.value = '';
		if (file) void run('import', `Could not open “${file.name}”`, () => onimport(file));
	}

	function confirmReset(): void {
		dialog?.close();
		void run('reset', 'Could not reset the project', onreset);
	}
</script>

<div class="project" role="group" aria-label="Project" data-studio-project="">
	<button type="button" class="project__button" disabled={busy !== null} aria-busy={busy === 'import'} onclick={() => input?.click()}>Import .cfz</button>
	<input bind:this={input} type="file" accept=".cfz,application/zip" class="project__hidden" tabindex="-1" aria-hidden="true" data-studio-import="" onchange={onfile} />
	<button type="button" class="project__button" disabled={busy !== null} aria-busy={busy === 'export'} onclick={() => void run('export', 'Could not export the bundle', onexport, 'Bundle exported.')}
		>Export .cfz</button
	>
	<button type="button" class="project__button" disabled={busy !== null} onclick={() => dialog?.showModal()}>Reset to showcase</button>
	<button type="button" class="project__button" disabled aria-describedby="studio-server-note">Render on server</button>
	<span id="studio-server-note" class="project__note"
		>Server rendering is off in this demo: <a href={SERVER_GUIDE_URL} rel="noopener">self-host the render server</a>.</span
	>
	<span class="project__status" role="status" data-studio-status="">{statusProblem ? '' : notice || status}</span>
</div>
{#if failure || statusProblem}
	<div class="project__alert" role="alert" data-studio-alert="">
		{#if failure}
			<p class="project__alert-title">{failure.action}: {failure.message}{#if failure.code}&nbsp;<code>({failure.code})</code>{/if}</p>
			{#if failure.details.length > 0}
				<ul>
					{#each failure.details as detail, index (index)}
						<li>{detail}</li>
					{/each}
				</ul>
			{/if}
			<button type="button" class="project__button" onclick={() => (failure = null)}>Dismiss</button>
		{:else}
			<p class="project__alert-title">{status}</p>
		{/if}
	</div>
{/if}
<dialog bind:this={dialog} class="project__dialog" aria-labelledby="studio-reset-title" aria-describedby="studio-reset-text">
	<h2 id="studio-reset-title" class="project__dialog-title">Reset to the showcase?</h2>
	<p id="studio-reset-text">This replaces the project with the six-cut showcase and deletes the copy saved in this browser. Export a .cfz first to keep your work.</p>
	<div class="project__dialog-actions">
		<!-- svelte-ignore a11y_autofocus -->
		<button type="button" class="project__button" autofocus onclick={() => dialog?.close()}>Cancel</button>
		<button type="button" class="project__button project__danger" onclick={confirmReset}>Reset</button>
	</div>
</dialog>

<style>
	.project {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
	}

	.project__button {
		min-height: 32px;
		padding: 4px 12px;
		border: 1px solid var(--cf-border);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font: inherit;
		cursor: pointer;
	}

	.project__button:hover:not(:disabled) {
		border-color: var(--cf-accent);
	}

	.project__button:disabled {
		color: var(--cf-muted);
		cursor: not-allowed;
		opacity: 0.6;
	}

	.project__button:focus-visible,
	.project__note a:focus-visible {
		outline: 3px solid var(--cf-focus);
		outline-offset: 2px;
	}

	.project__danger {
		border-color: var(--cf-danger);
		color: var(--cf-danger);
	}

	.project__note,
	.project__status {
		color: var(--cf-muted);
		font-size: 0.8125rem;
	}

	.project__note a {
		color: var(--cf-ink);
		text-underline-offset: 3px;
	}

	.project__hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.project__alert {
		flex-basis: 100%;
		padding: 8px 12px;
		border: 1px solid var(--cf-danger);
		border-radius: 6px;
		background: var(--cf-panel);
		color: var(--cf-ink);
		font-size: 0.875rem;
	}

	.project__alert-title {
		margin: 0 0 6px;
	}

	.project__alert ul {
		margin: 0 0 8px;
		padding-left: 1.25em;
	}

	.project__dialog {
		max-width: min(32rem, calc(100vw - 32px));
		border: 1px solid var(--cf-border);
		border-radius: 10px;
		background: var(--cf-panel);
		color: var(--cf-ink);
	}

	.project__dialog::backdrop {
		background: rgb(0 0 0 / 45%);
	}

	.project__dialog-title {
		margin: 0 0 8px;
		font-size: 1.125rem;
	}

	.project__dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
