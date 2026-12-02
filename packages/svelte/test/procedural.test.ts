import { findNode, parseDocument, type CFDocument, type Editor, type Node, type ProceduralNode } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { en, ja, ptBR, type MessageOverrides } from '../src/index.js';
import Harness from './Harness.svelte';
import LocaleHarness from './LocaleHarness.svelte';
import { editingScenes, manualScheduler, noAssets, noFonts } from './fixtures.js';

// CF-307: procedural elements from the Elements panel, the Inspector's Procedural and Effects
// sections, and effect bands on the timeline rows (real DOM, real editor).

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	host = document.createElement('div');
	host.style.height = '900px';
	host.style.width = '1280px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	host.remove();
	vi.restoreAllMocks();
});

async function renderStudio(document: CFDocument = editingScenes()): Promise<Editor> {
	const box: { editor: Editor | undefined } = { editor: undefined };
	component = mount(Harness, {
		target: host,
		props: {
			document,
			assets: noAssets,
			fonts: noFonts,
			onready: (editor: Editor) => {
				box.editor = editor;
			},
			options: { resolution: 1, scheduler: manualScheduler() }
		}
	});
	await vi.waitFor(() => expect(box.editor?.overlay?.isConnected).toBe(true), { timeout: 10_000 });
	flushSync();
	return box.editor!;
}

const node = (editor: Editor, id: string): Node => findNode(editor.getState().document, id)!.node;
const labels = (editor: Editor): string[] => editor.store.history().map((entry) => entry.label);
const section = (name: string): HTMLElement => host.querySelector<HTMLElement>(`[data-cf-section="${name}"]`)!;
/** The visible label of a control (a wrapping label's own text, without the options of a select). */
function labelOf(input: HTMLElement): string | undefined {
	const owner = (input as HTMLInputElement).labels?.[0];
	return (owner?.querySelector('.cf-inspector__label') ?? owner)?.textContent?.trim();
}

/** A field of an Inspector section, by its exact label. */
function field(sectionName: string, label: string): HTMLInputElement {
	const out = [...section(sectionName).querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].find((input) => {
		return labelOf(input) === label;
	});
	if (!out) throw new Error(`no field "${label}" in section ${sectionName}`);
	return out as HTMLInputElement;
}

async function commit(input: HTMLInputElement, value: string): Promise<void> {
	await userEvent.fill(input, value);
	await userEvent.keyboard('{Enter}');
	flushSync();
}

function withProcedural(): CFDocument {
	const document = editingScenes();
	const particles: ProceduralNode = {
		id: 'p',
		name: 'Sparks',
		type: 'procedural',
		visible: true,
		locked: false,
		transform: { x: 200, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 },
		opacity: 1,
		width: 120,
		height: 120,
		preset: 'particles',
		seed: 4,
		params: { count: 40 }
	};
	const chart: ProceduralNode = { ...particles, id: 'c', name: 'Chart', preset: 'bar-chart', seed: 1, params: { values: '1, 2, 3' }, transform: { ...particles.transform, x: 20 } };
	document.scenes[0]!.durationMs = 3000;
	document.scenes[0]!.layers[0]!.children.push(particles, chart);
	return document;
}

describe('Elements panel: procedural elements', () => {
	it('inserts a chart, particles and a spectrum, each one selected undo step', async () => {
		const editor = await renderStudio();
		for (const [kind, preset, label] of [
			['Chart', 'bar-chart', 'Bar chart'],
			['Particles', 'particles', 'Particles'],
			['Spectrum', 'spectrum', 'Spectrum']
		] as const) {
			const before = editor.store.history().length;
			await userEvent.click(page.getByRole('button', { name: `Insert ${kind}` }));
			expect(editor.store.history()).toHaveLength(before + 1);
			const [id] = editor.getState().selection;
			expect(node(editor, id!)).toMatchObject({ type: 'procedural', preset });
			flushSync();
			expect(section('procedural')).not.toBeNull();
			expect(field('procedural', 'Kind').value).toBe(preset);
			// The status line names an unnamed procedural element by its kind, as Layers and the timeline do.
			await expect.element(page.getByText(`1 element selected: ${label}`, { exact: true })).toBeInTheDocument();
		}
		const last = editor.getState().selection[0]!;
		editor.undo();
		expect(findNode(editor.getState().document, last)).toBeUndefined();
		expect(parseDocument(editor.getState().document).ok).toBe(true);
	});
});

