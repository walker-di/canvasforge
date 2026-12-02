// opentype.js 1.3 is imported from its ES build (dist/opentype.mjs): its `main` is a UMD bundle, and
// Node's ESM loader finds no named exports in it. The package's types declare the bare specifier only,
// so the subpath is declared here (not emitted; no public type mentions it).
declare module 'opentype.js/dist/opentype.mjs' {
	export { parse } from 'opentype.js';
}
