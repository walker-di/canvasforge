/**
 * `bun run test:parity`: the parity suite's three steps in order (client renders, server renders,
 * compare), each a vitest project of tests/parity/vitest.config.ts. `--only client|server|compare`
 * runs one step. The exit code is the first failing step's (the compare step still runs after a
 * failed render step, so the report shows what was drawn).
 *
 * Environment (see tests/parity/README.md): CF_PARITY_OUT, CF_PARITY_SERVER_URL, CF_PARITY_SERVER_TOKEN,
 * CF_PARITY_CONTAINER, CF_PARITY_DOCKER, CF_PARITY_FFMPEG.
 */
import { fileURLToPath } from 'node:url';

const steps = ['client', 'server', 'compare'] as const;
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
if (only !== undefined && !(steps as readonly string[]).includes(only)) {
	console.error(`--only must be one of ${steps.join(', ')}`);
	process.exit(2);
}
let exitCode = 0;
for (const step of steps) {
	if (only && step !== only) continue;
	const proc = Bun.spawn(['bunx', 'vitest', 'run', '--config', 'tests/parity/vitest.config.ts', '--project', `parity-${step}`, '--no-file-parallelism'], {
		cwd: fileURLToPath(new URL('../..', import.meta.url)),
		stdout: 'inherit',
		stderr: 'inherit',
		env: process.env
	});
	const code = await proc.exited;
	if (code !== 0 && exitCode === 0) exitCode = code;
}
process.exit(exitCode);
