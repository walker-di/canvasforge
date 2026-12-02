import { spawn } from 'node:child_process';

/** Result of {@link runProcess}. */
export interface ProcessResult {
	stdout: string;
	/** The last 8 KiB of stderr. */
	stderr: string;
}

/** Why {@link runProcess} rejected. */
export class ProcessError extends Error {
	readonly exitCode: number | null;
	readonly stderr: string;
	/** `true` when the process did not start (missing binary, not executable). */
	readonly notFound: boolean;

	constructor(message: string, details: { exitCode: number | null; stderr: string; notFound?: boolean; cause?: unknown }) {
		super(message, details.cause === undefined ? undefined : { cause: details.cause });
		this.name = 'ProcessError';
		this.exitCode = details.exitCode;
		this.stderr = details.stderr;
		this.notFound = details.notFound ?? false;
	}
}

/** Grace period between SIGTERM and SIGKILL when a child is aborted. */
export const KILL_GRACE_MS = 2000;

const STDERR_TAIL = 8 * 1024;
const STDOUT_MAX = 4 * 1024 * 1024;

/**
 * Run `command` with `args` (no shell) and resolve with its output when it
 * exits with code 0. On `signal` the child gets SIGTERM, then SIGKILL after
 * {@link KILL_GRACE_MS}, and the promise rejects with the signal's reason once
 * the child has exited, so no child outlives the call.
 */
export function runProcess(command: string, args: readonly string[], options: { signal?: AbortSignal; cwd?: string } = {}): Promise<ProcessResult> {
	const { signal } = options;
	return new Promise<ProcessResult>((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		let stdout = '';
		let stderr = '';
		let settled = false;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const child = spawn(command, args, { cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		const onAbort = (): void => {
			if (child.exitCode !== null || child.signalCode !== null) return;
			child.kill('SIGTERM');
			killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
			killTimer.unref?.();
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		const finish = (error: unknown, result?: ProcessResult): void => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener('abort', onAbort);
			if (killTimer !== undefined) clearTimeout(killTimer);
			if (error !== undefined) reject(error);
			else resolve(result!);
		};
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => {
			if (stdout.length < STDOUT_MAX) stdout += chunk;
		});
		child.stderr.on('data', (chunk: string) => {
			stderr = (stderr + chunk).slice(-STDERR_TAIL);
		});
		child.on('error', (error: NodeJS.ErrnoException) => {
			const notFound = error.code === 'ENOENT' || error.code === 'EACCES';
			finish(new ProcessError(`${command} could not start: ${error.message}`, { exitCode: null, stderr, notFound, cause: error }));
		});
		child.on('close', (code, closeSignal) => {
			if (signal?.aborted) finish(signal.reason);
			else if (code === 0) finish(undefined, { stdout, stderr });
			else finish(new ProcessError(`${command} exited with ${code === null ? `signal ${String(closeSignal)}` : `code ${code}`}`, { exitCode: code, stderr }));
		});
	});
}
