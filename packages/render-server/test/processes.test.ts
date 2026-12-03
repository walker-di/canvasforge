import { describe, expect, it } from 'vitest';
import { renderLeftovers, type ProcRow } from './processes.js';

const row = (pid: number, ppid: number, comm: string, state = 'S'): ProcRow => ({ pid, ppid, state, comm });

describe('renderLeftovers (what a finished job may leave)', () => {
	const tini = row(1, 0, 'tini');
	const server = row(7, 1, 'node');
	const warm = [row(20, 7, 'chrome-headless'), row(21, 20, 'chrome-headless'), row(22, 21, 'chrome-headless')];

	it('allows the server’s one warm browser tree and nothing else of Chrome', () => {
		expect(renderLeftovers([tini, server, ...warm])).toEqual([]);
		expect(renderLeftovers([tini, server, ...warm], { allowWarmBrowser: false }).map((proc) => proc.pid)).toEqual([20, 21, 22]);
	});

	it('flags a second browser, an orphaned Chrome, FFmpeg and zombies', () => {
		const second = row(30, 7, 'chrome-headless');
		expect(renderLeftovers([tini, server, ...warm, second]).map((proc) => proc.pid).sort()).toEqual([20, 21, 22, 30]);
		const orphan = row(40, 1, 'chrome_crashpad');
		expect(renderLeftovers([tini, server, ...warm, orphan]).map((proc) => proc.pid).sort()).toEqual([20, 21, 22, 40]);
		expect(renderLeftovers([tini, server, row(50, 7, 'ffmpeg'), row(51, 7, 'node', 'Z')]).map((proc) => proc.pid)).toEqual([50, 51]);
	});
});
