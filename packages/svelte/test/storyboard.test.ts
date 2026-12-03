import { createEditor, type CFDocument, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createScenePictures, en, ja, ptBR } from '../src/index.js';
import Harness from './Harness.svelte';
import StoryboardHarness from './StoryboardHarness.svelte';
import ViewHarness from './ViewHarness.svelte';
import { manualScheduler, noAssets, noFonts, storyboardScenes } from './fixtures.js';

// CF-501: the Board, Ekonte and Animatic views on a real editor (Pixi on SwiftShader) and real DOM,
// alone and inside the Studio's view switcher.

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
let editor: Editor | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.width = '1024px';
	host.style.height = '700px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	editor?.destroy();
	editor = undefined;
	host.remove();
});

async function renderView(view: 'board' | 'ekonte' | 'animatic', props: Record<string, unknown> = {}): Promise<Editor> {
	editor = await createEditor({ document: storyboardScenes(), assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler() });
	component = mount(StoryboardHarness, { target: host, props: { editor, view, ...props } });
	flushSync();
	return editor;
}

const labels = (target: Editor): string[] => target.store.history().map((entry) => entry.label);
const order = (target: Editor): string[] => target.getState().document.scenes.map((scene) => scene.id);
const cards = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('.cf-board__card')];

/** Every control has an accessible name (aria-label, aria-labelledby, a label element or its own text). */
function expectNamedControls(root: HTMLElement): void {
	const controls = [...root.querySelectorAll<HTMLElement>('button, input, textarea, select, [role="tab"]')].filter((control) => !control.closest('[aria-hidden="true"]'));
	expect(controls.length).toBeGreaterThan(0);
	for (const control of controls) {
		const labelled = control.getAttribute('aria-label') || control.getAttribute('aria-labelledby') || ((control as HTMLInputElement).labels?.length ?? 0) > 0 || control.textContent?.trim();
		expect(labelled, control.outerHTML.slice(0, 120)).toBeTruthy();
	}
}

