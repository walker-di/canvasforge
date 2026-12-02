/**
 * The Worker refuses at `POST /jobs` exactly what the render-server would refuse later
 * (`checkOutput` / `checkVariables` in packages/render-server/src/render.ts), with the same messages.
 * Runs in Node (render-server project): the render-server cannot load in the Workers runtime.
 */
import { describe, expect, test } from 'vitest';
import { RenderError } from '../../../../packages/render-server/src/errors.js';
import { checkOutput as serverCheckOutput, checkVariables as serverCheckVariables } from '../../../../packages/render-server/src/render.js';
import { ApiError } from '../../src/errors.js';
import { checkOutput, checkVariables } from '../../src/options.js';

const outputs: unknown[] = [
	null,
	'video',
	{},
	{ kind: 'video', format: 'mp4' },
	{ kind: 'video', format: 'webm', fps: 60, quality: 'high' },
	{ kind: 'video', format: 'mov' },
	{ kind: 'video', format: 'mp4', fps: 29.97 },
	{ kind: 'video', format: 'mp4', fps: '30' },
	{ kind: 'video', format: 'mp4', quality: 'ultra' },
	{ kind: 'image', format: 'png' },
	{ kind: 'image', format: 'jpeg', sceneId: 's1', atMs: 0, scale: 8 },
	{ kind: 'image', format: 'gif' },
	{ kind: 'image', format: 'png', sceneId: '' },
	{ kind: 'image', format: 'png', atMs: -1 },
	{ kind: 'image', format: 'png', atMs: Number.POSITIVE_INFINITY },
	{ kind: 'image', format: 'png', scale: 0 },
	{ kind: 'image', format: 'png', scale: 8.01 },
	{ kind: 'svg' },
	{ kind: 'svg', sceneId: 7 },
	{ kind: 'svg', atMs: 'x' },
	{ kind: 'pdf' },
	{ kind: 'pdf', sceneIds: ['a', 'b'] },
	{ kind: 'pdf', sceneIds: [] },
	{ kind: 'pdf', sceneIds: ['a', ''] },
	{ kind: 'pdf', sceneIds: 'a' },
	{ kind: 'gif' }
];

const variables: unknown[] = [undefined, {}, { a: 'b' }, null, [], { a: 1 }, 'x', { a: 'b', c: null }];

function outcome(run: () => unknown): string {
	try {
		run();
		return 'ok';
	} catch (error) {
		if (error instanceof RenderError) return `${error.code}: ${error.message}`;
		if (error instanceof ApiError) return `${error.code}: ${error.message}`;
		throw error;
	}
}

describe('render-worker options match render-server (CF-406)', () => {
	test.each(outputs.map((o) => [JSON.stringify(o) ?? String(o), o]))('output %s', (_name, output) => {
		expect(outcome(() => checkOutput(output))).toBe(outcome(() => serverCheckOutput(output)));
	});

	test.each(variables.map((v) => [JSON.stringify(v) ?? String(v), v]))('variables %s', (_name, value) => {
		expect(outcome(() => checkVariables(value))).toBe(outcome(() => serverCheckVariables(value)));
	});

	test('the Worker reports them as 400 invalid_options', () => {
		expect(() => checkOutput({ kind: 'gif' })).toThrow(expect.objectContaining({ status: 400, code: 'invalid_options' }));
	});
});
