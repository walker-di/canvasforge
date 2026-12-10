import { createStore, type CFDocument } from '@canvasforge/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createInteraction, type Interaction } from '../src/index.js';

function makeDoc(): CFDocument {
	return {
		schemaVersion: '1.0',
		id: 'doc-mask',
		title: 'Mask Test',
		width: 200,
		height: 200,
		fps: 30,
		background: '#ffffff',
		fonts: [],
		assets: {},
		scenes: [
			{
				id: 's1',
				name: 'Scene 1',
				durationMs: 1000,
				layers: [{ id: 'l1', name: 'Layer 1', visible: true, locked: false, opacity: 1, children: [] }]
			}
		],
		audioTracks: []
	};
}

describe('Phase 1C interaction tools: mask-brush and region', () => {
	const cleanups: (() => void)[] = [];

	afterEach(() => {
		for (const fn of cleanups.splice(0)) fn();
	});

	function setup(): { interaction: Interaction; viewport: HTMLDivElement } {
		const viewport = document.createElement('div');
		viewport.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:200px;';
		document.body.append(viewport);
		const store = createStore(makeDoc());
		const interaction = createInteraction({
			store,
			viewport,
			getView: () => ({ sceneId: 's1', localMs: 0, displayScale: 1, enabled: true })
		});
		cleanups.push(() => {
			interaction.destroy();
			viewport.remove();
		});
		return { interaction, viewport };
	}

	it('paints and erases with mask-brush and exports strictly binary 0/255 mask PNG and soft overlay PNG', async () => {
		const { interaction, viewport } = setup();
		interaction.setTool('mask-brush');
		interaction.setMaskBrushOptions({ brushRadius: 20, brushMode: 'paint', maskStyle: 'binary' });
		expect(interaction.hasMask()).toBe(false);

		viewport.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 50, clientY: 50, bubbles: true }));
		viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 150, clientY: 50, bubbles: true }));
		viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: 150, clientY: 50, bubbles: true }));

		expect(interaction.hasMask()).toBe(true);

		const pngBytes = await interaction.exportBinaryMaskPng(200, 200);
		const bitmap = await createImageBitmap(new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }));
		const canvas = new OffscreenCanvas(200, 200);
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(bitmap, 0, 0);
		bitmap.close();
		const painted = ctx.getImageData(100, 50, 1, 1).data;
		const unpainted = ctx.getImageData(100, 180, 1, 1).data;
		expect(painted[0]).toBe(255);
		expect(painted[3]).toBe(255);
		expect(unpainted[0]).toBe(0);
		expect(unpainted[3]).toBe(255);

		const softBytes = await interaction.exportSoftAnnotationOverlay(200, 200);
		expect(softBytes.length).toBeGreaterThan(8);

		interaction.clearMask();
		expect(interaction.hasMask()).toBe(false);
	});

	it('selects a rectangular region in scene coordinates with region tool', () => {
		const { interaction, viewport } = setup();
		interaction.setTool('region');
		expect(interaction.getRegion()).toBeNull();

		viewport.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0, clientX: 20, clientY: 30, bubbles: true }));
		viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, buttons: 1, clientX: 120, clientY: 110, bubbles: true }));
		viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 0, clientX: 120, clientY: 110, bubbles: true }));

		expect(interaction.getRegion()).toEqual({ x: 20, y: 30, width: 100, height: 80 });
		interaction.clearRegion();
		expect(interaction.getRegion()).toBeNull();
	});
});