/** WCAG contrast of two `rgb()` colours. */
function contrast(a: string, b: string): number {
	const lum = (color: string): number => {
		const [r, g, bl] = (color.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => {
			const c = Number(v) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		}) as [number, number, number];
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}

describe('BoardView', () => {
	it('shows one card per cut with pictures, cut numbers, durations and accessible names', async () => {
		const target = await renderView('board');
		await expect.element(page.getByRole('heading', { name: en.boardTitle, exact: true })).toBeVisible();
		expect(cards()).toHaveLength(3);
		expect(cards()[1]!.getAttribute('aria-label')).toBe('Cut 2: Close, 1.0s, Crossfade');
		expect(cards()[0]!.getAttribute('aria-current')).toBe('true');
		expect(host.querySelector('.cf-board__summary')?.textContent).toBe('3 cuts · 3.0s');
		// Pictures are drawn by the editor's PNG export and shown as object URLs.
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-board__picture img')).toHaveLength(3), { timeout: 13_000 });
		for (const img of host.querySelectorAll<HTMLImageElement>('.cf-board__picture img')) expect(img.src).toMatch(/^blob:/u);
		expect(host.querySelector('.cf-board__tag')?.textContent).toBe(en.reuseTag);
		expectNamedControls(host);
		expect(target.store.history()).toHaveLength(0);
	});

	it('selects by click and reorders by keyboard with one undo step per move', async () => {
		const target = await renderView('board', { pictures: false });
		await userEvent.click(cards()[2]!);
		expect(target.getState().activeSceneIndex).toBe(2);
		await expect.element(page.getByRole('button', { name: /^Cut 3:/u })).toHaveAttribute('aria-current', 'true');
		// Roving focus: arrows move focus, Alt+arrow moves the cut.
		cards()[0]!.focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(document.activeElement).toBe(cards()[1]);
		await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
		expect(order(target)).toEqual(['close', 'wide', 'end']);
		expect(document.activeElement).toBe(cards()[0]);
		expect(host.querySelector('[role="status"]')?.textContent).toBe('Cut 2 moved to position 1 of 3.');
		await userEvent.keyboard('{Alt>}{End}{/Alt}');
		expect(order(target)).toEqual(['wide', 'end', 'close']);
		expect(labels(target)).toEqual(['move-scene', 'move-scene']);
		target.undo();
		target.undo();
		expect(order(target)).toEqual(['wide', 'close', 'end']);
	});

	it('keeps keyboard focus on the Move earlier/later buttons when a move reaches either end', async () => {
		const target = await renderView('board', { pictures: false });
		await userEvent.click(cards()[1]!);
		const earlier = page.getByRole('button', { name: en.moveCutEarlier }).element() as HTMLButtonElement;
		const later = page.getByRole('button', { name: en.moveCutLater }).element() as HTMLButtonElement;
		earlier.focus();
		await userEvent.keyboard('{Enter}');
		expect(order(target)).toEqual(['close', 'wide', 'end']);
		// At the start: marked unavailable, still focused (a disabled button would drop focus to the page).
		await expect.element(earlier).toHaveAttribute('aria-disabled', 'true');
		expect(document.activeElement).toBe(earlier);
		await userEvent.keyboard('{Enter}');
		expect(order(target)).toEqual(['close', 'wide', 'end']);
		later.focus();
		await userEvent.keyboard('{Enter}{Enter}');
		expect(order(target)).toEqual(['wide', 'end', 'close']);
		await expect.element(later).toHaveAttribute('aria-disabled', 'true');
		expect(document.activeElement).toBe(later);
		expect(earlier.getAttribute('aria-disabled')).toBeNull();
		await userEvent.keyboard('{Enter}');
		expect(labels(target)).toEqual(['move-scene', 'move-scene', 'move-scene']);
	});

	it('reorders by dragging a card onto another and opens on double-click', async () => {
		const onopen = vi.fn();
		const target = await renderView('board', { pictures: false, onopen });
		const items = host.querySelectorAll<HTMLElement>('.cf-board__item');
		await userEvent.dragAndDrop(items[0]!, items[2]!);
		expect(order(target)).toEqual(['close', 'end', 'wide']);
		expect(labels(target)).toEqual(['move-scene']);
		await userEvent.dblClick(cards()[1]!);
		expect(onopen).toHaveBeenCalledWith('end');
	});

	it('renumbers cuts as one undo step, keeping set numbers when asked', async () => {
		const target = await renderView('board', { pictures: false });
		target.commands.moveScene('end', 0);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: en.renumberCuts }));
		expect(target.getState().document.scenes.map((scene) => scene.storyboard?.cutNumber)).toEqual(['1', '2', '3']);
		expect(labels(target)).toEqual(['move-scene', 'renumber-cuts']);
		await userEvent.click(page.getByRole('button', { name: en.renumberCuts }));
		expect(host.querySelector('[role="status"]')?.textContent).toBe(en.cutsAlreadyNumbered);
		expect(labels(target)).toHaveLength(2);
		target.undo();
		await userEvent.click(page.getByLabelText(en.keepCutNumbers));
		await userEvent.click(page.getByRole('button', { name: en.renumberCuts }));
		expect(host.querySelector('[role="status"]')?.textContent).toBe(en.cutsAlreadyNumbered);
	});

	it('switches the timing notation', async () => {
		await renderView('board', { pictures: false });
		await userEvent.selectOptions(page.getByLabelText(en.timingMode), 'sec_frames');
		expect(cards()[1]!.getAttribute('aria-label')).toBe('Cut 2: Close, 1+00, Crossfade');
	});
});

