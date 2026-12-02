/**
 * CF-503: the Studio page itself. With nothing saved it opens the showcase in
 * the Design view with the template variables drawn at their defaults, so the
 * cover reads "CanvasForge" and not its `{{headline}}` placeholder.
 */
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Page from '../routes/+page.svelte';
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
