/**
 * The Studio demo shows its transitions clearly (CF-301, CF-302): a transition
 * whose look is an edge moving across the frame (slide, wipe, iris) joins two
 * scenes whose backgrounds differ visibly, so the edge is seen even where no
 * content crosses it.
 */
import { describe, expect, it } from 'vitest';
import { demoDocument } from './demo.js';

/** WCAG relative luminance of `#rrggbb`. */
function luminance(color: string): number {
	const channel = (offset: number): number => {
		const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}

describe('Studio demo transitions', () => {
	const document = demoDocument({ regular: 'inter-400.woff2', bold: 'inter-700.woff2' });

	it('shows several 2D kinds and every 3D kind', () => {
		const kinds = document.scenes.map((scene) => scene.transitionIn?.kind).filter((kind) => kind !== undefined);
		expect(new Set(kinds)).toEqual(new Set(['slide', 'iris', 'wipe', 'glitch', 'cube3d', 'flip3d', 'door3d']));
		expect(document.scenes.reduce((total, scene) => total + scene.durationMs, 0)).toBeLessThanOrEqual(24000);
	});

	it('moves every edge between backgrounds that clearly differ', () => {
		for (const [index, scene] of document.scenes.entries()) {
			const kind = scene.transitionIn?.kind;
			if (kind !== 'slide' && kind !== 'wipe' && kind !== 'iris') continue;
			const previous = document.scenes[index - 1]!;
			const ratio = contrast(previous.background ?? document.background, scene.background ?? document.background);
			expect(ratio, `${previous.name} -> ${scene.name} (${kind})`).toBeGreaterThanOrEqual(2);
		}
	});
});