describe('EkonteView', () => {
	it('lists rows under the five ekonte columns with pictures', async () => {
		await renderView('ekonte');
		for (const name of [en.colCut, en.colPicture, en.colAction, en.colDialogue, en.colTime]) await expect.element(page.getByRole('columnheader', { name })).toBeVisible();
		expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
		await expect.element(page.getByRole('rowheader', { name: '2' })).toBeVisible();
		expect((page.getByLabelText('Dialogue, cut 2').element() as HTMLTextAreaElement).value).toBe('Ready?');
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-ekonte__picture img')).toHaveLength(3), { timeout: 13_000 });
		expect(host.querySelector('.cf-ekonte__picture img')?.getAttribute('alt')).toBe('Picture of cut 1');
		expectNamedControls(host);
	});

	it('commits text edits as one undo step each and restores on Escape', async () => {
		const target = await renderView('ekonte', { pictures: false });
		const action = page.getByLabelText('Action, cut 1');
		await userEvent.fill(action, 'A field at noon.');
		await userEvent.tab();
		expect(target.getState().document.scenes[0]!.storyboard!.action).toBe('A field at noon.');
		const telop = page.getByLabelText('Telop, cut 1');
		await userEvent.fill(telop, 'NOON');
		await userEvent.keyboard('{Enter}');
		expect(target.getState().document.scenes[0]!.storyboard!.telop).toBe('NOON');
		expect(labels(target)).toEqual(['update-storyboard', 'update-storyboard']);
		await userEvent.fill(telop, 'oops');
		await userEvent.keyboard('{Escape}');
		expect((telop.element() as HTMLInputElement).value).toBe('NOON');
		await userEvent.tab();
		expect(labels(target)).toHaveLength(2);
		target.undo();
		flushSync();
		expect((telop.element() as HTMLInputElement).value).toBe('');
	});

	it('reads durations in any notation and flags text it cannot read', async () => {
		const target = await renderView('ekonte', { pictures: false });
		const duration = page.getByLabelText('Duration, cut 2');
		await userEvent.fill(duration, '3+12');
		await userEvent.keyboard('{Enter}');
		expect(target.getState().document.scenes[1]!.durationMs).toBe(3500);
		expect((duration.element() as HTMLInputElement).value).toBe('3.5s');
		expect(labels(target)).toEqual(['update-scene']);
		await userEvent.fill(duration, 'soon');
		await userEvent.keyboard('{Enter}');
		await expect.element(duration).toHaveAttribute('aria-invalid', 'true');
		await expect.element(page.getByText(en.durationInvalid)).toBeVisible();
		expect(duration.element().getAttribute('aria-describedby')).toBe(host.querySelector('.cf-ekonte__error')?.id);
		expect(target.getState().document.scenes[1]!.durationMs).toBe(3500);
		await userEvent.keyboard('{Escape}');
		expect(duration.element().getAttribute('aria-invalid')).toBeNull();
		expect(labels(target)).toHaveLength(1);
		// The error belongs to the value it was typed over: when the field is rewritten with another stored
		// value (timing mode, undo), the error goes and does not come back with the old notation.
		await userEvent.fill(duration, 'abc');
		await userEvent.keyboard('{Enter}');
		await expect.element(duration).toHaveAttribute('aria-invalid', 'true');
		await userEvent.selectOptions(page.getByLabelText(en.timingMode), 'sec_frames');
		expect((duration.element() as HTMLInputElement).value).toBe('3+12');
		expect(duration.element().getAttribute('aria-invalid')).toBeNull();
		expect(host.querySelector('.cf-ekonte__error')).toBeNull();
		await userEvent.selectOptions(page.getByLabelText(en.timingMode), 'seconds');
		expect(duration.element().getAttribute('aria-invalid')).toBeNull();
		await userEvent.fill(duration, 'abc');
		await userEvent.keyboard('{Enter}');
		await expect.element(duration).toHaveAttribute('aria-invalid', 'true');
		target.undo();
		flushSync();
		expect((duration.element() as HTMLInputElement).value).toBe('1.0s');
		expect(duration.element().getAttribute('aria-invalid')).toBeNull();
		expect(host.querySelector('.cf-ekonte__error')).toBeNull();
	});

	it('selects the cut from its picture', async () => {
		const target = await renderView('ekonte', { pictures: false });
		await userEvent.click(page.getByRole('button', { name: 'Select cut 3' }));
		expect(target.getState().activeSceneIndex).toBe(2);
		expect(host.querySelector('tbody tr[aria-current="true"]')?.getAttribute('data-cf-scene')).toBe('end');
	});
});

