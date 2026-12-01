import { importSvg, sanitizeSvg } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { importSVG, sanitizeSvg as reexportedSanitize } from '../src/index.js';

describe('importSVG (plan §2.7 name)', () => {
	it('is core importSvg, re-exported with the sanitiser', async () => {
		expect(importSVG).toBe(importSvg);
		expect(reexportedSanitize).toBe(sanitizeSvg);
		const result = await importSVG('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><script>x</script></svg>', { nodeId: 'n' });
		expect(result.xml).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4" viewBox="0 0 8 4"/>');
		expect(result.node).toMatchObject({ width: 8, height: 4, mode: 'vector' });
		expect(result.warnings.map((warning) => warning.code)).toEqual(['sanitized']);
	});
});