describe('Inspector: Procedural section', () => {
	it('edits numbers within range, choices, colours and the seed, one undo step each', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['p']);
		flushSync();
		const start = editor.store.history().length;
		await commit(field('procedural', 'Count'), '99999');
		expect((node(editor, 'p') as ProceduralNode).params.count).toBe(2000);
		await userEvent.selectOptions(field('procedural', 'Emitter') as unknown as HTMLSelectElement, 'ring');
		expect((node(editor, 'p') as ProceduralNode).params.emitter).toBe('ring');
		await commit(field('procedural', 'Fade (%)'), '40');
		expect((node(editor, 'p') as ProceduralNode).params.fade).toBeCloseTo(0.4, 5);
		await commit(field('procedural', 'Seed'), '123');
		expect((node(editor, 'p') as ProceduralNode).seed).toBe(123);
		await userEvent.click(page.getByRole('button', { name: en.reseedLabel }));
		expect((node(editor, 'p') as ProceduralNode).seed).not.toBe(123);
		expect(labels(editor).slice(start)).toEqual(['set-procedural', 'set-procedural', 'set-procedural', 'set-procedural-seed', 'set-procedural-seed']);
		editor.undo();
		expect((node(editor, 'p') as ProceduralNode).seed).toBe(123);
		expect(parseDocument(editor.getState().document).ok).toBe(true);
	});

	it('validates the values list with a linked error and never writes a bad list', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['c']);
		flushSync();
		const values = field('procedural', 'Values');
		await userEvent.fill(values, '1, two, 3');
		values.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect((node(editor, 'c') as ProceduralNode).params.values).toBe('1, 2, 3');
		expect(values.getAttribute('aria-invalid')).toBe('true');
		const error = window.document.getElementById(values.getAttribute('aria-errormessage')!)!;
		expect(error.textContent).toBe('Values must be numbers separated by commas.');
		await userEvent.fill(values, '4, 5, {{sales}}');
		values.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect((node(editor, 'c') as ProceduralNode).params.values).toBe('4, 5, {{sales}}');
		expect(values.getAttribute('aria-invalid')).toBeNull();
	});

	it('keeps one error per list field: Escape clears it, a valid entry elsewhere does not (review)', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['c']);
		flushSync();
		const values = field('procedural', 'Values');
		const labelsField = field('procedural', 'Labels');
		const reject = async (): Promise<void> => {
			await userEvent.fill(values, '1, two, 3');
			values.dispatchEvent(new Event('change', { bubbles: true }));
			flushSync();
			expect(values.getAttribute('aria-invalid')).toBe('true');
		};
		await reject();
		// A valid list in another field keeps the rejected field marked (it still shows the bad text).
		await userEvent.fill(labelsField, 'x, y, z');
		labelsField.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect((node(editor, 'c') as ProceduralNode).params).toMatchObject({ values: '1, 2, 3', labels: 'x, y, z' });
		expect(values.value).toBe('1, two, 3');
		expect(values.getAttribute('aria-invalid')).toBe('true');
		expect(window.document.getElementById(values.getAttribute('aria-errormessage')!)?.textContent).toBe('Values must be numbers separated by commas.');
		expect(labelsField.getAttribute('aria-invalid')).toBeNull();
		// Escape puts the stored value back and drops the error with it.
		values.focus();
		await userEvent.keyboard('{Escape}');
		flushSync();
		expect(values.value).toBe('1, 2, 3');
		expect(values.getAttribute('aria-invalid')).toBeNull();
		expect(section('procedural').querySelector('.cf-inspector__error')).toBeNull();
	});

	it('switches the kind in one step, and asks for a single procedural element', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['p']);
		flushSync();
		await userEvent.selectOptions(field('procedural', 'Kind') as unknown as HTMLSelectElement, 'spectrum');
		expect(node(editor, 'p')).toMatchObject({ preset: 'spectrum', params: {} });
		flushSync();
		expect(section('procedural').textContent).toContain(en.spectrumSynthetic);
		expect(labels(editor).at(-1)).toBe('set-procedural-preset');
		editor.select(['p', 'c']);
		flushSync();
		expect(section('procedural').textContent).toContain(en.proceduralOneOnly);
		editor.select(['a']);
		flushSync();
		expect(section('procedural')).toBeNull();
	});
});