describe('AnimaticPlayer', () => {
	it('shows captions timed with the picture, cross-fading in transitions', async () => {
		const target = await renderView('animatic');
		expect(target.getState().stageView).toBe('camera');
		expect(host.querySelector('.cf-stage__note')).toBeNull();
		target.seek(500);
		flushSync();
		expect(host.querySelectorAll('[data-cf-caption]')).toHaveLength(0);
		target.seek(1200);
		flushSync();
		expect(host.querySelector('[data-cf-caption="telop"]')?.textContent).toBe('DAWN');
		expect(host.querySelector('[data-cf-caption="dialogue"]')?.textContent).toBe('Ready?');
		expect(host.querySelector('[data-cf-caption-live]')?.textContent).toBe('DAWN — Ready?');
		// The crossfade into cut 2 runs over 600..1000 ms: its caption fades in.
		target.seek(800);
		flushSync();
		const opacity = Number((host.querySelector('[data-cf-caption="telop"]') as HTMLElement).style.opacity);
		expect(opacity).toBeGreaterThan(0);
		expect(opacity).toBeLessThan(1);
		await userEvent.click(page.getByRole('button', { name: en.captions }));
		expect(host.querySelectorAll('[data-cf-caption]')).toHaveLength(0);
		await expect.element(page.getByRole('button', { name: en.captions })).toHaveAttribute('aria-pressed', 'false');
	});

	it('plays, pauses, seeks by cut and steps frames from the keyboard', async () => {
		const target = await renderView('animatic');
		const next = page.getByRole('button', { name: en.nextCut });
		(next.element() as HTMLElement).focus();
		await userEvent.keyboard('k');
		expect(target.getState().playing).toBe(true);
		await userEvent.keyboard('K');
		expect(target.getState().playing).toBe(false);
		await userEvent.keyboard('{ArrowRight}');
		expect(target.getState().timeMs).toBe(1000);
		await userEvent.keyboard('{ArrowRight}');
		expect(target.getState().timeMs).toBe(2000);
		await userEvent.keyboard('{ArrowLeft}');
		expect(target.getState().timeMs).toBe(1000);
		await userEvent.keyboard('.');
		expect(target.getState().timeMs).toBe(1042);
		await userEvent.keyboard(',,');
		expect(target.getState().timeMs).toBe(958);
		await userEvent.keyboard('{End}');
		expect(target.getState().timeMs).toBe(3000);
		await userEvent.keyboard('{Home}');
		expect(target.getState().timeMs).toBe(0);
		await userEvent.click(page.getByRole('button', { name: 'Go to cut 3, 1.0s' }));
		expect(target.getState().timeMs).toBe(2000);
		await expect.element(page.getByRole('button', { name: 'Go to cut 3, 1.0s' })).toHaveAttribute('aria-current', 'true');
		expect(host.querySelector('[data-cf-animatic-position]')?.textContent).toBe('Cut 3 (3 of 3)');
		await userEvent.click(page.getByRole('button', { name: en.play }));
		expect(target.getState().playing).toBe(true);
		await userEvent.click(page.getByRole('button', { name: en.pause }));
		expect(target.getState().playing).toBe(false);
		expectNamedControls(host);
	});

	it('scrolls the cut strip, not the page, with many cuts and keeps the current cut in view', async () => {
		const base = storyboardScenes();
		const doc = { ...base, scenes: Array.from({ length: 150 }, (_, index) => ({ ...base.scenes[0]!, id: `cut-${index}`, name: `Cut ${index + 1}`, storyboard: { ...base.scenes[0]!.storyboard!, cutNumber: String(index + 1) } })) };
		editor = await createEditor({ document: doc, assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler() });
		component = mount(StoryboardHarness, { target: host, props: { editor, view: 'animatic' } });
		flushSync();
		const strip = host.querySelector<HTMLElement>('.cf-animatic__cuts')!;
		expect(strip.querySelectorAll('.cf-animatic__cut')).toHaveLength(150);
		expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth);
		// Nothing spills out of the player or the host.
		expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
		editor.seek(editor.getState().durationMs - 1);
		flushSync();
		const last = strip.querySelectorAll<HTMLElement>('.cf-animatic__cut')[149]!;
		expect(last.getAttribute('aria-current')).toBe('true');
		const box = strip.getBoundingClientRect();
		const own = last.getBoundingClientRect();
		expect(own.left).toBeGreaterThanOrEqual(box.left);
		expect(own.right).toBeLessThanOrEqual(box.right);
	});

	it('restores the stage view when it unmounts', async () => {
		const target = await renderView('animatic');
		expect(target.getState().stageView).toBe('camera');
		unmount(component!);
		component = undefined;
		expect(target.getState().stageView).toBe('canvas');
	});

	it('plays template variables with their defaults, not placeholders, and keeps a preview already on', async () => {
		const target = await renderView('animatic');
		// No preview was on: the player turns on the defaults (`{}`) and turns them off again when it unmounts.
		expect(target.getState().templatePreview).toEqual({});
		unmount(component!);
		component = undefined;
		expect(target.getState().templatePreview).toBeNull();
		// A preview the user set stays as it is, during and after.
		target.setTemplatePreview({ headline: 'Mine' });
		const mine = target.getState().templatePreview;
		component = mount(StoryboardHarness, { target: host, props: { editor: target, view: 'animatic' } });
		flushSync();
		expect(target.getState().templatePreview).toBe(mine);
		unmount(component);
		component = undefined;
		expect(target.getState().templatePreview).toBe(mine);
	});
});

