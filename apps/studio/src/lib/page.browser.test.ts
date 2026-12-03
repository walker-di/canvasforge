/**
 * CF-503: the Studio page itself. With nothing saved it opens the showcase in
 * the Design view with the template variables drawn at their defaults, so the
 * cover reads "CanvasForge" and not its `{{headline}}` placeholder.
 */
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '../routes/+page.svelte';
import { HOSTED_DOCS_URL } from './docs-url.js';
import { STUDIO_DB_NAME } from './persistence.js';

let component: ReturnType<typeof mount> | undefined;
let host: HTMLElement | undefined;

function deleteDatabase(): Promise<void> {
	return new Promise((resolve) => {
		const request = indexedDB.deleteDatabase(STUDIO_DB_NAME);
		request.onsuccess = request.onerror = request.onblocked = () => resolve();
	});
}

afterEach(async () => {
	if (component) unmount(component);
	component = undefined;
	host?.remove();
	await deleteDatabase();
});

it('opens the showcase in the Design view with the template preview on (the cover title reads CanvasForge)', async () => {
	await deleteDatabase();
	host = document.createElement('div');
	document.body.appendChild(host);
	component = mount(Page, { target: host });
	flushSync();
	const toggle = await vi.waitFor(
		() => {
			const found = host!.querySelector<HTMLInputElement>('[data-cf-template-preview]');
			expect(found).not.toBeNull();
			return found!;
		},
		{ timeout: 10_000 }
	);
	await vi.waitFor(() => expect(toggle.checked).toBe(true));
	expect(location.hash).toBe('');
});

it('links the documentation next to the Studio (CF-504) and the production user', async () => {
	await deleteDatabase();
	host = document.createElement('div');
	document.body.appendChild(host);
	component = mount(Page, { target: host });
	flushSync();
	const docs = await vi.waitFor(
		() => {
			const found = host!.querySelector<HTMLAnchorElement>('a.docs');
			expect(found).not.toBeNull();
			return found!;
		},
		{ timeout: 10_000 }
	);
	// No VITE_DOCS_URL here (as in dev:studio and a plain build:studio): no local docs/, so the hosted site, not a 404.
	expect(docs.getAttribute('href')).toBe(HOSTED_DOCS_URL);
	expect(docs.rel).toBe('external');
	expect(docs.textContent).toBe('Docs');
	expect(host.querySelector<HTMLAnchorElement>('a.production')?.href).toBe('https://ai-maker-lab.com/storyboard?utm_source=canvasforge&utm_medium=studio');
});

it('falls back to Design view cleanly when the URL hash has malformed percent-encoding', async () => {
	await deleteDatabase();
	location.hash = '#%E0%A4%A';
	try {
		host = document.createElement('div');
		document.body.appendChild(host);
		component = mount(Page, { target: host });
		flushSync();
		const designTab = await vi.waitFor(
			() => {
				const found = host!.querySelector<HTMLButtonElement>('[data-cf-view="design"]');
				expect(found).not.toBeNull();
				return found!;
			},
			{ timeout: 10_000 }
		);
		expect(designTab.getAttribute('aria-selected')).toBe('true');
	} finally {
		history.replaceState(history.state, '', location.pathname + location.search);
	}
});
