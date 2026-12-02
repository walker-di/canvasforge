/**
 * Writes the Studio demo 3D model `apps/studio/src/lib/demo-model.glb` (CF-308): the synthetic
 * animated glTF of `scripts/synthetic-gltf.ts` (a gem with an orbiting cube, clips "Orbit" and
 * "Pulse"). Built from code only, so the file is free to redistribute.
 *
 * Usage: `bun scripts/gen-demo-model.ts [output.glb]`. The committed file was made with it, and
 * `scripts/test/synthetic-gltf.test.ts` checks it is still byte-identical.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSyntheticGlb } from './synthetic-gltf.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = resolve(process.argv[2] ?? join(ROOT, 'apps/studio/src/lib/demo-model.glb'));
const bytes = buildSyntheticGlb();
writeFileSync(OUTPUT, bytes);
console.log(`wrote ${OUTPUT} (${bytes.length} bytes)`);
