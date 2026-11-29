/**
 * Generates docs/schema/canvasforge-document-1.0.json from the zod schema.
 * `--check` fails when the committed file is out of date.
 */
import { documentJsonSchema } from '../packages/core/src/schema.ts';

const target = new URL('../docs/schema/canvasforge-document-1.0.json', import.meta.url);
const schema = documentJsonSchema();
const text = `${JSON.stringify(
	{ $id: 'https://github.com/walker-di/canvasforge/docs/schema/canvasforge-document-1.0.json', title: 'CanvasForge document 1.0', ...schema },
	null,
	'\t'
)}\n`;

if (process.argv.includes('--check')) {
	const current = await Bun.file(target).text().catch(() => '');
	if (current !== text) {
		console.error('docs/schema/canvasforge-document-1.0.json is out of date. Run `bun run schema:gen`.');
		process.exit(1);
	}
	console.log('JSON Schema is up to date.');
} else {
	await Bun.write(target, text);
	console.log(`Wrote ${target.pathname}`);
}
