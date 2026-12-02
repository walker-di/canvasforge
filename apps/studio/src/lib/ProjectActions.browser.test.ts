/**
 * CF-503: the Studio's project controls. Import .cfz hands the picked file to
 * the page and shows a refused bundle's typed error (sentence, code, issues)
 * in an alert; Export .cfz reports its own errors; Reset to showcase asks
 * first (Cancel focused, Escape cancels); server rendering is off with a link
 * to the self-hosting guide; autosave problems are alerts.
 */
import { BundleError } from '@canvasforge/core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import ProjectActions from './ProjectActions.svelte';
import ProjectActionsHarness from './test/ProjectActionsHarness.svelte';
import { BUNDLE_ERROR_MESSAGES, importBundle } from './project.js';

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
});

interface Handlers {
	onimport?: (file: File) => Promise<void>;
	onexport?: () => Promise<void>;
	onreset?: () => Promise<void>;
	status?: string;
	statusProblem?: boolean;
}

function render(handlers: Handlers = {}) {
	const props = {
		onimport: handlers.onimport ?? vi.fn(async () => undefined),
		onexport: handlers.onexport ?? vi.fn(async () => undefined),
		onreset: handlers.onreset ?? vi.fn(async () => undefined),
		status: handlers.status ?? '',
		statusProblem: handlers.statusProblem ?? false
	};
	component = mount(ProjectActions, { target: host, props });
	flushSync();
	return props;
}

const button = (name: string): HTMLButtonElement => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!;

/** Pick `file` in the hidden input, as the browser's file picker would. */
function pick(file: File): void {
	const input = host.querySelector<HTMLInputElement>('[data-studio-import]')!;
	const list = new DataTransfer();
	list.items.add(file);
	input.files = list.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Studio project controls (CF-503)', () => {
	it('names the group, opens the file picker for .cfz files and offers no server render, linking the self-hosting guide', () => {
		render();
		expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Project');
		const input = host.querySelector<HTMLInputElement>('[data-studio-import]')!;
		expect(input.accept).toBe('.cfz,application/zip');
		const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
		button('Import .cfz').click();
		expect(click).toHaveBeenCalledTimes(1);
		const server = button('Render on server');
		expect(server.disabled).toBe(true);
		const note = document.getElementById(server.getAttribute('aria-describedby')!)!;
		expect(note.textContent).toContain('Server rendering is off in this demo');
		expect(note.querySelector('a')?.href).toBe('https://github.com/walker-di/canvasforge/tree/main/packages/render-server#readme');
	});

	it('shows the typed error of a file that is not a bundle, with its code, and dismisses it', async () => {
		const onimport = vi.fn(async (file: File) => {
			await importBundle(file);
		});
		render({ onimport });
		pick(new File(['not a zip'], 'notes.cfz', { type: 'application/zip' }));
		const alert = await vi.waitFor(() => {
			const found = host.querySelector('[role="alert"]');
			expect(found).not.toBeNull();
			return found!;
		});
		expect(onimport).toHaveBeenCalledTimes(1);
		expect(alert.textContent).toContain('Could not open “notes.cfz”');
		expect(alert.textContent).toContain(BUNDLE_ERROR_MESSAGES.bad_zip);
		expect(alert.querySelector('code')?.textContent).toBe('(bad_zip)');
		expect(alert.querySelector('p')?.textContent).toBe(`Could not open “notes.cfz”: ${BUNDLE_ERROR_MESSAGES.bad_zip}\u00a0(bad_zip)`);
		// Picking the same file again works: the field is cleared after each pick.
		expect(host.querySelector<HTMLInputElement>('[data-studio-import]')!.value).toBe('');
		button('Dismiss').click();
		flushSync();
		expect(host.querySelector('[role="alert"]')).toBeNull();
	});

	it('lists the first issues of a refused bundle and keeps the buttons busy while it works', async () => {
		let reject: ((error: unknown) => void) | undefined;
		render({ onimport: () => new Promise((_, fail) => (reject = fail)) });
		pick(new File([new Uint8Array([1])], 'odd.cfz'));
		await vi.waitFor(() => expect(button('Export .cfz').disabled).toBe(true));
		expect(button('Import .cfz').getAttribute('aria-busy')).toBe('true');
		reject!(new BundleError('not_self_contained', 'x', [{ path: 'assets.photo.src', message: 'points outside the bundle' }]));
		await vi.waitFor(() => expect(host.querySelector('[role="alert"] li')?.textContent).toBe('assets.photo.src: points outside the bundle'));
		expect(host.querySelector('[role="alert"] code')?.textContent).toBe('(not_self_contained)');
		expect(button('Export .cfz').disabled).toBe(false);
	});

	it('exports, announcing it, and shows an export error', async () => {
		const onexport = vi.fn(async () => undefined);
		render({ onexport });
		button('Export .cfz').click();
		await vi.waitFor(() => expect(host.querySelector('[role="status"]')?.textContent).toBe('Bundle exported.'));
		onexport.mockRejectedValueOnce(new BundleError('too_large', 'x'));
		button('Export .cfz').click();
		await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain(`Could not export the bundle: ${BUNDLE_ERROR_MESSAGES.too_large}`));
	});

	it('asks before resetting: Cancel is focused, Escape and Cancel keep the project, Reset resets', async () => {
		const onreset = vi.fn(async () => undefined);
		render({ onreset });
		button('Reset to showcase').click();
		const dialog = host.querySelector('dialog')!;
		await vi.waitFor(() => expect(dialog.open).toBe(true));
		expect(document.activeElement).toBe(button('Cancel'));
		expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
		await userEvent.keyboard('{Escape}');
		await vi.waitFor(() => expect(dialog.open).toBe(false));
		button('Reset to showcase').click();
		button('Cancel').click();
		expect(dialog.open).toBe(false);
		expect(onreset).not.toHaveBeenCalled();
		button('Reset to showcase').click();
		button('Reset').click();
		expect(dialog.open).toBe(false);
		await vi.waitFor(() => expect(onreset).toHaveBeenCalledTimes(1));
	});

	it('shows the autosave status politely and a problem as an alert', () => {
		render({ status: 'Saved in this browser at 10:00' });
		expect(host.querySelector('[role="status"]')?.textContent).toBe('Saved in this browser at 10:00');
		expect(host.querySelector('[role="alert"]')).toBeNull();
		unmount(component!);
		component = undefined;
		render({ status: 'Not saved: this browser’s storage is full.', statusProblem: true });
		expect(host.querySelector('[role="alert"]')?.textContent).toContain('storage is full');
	});

	it('shows later autosave statuses after an export notice', async () => {
		const harness = mount(ProjectActionsHarness, { target: host, props: { onexport: async () => undefined, status: 'Saved in this browser at 10:00' } });
		component = harness;
		flushSync();
		const region = (): string | null | undefined => host.querySelector('[role="status"]')?.textContent;
		button('Export .cfz').click();
		await vi.waitFor(() => expect(region()).toBe('Bundle exported.'));
		harness.setStatus('Saving…');
		flushSync();
		expect(region()).toBe('Saving…');
		harness.setStatus('Saved in this browser at 10:05');
		flushSync();
		expect(region()).toBe('Saved in this browser at 10:05');
	});
});