describe('Inspector: Effects section', () => {
	it('adds in, loop and out effects and edits them within range, one undo step per edit', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['p']);
		flushSync();
		const start = editor.store.history().length;
		const addButton = page.getByRole('button', { name: 'Add effect' });
		await userEvent.click(addButton);
		const newPhase = (): HTMLSelectElement => host.querySelector<HTMLSelectElement>('[data-cf-new-effect-phase]')!;
		const newPreset = (): HTMLSelectElement => host.querySelector<HTMLSelectElement>('[data-cf-new-effect-preset]')!;
		await userEvent.selectOptions(newPhase(), 'loop');
		await userEvent.selectOptions(newPreset(), 'pulse');
		await userEvent.click(addButton);
		await userEvent.selectOptions(newPhase(), 'out');
		await userEvent.click(addButton);
		expect(node(editor, 'p').effects).toEqual([
			{ phase: 'in', preset: 'fade' },
			{ phase: 'loop', preset: 'pulse' },
			{ phase: 'out', preset: 'fade' }
		]);
		const item = (index: number): HTMLElement => section('effects').querySelectorAll<HTMLElement>('li[data-cf-effect]')[index]!;
		const inItem = (index: number, label: string): HTMLInputElement =>
			[...item(index).querySelectorAll<HTMLInputElement>('input, select')].find((input) => labelOf(input) === label)!;
		await commit(inItem(0, 'Duration (ms)'), '800');
		await commit(inItem(0, 'Delay (ms)'), '200');
		await commit(inItem(1, 'Amount'), '500');
		expect(node(editor, 'p').effects!.slice(0, 2)).toEqual([
			{ phase: 'in', preset: 'fade', durationMs: 800, delayMs: 200 },
			{ phase: 'loop', preset: 'pulse', amount: 1 }
		]);
		expect(inItem(1, 'Period (ms)')).toBeDefined();
		await userEvent.selectOptions(inItem(0, 'Effect') as unknown as HTMLSelectElement, 'zoom');
		expect(node(editor, 'p').effects![0]).toMatchObject({ preset: 'zoom' });
		expect(labels(editor).slice(start)).toEqual(['add-effect', 'add-effect', 'add-effect', 'update-effect', 'update-effect', 'update-effect', 'update-effect']);
		await userEvent.click(page.getByRole('button', { name: 'Move Effect 3: Out Fade earlier' }));
		expect(node(editor, 'p').effects!.map((effect) => effect.phase)).toEqual(['in', 'out', 'loop']);
		await userEvent.click(page.getByRole('button', { name: 'Remove Effect 2: Out Fade' }));
		expect(node(editor, 'p').effects!.map((effect) => effect.phase)).toEqual(['in', 'loop']);
		editor.undo();
		expect(node(editor, 'p').effects!.map((effect) => effect.phase)).toEqual(['in', 'out', 'loop']);
		expect(parseDocument(editor.getState().document).ok).toBe(true);
		// The timeline row shows a band per effect and reads them out.
		flushSync();
		const bands = host.querySelectorAll('[data-cf-row="p"] [data-cf-effect-band], [data-cf-effect-band]');
		expect(bands.length).toBeGreaterThanOrEqual(3);
		editor.select(['p', 'c']);
		flushSync();
		expect(section('effects').textContent).toContain(en.effectsOneOnly);
	});

	it('moves the new-effect preset to one the chosen phase draws, never a blank select (review)', async () => {
		const editor = await renderStudio(withProcedural());
		editor.select(['p']);
		flushSync();
		const newPhase = (): HTMLSelectElement => host.querySelector<HTMLSelectElement>('[data-cf-new-effect-phase]')!;
		const newPreset = (): HTMLSelectElement => host.querySelector<HTMLSelectElement>('[data-cf-new-effect-preset]')!;
		await userEvent.selectOptions(newPreset(), 'bounce');
		await userEvent.selectOptions(newPhase(), 'out');
		flushSync();
		expect(newPreset().selectedIndex).toBe(0);
		expect(newPreset().value).toBe('fade');
		// A preset the new phase also draws is kept.
		await userEvent.selectOptions(newPreset(), 'zoom');
		await userEvent.selectOptions(newPhase(), 'in');
		flushSync();
		expect(newPreset().value).toBe('zoom');
		await userEvent.click(page.getByRole('button', { name: 'Add effect' }));
		expect(node(editor, 'p').effects).toEqual([{ phase: 'in', preset: 'zoom' }]);
	});

	it('effect fields and buttons are labelled in ja and pt-BR, and the section fits 375 px', async () => {
		host.style.width = '375px';
		host.style.height = '812px';
		let setMessages: (next: MessageOverrides | undefined) => void = () => {};
		const box: { editor: Editor | undefined } = { editor: undefined };
		const document = withProcedural();
		(document.scenes[0]!.layers[0]!.children.find((item) => item.id === 'p') as ProceduralNode).effects = [{ phase: 'in', preset: 'zoom', durationMs: 400 }];
		component = mount(LocaleHarness, {
			target: host,
			props: {
				document,
				assets: noAssets,
				fonts: noFonts,
				options: { resolution: 1, scheduler: manualScheduler() },
				onready: (editor: Editor, set: (next: MessageOverrides | undefined) => void) => {
					box.editor = editor;
					setMessages = set;
				}
			}
		});
		await vi.waitFor(() => expect(box.editor).toBeDefined(), { timeout: 10_000 });
		box.editor!.select(['p']);
		flushSync();
		setMessages(ja);
		flushSync();
		await expect.element(page.getByRole('button', { name: 'エフェクトを追加' })).toBeInTheDocument();
		expect(section('procedural').textContent).toContain(ja.proceduralSection);
		expect(page.getByLabelText(ja.proceduralParams.count, { exact: true }).elements()).toHaveLength(1);
		setMessages(ptBR);
		flushSync();
		expect(section('effects').textContent).toContain(ptBR.effectsSection);
		expect(page.getByLabelText(ptBR.fieldSeed, { exact: true }).elements()).toHaveLength(1);
		for (const name of ['procedural', 'effects']) {
			const box = section(name);
			expect(box.scrollWidth, name).toBeLessThanOrEqual(box.clientWidth + 1);
		}
		expect(window.document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
	});
});