describe('Studio view switcher', () => {
	async function renderStudio(props: Record<string, unknown> = {}): Promise<Editor> {
		const box: { editor: Editor | undefined } = { editor: undefined };
		component = mount(Harness, {
			target: host,
			props: { document: storyboardScenes(), assets: noAssets, fonts: noFonts, onready: (ready: Editor) => (box.editor = ready), options: { resolution: 1, scheduler: manualScheduler() }, ...props }
		});
		await vi.waitFor(() => expect(props['view'] && props['view'] !== 'design' ? box.editor !== undefined : box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
		flushSync();
		return box.editor!;
	}

	it('switches between Design, Board, Ekonte and Animatic as tabs', async () => {
		const target = await renderStudio();
		const tabs = page.getByRole('tab');
		expect(tabs.elements().map((tab) => tab.textContent)).toEqual([en.viewDesign, en.viewBoard, en.viewEkonte, en.viewAnimatic]);
		await expect.element(page.getByRole('tab', { name: en.viewDesign })).toHaveAttribute('aria-selected', 'true');
		const panel = host.querySelector('[role="tabpanel"]')!;
		expect(panel.getAttribute('aria-labelledby')).toBe(page.getByRole('tab', { name: en.viewDesign }).element().id);
		target.play();
		await userEvent.click(page.getByRole('tab', { name: en.viewBoard }));
		expect(target.getState().playing).toBe(false);
		await expect.element(page.getByRole('heading', { name: en.boardTitle, exact: true })).toBeVisible();
		expect(host.querySelector('.cf-stage')).toBeNull();
		// Arrow keys move along the tabs and activate them.
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(page.getByRole('tab', { name: en.viewEkonte })).toHaveAttribute('aria-selected', 'true');
		expect(document.activeElement).toBe(page.getByRole('tab', { name: en.viewEkonte }).element());
		await expect.element(page.getByRole('heading', { name: en.ekonteTitle, exact: true })).toBeVisible();
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(page.getByRole('heading', { name: en.animaticTitle, exact: true })).toBeVisible();
		expect(target.canvas.isConnected).toBe(true);
		await userEvent.keyboard('{Home}');
		await vi.waitFor(() => expect(target.overlay?.isConnected).toBe(true));
		expect(target.getState().stageView).toBe('canvas');
		expectNamedControls(host);
	});

	it('Space on the page plays only in the views with a transport', async () => {
		const target = await renderStudio({ view: 'board' });
		// A press on a non-focusable part of the view engages this Studio with focus on the page body.
		await userEvent.click(page.getByRole('heading', { name: en.boardTitle, exact: true }));
		expect(document.activeElement).toBe(document.body);
		await userEvent.keyboard(' ');
		expect(target.getState().playing).toBe(false);
		await userEvent.click(page.getByRole('tab', { name: en.viewAnimatic }));
		await userEvent.click(page.getByRole('heading', { name: en.animaticTitle, exact: true }));
		expect(document.activeElement).toBe(document.body);
		await userEvent.keyboard(' ');
		expect(target.getState().playing).toBe(true);
		target.pause();
	});

	it('pauses when the host changes the view through bind:view', async () => {
		const box: { editor: Editor | undefined } = { editor: undefined };
		const harness = mount(ViewHarness, {
			target: host,
			props: { document: storyboardScenes(), assets: noAssets, fonts: noFonts, onready: (ready: Editor) => (box.editor = ready), options: { resolution: 1, scheduler: manualScheduler() } }
		});
		component = harness;
		await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
		const target = box.editor!;
		target.play();
		expect(target.getState().playing).toBe(true);
		(harness as unknown as { setView: (view: string) => void }).setView('board');
		flushSync();
		await expect.element(page.getByRole('heading', { name: en.boardTitle, exact: true })).toBeVisible();
		expect(target.getState().playing).toBe(false);
		target.play();
		(harness as unknown as { setView: (view: string) => void }).setView('animatic');
		flushSync();
		expect(target.getState().playing).toBe(false);
	});

	it('a double-click on a board card opens the cut in Design', async () => {
		const target = await renderStudio({ view: 'board' });
		await userEvent.dblClick(page.getByRole('button', { name: /^Cut 2:/u }));
		await expect.element(page.getByRole('tab', { name: en.viewDesign })).toHaveAttribute('aria-selected', 'true');
		expect(target.getState().activeSceneIndex).toBe(1);
	});

	it('Studio undo reverts a board move', async () => {
		const target = await renderStudio({ view: 'board' });
		cards()[0]!.focus();
		await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
		expect(order(target)).toEqual(['close', 'wide', 'end']);
		await userEvent.click(page.getByRole('button', { name: en.undo }));
		expect(order(target)).toEqual(['wide', 'close', 'end']);
	});

	it('keeps text at AA contrast and a visible focus ring in both themes', async () => {
		for (const theme of ['light', 'dark'] as const) {
			await renderStudio({ view: 'board', theme });
			const card = cards()[1]!;
			const panel = getComputedStyle(card).backgroundColor;
			expect(contrast(getComputedStyle(card.querySelector('.cf-board__name')!).color, panel), `${theme} name`).toBeGreaterThanOrEqual(4.5);
			expect(contrast(getComputedStyle(card.querySelector('.cf-board__meta')!).color, panel), `${theme} meta`).toBeGreaterThanOrEqual(4.5);
			const current = cards()[0]!.querySelector('.cf-board__cut')!;
			expect(contrast(getComputedStyle(current).color, getComputedStyle(current).backgroundColor), `${theme} current cut`).toBeGreaterThanOrEqual(4.5);
			const tab = page.getByRole('tab', { name: en.viewBoard }).element();
			expect(contrast(getComputedStyle(tab).color, getComputedStyle(tab).backgroundColor), `${theme} tab`).toBeGreaterThanOrEqual(4.5);
			card.focus();
			await userEvent.keyboard('{ArrowLeft}');
			const focused = getComputedStyle(cards()[0]!);
			expect(focused.outlineStyle).toBe('solid');
			expect(Number.parseFloat(focused.outlineWidth)).toBeGreaterThanOrEqual(2);
			unmount(component!);
			component = undefined;
		}
	});
});

describe('storyboard view messages', () => {
	it('ship in Japanese and Brazilian Portuguese', async () => {
		await renderView('board', { pictures: false, messages: ja });
		await expect.element(page.getByRole('heading', { name: 'ボード' })).toBeVisible();
		expect(cards()[0]!.getAttribute('aria-label')).toBe('カット 1: Wide、1.0s、カット');
		unmount(component!);
		component = undefined;
		component = mount(StoryboardHarness, { target: host, props: { editor: editor!, view: 'ekonte', pictures: false, messages: ptBR } });
		flushSync();
		await expect.element(page.getByRole('columnheader', { name: 'Diálogo / som' })).toBeVisible();
		expect(page.getByLabelText('Letreiro, corte 3').element()).toBeTruthy();
		expect(ja.cameraMoves.pan_right).toBe('右パン');
		expect(Object.keys(ptBR.shotSizes)).toEqual(Object.keys(en.shotSizes));
	});

	it('createScenePictures succeeds when an image variable has an empty default or lenient preview', async () => {
		const doc = storyboardScenes() as CFDocument;
		const withEmptyVar: CFDocument = {
			...doc,
			variables: { headline: { type: 'text', default: 'Demo' }, photo: { type: 'image', default: '' } },
			scenes: [
				{
					...doc.scenes[0]!,
					layers: [
						{
							...doc.scenes[0]!.layers[0]!,
							children: [{ id: 'p', type: 'image', visible: true, locked: false, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, opacity: 1, assetId: { var: 'photo' }, width: 40, height: 40, fit: 'cover' }]
						}
					]
				},
				...doc.scenes.slice(1)
			]
		};
		editor = await createEditor({ document: withEmptyVar, assets: noAssets, fonts: noFonts, resolution: 1, scheduler: manualScheduler() });
		const updates: string[] = [];
		const pics = createScenePictures(editor, { width: 120, onchange: () => updates.push('updated') });
		try {
			pics.update(withEmptyVar, [{ sceneId: withEmptyVar.scenes[0]!.id, atMs: 0 }]);
			await vi.waitFor(() => expect(pics.get(withEmptyVar.scenes[0]!.id)?.url).toMatch(/^blob:/u), { timeout: 10_000 });
			expect(pics.get(withEmptyVar.scenes[0]!.id)?.failed).toBe(false);
			editor.setTemplatePreview({ headline: 'Partial' });
			pics.update(withEmptyVar, [{ sceneId: withEmptyVar.scenes[0]!.id, atMs: 0 }]);
			await vi.waitFor(() => expect(updates.length).toBeGreaterThanOrEqual(2), { timeout: 10_000 });
			expect(pics.get(withEmptyVar.scenes[0]!.id)?.failed).toBe(false);
		} finally {
			pics.destroy();
		}
	});

	it('AnimaticPlayer ignores repeated Space/K keys and BoardView clears drop highlight on dragleave', async () => {
		const target = await renderView('animatic');
		const section = host.querySelector<HTMLElement>('.cf-animatic')!;
		section.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, repeat: true }));
		section.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true, repeat: true }));
		expect(target.getState().playing).toBe(false);
		unmount(component!);
		component = undefined;

		component = mount(StoryboardHarness, { target: host, props: { editor: target, view: 'board', pictures: false } });
		flushSync();
		const items = host.querySelectorAll<HTMLElement>('.cf-board__item');
		items[0]!.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }));
		items[1]!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
		flushSync();
		expect(items[1]!.classList.contains('cf-board__item--drop')).toBe(true);
		items[1]!.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: host }));
		flushSync();
		expect(items[1]!.classList.contains('cf-board__item--drop')).toBe(false);
	});
});
