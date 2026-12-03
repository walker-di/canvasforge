// Audit #11 #25g: components rebind cleanly when their `editor` prop swaps from editorA to editorB.
import { createEditor, findNode, type CFDocument, type Editor } from '@canvasforge/editor';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { en } from '../src/index.js';
import EditorSwapHarness, { type HarnessKind } from './EditorSwapHarness.svelte';
import { manualScheduler, noAssets, noFonts } from './fixtures.js';

let host: HTMLElement;
let component: ReturnType<typeof mount> | undefined;
const editors: Editor[] = [];

beforeEach(() => {
	host = document.createElement('div');
	host.style.width = '1024px';
	host.style.height = '700px';
	document.body.appendChild(host);
});

afterEach(() => {
	if (component) unmount(component);
	component = undefined;
	while (editors.length > 0) editors.pop()?.destroy();
	host.remove();
	vi.restoreAllMocks();
});

function makeDoc(opts: {
	id: string;
	title: string;
	sceneId?: string;
	sceneName?: string;
	nodeId?: string;
	nodeName: string;
	x: number;
	color: string;
	varName?: string;
	varDefault?: string;
	dialogue?: string;
	keyframed?: boolean;
}): CFDocument {
	const sceneId = opts.sceneId ?? `${opts.id}-s1`;
	const nodeId = opts.nodeId ?? `${opts.id}-n1`;
	return {
		schemaVersion: '1.0',
		id: opts.id,
		title: opts.title,
		width: 400,
		height: 200,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		variables: opts.varName ? { [opts.varName]: { type: 'text', default: opts.varDefault ?? 'val' } } : {},
		scenes: [
			{
				id: sceneId,
				name: opts.sceneName ?? `${opts.title} Scene 1`,
				durationMs: 1000,
				storyboard: opts.dialogue ? { cutNumber: '1', action: '', dialogue: opts.dialogue, sound: '', telop: `Telop ${opts.title}` } : undefined,
				layers: [
					{
						id: `${sceneId}-layer`,
						name: `${opts.title} Layer`,
						visible: true,
						locked: false,
						opacity: 1,
						children: [
							{
								id: nodeId,
								type: 'shape',
								shape: 'rect',
								name: opts.nodeName,
								visible: true,
								locked: false,
								transform: {
									x: opts.x,
									y: 20,
									scaleX: 1,
									scaleY: 1,
									rotation: 0,
									skewX: 0,
									skewY: 0,
									anchorX: 0,
									anchorY: 0
								},
								opacity: opts.keyframed
									? {
											keyframes: [
												{ atMs: 0, value: 0.2 },
												{ atMs: 500, value: 1 }
											]
										}
									: 1,
								width: 80,
								height: 40,
								fill: opts.color
							}
						]
					}
				]
			},
			{
				id: `${opts.id}-s2`,
				name: `${opts.title} Scene 2`,
				durationMs: 1500,
				layers: [
					{
						id: `${opts.id}-s2-layer`,
						name: 'Content',
						visible: true,
						locked: false,
						opacity: 1,
						children: []
					}
				]
			}
		],
		audioTracks: []
	};
}

async function createTestEditor(document: CFDocument, mountStage = false): Promise<Editor> {
	let mountTarget: HTMLElement | undefined;
	if (mountStage) {
		mountTarget = window.document.createElement('div');
		mountTarget.style.cssText = 'width: 400px; height: 200px';
		host.appendChild(mountTarget);
	}
	const editor = await createEditor({
		document,
		assets: noAssets,
		fonts: noFonts,
		resolution: 1,
		scheduler: manualScheduler(),
		...(mountTarget ? { mount: mountTarget } : {})
	});
	editors.push(editor);
	return editor;
}

function mountSwap(kind: HarnessKind, editor: Editor, pictures = false): { setEditor: (next: Editor) => void } {
	component = mount(EditorSwapHarness, {
		target: host,
		props: { kind, editor, pictures }
	});
	flushSync();
	return component as unknown as { setEditor: (next: Editor) => void };
}

