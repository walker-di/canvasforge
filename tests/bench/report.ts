/**
 * `bun run bench:report`: merge every bench record (`<bench>.json`) found in the given folders (default
 * `tests/bench/out`, searched recursively, so downloaded CI artefacts work too) into `kpi.json` and
 * `kpi.md` in `--out` (default `tests/bench/out`), and append the Markdown to `GITHUB_STEP_SUMMARY` when
 * that is set. `--expect <bench,…>` (or `--expect all`: every bench of the workflow) names the records
 * that must be there: a bench that crashed before writing its record counts as a failed hard gate rather
 * than vanishing from the summary. Exits 1 when a hard gate failed or an expected record is missing and
 * `--gate` is passed (the bench jobs themselves already fail on their gates; `--gate` lets the report job
 * say so once more).
 */
import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { OUT } from './paths.js';
import { EXPECTED_BENCHES, gateFailures, isBenchRecord, renderMarkdown, type BenchRecord } from './results.js';

async function findRecords(dir: string): Promise<string[]> {
	const found: string[] = [];
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...(await findRecords(path)));
		else if (entry.name.endsWith('.json') && entry.name !== 'kpi.json') found.push(path);
	}
	return found.sort();
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const outDir = resolve(flag('--out') ?? OUT);
const expectFlag = flag('--expect');
const expected = expectFlag === undefined ? [] : expectFlag === 'all' ? [...EXPECTED_BENCHES] : expectFlag.split(',').map((bench) => bench.trim()).filter((bench) => bench !== '');
const inputs = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--out' && args[index - 1] !== '--expect');
const folders = inputs.length > 0 ? inputs.map((input) => resolve(input)) : [OUT];

const records: BenchRecord[] = [];
for (const folder of folders) {
	for (const file of await findRecords(folder)) {
		const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
		if (isBenchRecord(parsed)) records.push(parsed);
	}
}
// One record per bench (a later folder wins), in a stable order.
const byBench = new Map(records.map((record) => [record.bench, record]));
const merged = [...byBench.values()].sort((a, b) => a.bench.localeCompare(b.bench));
const markdown = renderMarkdown(merged, expected);
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'kpi.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), records: merged }, null, '\t')}\n`);
await writeFile(join(outDir, 'kpi.md'), markdown);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
console.log(markdown);
const failed = gateFailures(merged, expected);
if (args.includes('--gate') && failed.length > 0) process.exit(1);
