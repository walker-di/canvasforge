/**
 * Which render processes a finished job may leave (used by the Docker integration tests and the CF-505 stress
 * bench). A job must leave no FFmpeg / FFprobe process and no zombie. Chrome is allowed only as the server's
 * warm browser (`WARM_BROWSER_MS`): at most one Chrome tree whose root is a child of the Node server. Any other
 * Chrome process (a second browser, or one reparented to PID 1 because its owner exited) is a leftover.
 */

/** One row of a process table. */
export interface ProcRow {
	pid: number;
	ppid: number;
	/** `/proc` / `ps` state letter (`Z` = zombie). */
	state: string;
	comm: string;
}

const CHROME = /chrome|headless/iu;
const FFMPEG = /ffmpeg|ffprobe/iu;

/** The processes in `procs` that a finished job must not leave; with `allowWarmBrowser` false, every Chrome process counts. */
export function renderLeftovers<T extends ProcRow>(procs: readonly T[], { allowWarmBrowser = true }: { allowWarmBrowser?: boolean } = {}): T[] {
	const left = procs.filter((proc) => proc.state.startsWith('Z') || FFMPEG.test(proc.comm));
	const chrome = procs.filter((proc) => CHROME.test(proc.comm) && !left.includes(proc));
	if (!allowWarmBrowser) return [...left, ...chrome];
	const chromePids = new Set(chrome.map((proc) => proc.pid));
	const byPid = new Map(procs.map((proc) => [proc.pid, proc]));
	const roots = chrome.filter((proc) => !chromePids.has(proc.ppid));
	const warm = roots.length === 1 && byPid.get(roots[0]!.ppid)?.comm === 'node' ? roots[0] : undefined;
	const tree = new Set<number>();
	if (warm) {
		const queue = [warm.pid];
		while (queue.length > 0) {
			const pid = queue.shift()!;
			tree.add(pid);
			for (const proc of chrome) if (proc.ppid === pid && !tree.has(proc.pid)) queue.push(proc.pid);
		}
	}
	return [...left, ...chrome.filter((proc) => !tree.has(proc.pid))];
}
