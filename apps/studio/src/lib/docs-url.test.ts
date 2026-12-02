import { describe, expect, test } from 'vitest';
import { docsUrl, HOSTED_DOCS_URL } from './docs-url.js';

describe('docsUrl (CF-504)', () => {
	test('opens the hosted docs where the build put no docs next to the Studio', () => {
		expect(docsUrl(undefined)).toBe(HOSTED_DOCS_URL);
		expect(docsUrl('')).toBe(HOSTED_DOCS_URL);
		expect(docsUrl('  ')).toBe(HOSTED_DOCS_URL);
		expect(HOSTED_DOCS_URL).toBe('https://walker-di.github.io/canvasforge/docs/');
	});

	test('uses the docs next to the Studio when the Pages build says so', () => {
		expect(docsUrl('docs/')).toBe('docs/');
	});
});