describe('Reactive editor prop swaps', () => {
	it('LayersPanel rebinds tree rows and selection actions when editor swaps', async () => {
		const editorA = await createTestEditor(makeDoc({ id: 'a', title: 'Doc A', nodeName: 'Alpha Box', x: 10, color: '#ef4444' }), true);
		const editorB = await createTestEditor(makeDoc({ id: 'b', title: 'Doc B', nodeName: 'Beta Rect', x: 50, color: '#22c55e' }), true);

		const harness = mountSwap('layers', editorA);
		expect(host.querySelector('[data-cf-row="a-n1"]')?.textContent).toContain('Alpha Box');

		harness.setEditor(editorB);
		flushSync();

		expect(host.querySelector('[data-cf-row="a-n1"]')).toBeNull();
		const betaRow = host.querySelector<HTMLElement>('[data-cf-row="b-n1"]')!;
		expect(betaRow.textContent).toContain('Beta Rect');

		await userEvent.click(betaRow);
		expect(editorB.getState().selection).toEqual(['b-n1']);
		expect(editorA.getState().selection).toEqual([]);
	});

	it('Inspector rebinds even when sceneId and nodeId match, and edits the new editor', async () => {
		const editorA = await createTestEditor(
			makeDoc({ id: 'a', title: 'Doc A', sceneId: 'shared-scene', nodeId: 'shared-node', nodeName: 'Alpha Box', x: 42, color: '#ef4444' }),
			true
		);
		const editorB = await createTestEditor(
			makeDoc({ id: 'b', title: 'Doc B', sceneId: 'shared-scene', nodeId: 'shared-node', nodeName: 'Beta Rect', x: 185, color: '#22c55e' }),
			true
		);
		editorA.select(['shared-node']);
		editorB.select(['shared-node']);

		const harness = mountSwap('inspector', editorA);
		const nameInput = () => page.getByLabelText(en.fieldName, { exact: true }).element() as HTMLInputElement;
		const xInput = () => page.getByLabelText(en.fieldX, { exact: true }).element() as HTMLInputElement;
		expect(nameInput().value).toBe('Alpha Box');
		expect(xInput().value).toBe('42');

		harness.setEditor(editorB);
		flushSync();

		expect(nameInput().value).toBe('Beta Rect');
		expect(xInput().value).toBe('185');

		await userEvent.fill(nameInput(), 'Updated Beta');
		await userEvent.keyboard('{Enter}');
		flushSync();

		expect(findNode(editorB.getState().document, 'shared-node')?.node.name).toBe('Updated Beta');
		expect(findNode(editorA.getState().document, 'shared-node')?.node.name).toBe('Alpha Box');
	});

	it('BoardView recreates scene pictures and binds selection to the swapped editor', async () => {
		const editorA = await createTestEditor(makeDoc({ id: 'a', title: 'Doc A', nodeName: 'Alpha Box', x: 10, color: '#ef4444' }));
		const editorB = await createTestEditor(makeDoc({ id: 'b', title: 'Doc B', nodeName: 'Beta Rect', x: 50, color: '#22c55e' }));

		const harness = mountSwap('board', editorA, true);
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-board__picture img')).toHaveLength(2), { timeout: 10_000 });
		expect(host.querySelector('[data-cf-scene="a-s1"]')).not.toBeNull();

		harness.setEditor(editorB);
		flushSync();

		expect(host.querySelector('[data-cf-scene="a-s1"]')).toBeNull();
		expect(host.querySelector('[data-cf-scene="b-s1"]')).not.toBeNull();
		expect(host.querySelector('[data-cf-scene="b-s2"]')).not.toBeNull();
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-board__picture img')).toHaveLength(2), { timeout: 10_000 });

		await userEvent.click(host.querySelector<HTMLButtonElement>('[data-cf-scene="b-s2"] .cf-board__card')!);
		expect(editorB.getState().activeSceneIndex).toBe(1);
		expect(editorA.getState().activeSceneIndex).toBe(0);
	});

	it('EkonteView recreates scene pictures, clears stale validation errors, and commits edits to the swapped editor', async () => {
		const editorA = await createTestEditor(
			makeDoc({ id: 'a', title: 'Doc A', sceneId: 'shared-s1', nodeName: 'Alpha Box', x: 10, color: '#ef4444', dialogue: 'Line A' })
		);
		const editorB = await createTestEditor(
			makeDoc({ id: 'b', title: 'Doc B', sceneId: 'shared-s1', nodeName: 'Beta Rect', x: 50, color: '#22c55e', dialogue: 'Line B' })
		);

		const harness = mountSwap('ekonte', editorA, true);
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-ekonte__picture img')).toHaveLength(2), { timeout: 10_000 });

		// Trigger an invalid duration state on editorA's scene.
		const durationInputA = host.querySelector<HTMLInputElement>('[data-cf-scene="shared-s1"] [data-cf-field="duration"]')!;
		await userEvent.fill(durationInputA, 'not-a-duration');
		await userEvent.keyboard('{Enter}');
		flushSync();
		expect(durationInputA.getAttribute('aria-invalid')).toBe('true');

		harness.setEditor(editorB);
		flushSync();

		const durationInputB = host.querySelector<HTMLInputElement>('[data-cf-scene="shared-s1"] [data-cf-field="duration"]')!;
		expect(durationInputB.getAttribute('aria-invalid')).toBeNull();
		await vi.waitFor(() => expect(host.querySelectorAll('.cf-ekonte__picture img')).toHaveLength(2), { timeout: 10_000 });

		const dialogueB = host.querySelector<HTMLTextAreaElement>('[data-cf-scene="shared-s1"] textarea[placeholder="Dialogue"]')!;
		expect(dialogueB.value).toBe('Line B');
		await userEvent.fill(dialogueB, 'Edited Line B');
		dialogueB.blur();
		flushSync();

		expect(editorB.getState().document.scenes[0]?.storyboard?.dialogue).toBe('Edited Line B');
		expect(editorA.getState().document.scenes[0]?.storyboard?.dialogue).toBe('Line A');
	});

	it('AnimaticPlayer restores previous editor state/stage and sets up the swapped editor', async () => {
		const editorA = await createTestEditor(
			makeDoc({ id: 'a', title: 'Doc A', nodeName: 'Alpha Box', x: 10, color: '#ef4444', dialogue: 'Line A' })
		);
		const editorB = await createTestEditor(
			makeDoc({ id: 'b', title: 'Doc B', nodeName: 'Beta Rect', x: 50, color: '#22c55e', dialogue: 'Line B' })
		);

		const harness = mountSwap('animatic', editorA);
		await vi.waitFor(() => expect(editorA.canvas.isConnected).toBe(true));
		expect(editorA.getState().stageView).toBe('camera');
		expect(editorA.getState().templatePreview).toEqual({});
		expect(host.querySelector('[data-cf-caption="dialogue"]')?.textContent).toBe('Line A');

		harness.setEditor(editorB);
		flushSync();

		await vi.waitFor(() => expect(editorB.canvas.isConnected).toBe(true));
		expect(editorA.canvas.isConnected).toBe(false);
		expect(editorA.getState().stageView).toBe('canvas');
		expect(editorA.getState().templatePreview).toBeNull();
		expect(editorB.getState().stageView).toBe('camera');
		expect(editorB.getState().templatePreview).toEqual({});
		expect(host.querySelector('[data-cf-caption="dialogue"]')?.textContent).toBe('Line B');
	});

	it('ElementsPanel, TemplatesPanel, and Timeline act on the swapped editor', async () => {
		const editorA = await createTestEditor(
			makeDoc({ id: 'a', title: 'Doc A', nodeName: 'Alpha Box', x: 10, color: '#ef4444', varName: 'varA', keyframed: true })
		);
		const editorB = await createTestEditor(
			makeDoc({ id: 'b', title: 'Doc B', nodeName: 'Beta Rect', x: 50, color: '#22c55e', varName: 'varB', keyframed: true })
		);

		// ElementsPanel
		const elements = mountSwap('elements', editorA);
		elements.setEditor(editorB);
		flushSync();
		await userEvent.click(page.getByRole('button', { name: 'Insert Rectangle' }));
		expect(editorB.getState().document.scenes[0]?.layers[0]?.children).toHaveLength(2);
		expect(editorA.getState().document.scenes[0]?.layers[0]?.children).toHaveLength(1);
		unmount(component!);
		component = undefined;

		// TemplatesPanel
		const templates = mountSwap('templates', editorA);
		expect(host.querySelector('[data-cf-variable="varA"]')).not.toBeNull();
		templates.setEditor(editorB);
		flushSync();
		expect(host.querySelector('[data-cf-variable="varA"]')).toBeNull();
		expect(host.querySelector('[data-cf-variable="varB"]')).not.toBeNull();
		unmount(component!);
		component = undefined;

		// Timeline
		const timeline = mountSwap('timeline', editorA);
		expect(host.querySelector('[data-cf-timeline-row="a-n1"]')).not.toBeNull();
		timeline.setEditor(editorB);
		flushSync();
		expect(host.querySelector('[data-cf-timeline-row="a-n1"]')).toBeNull();
		expect(host.querySelector('[data-cf-timeline-row="b-n1"]')).not.toBeNull();
	});
});
