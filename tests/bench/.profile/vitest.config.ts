import base from '../vitest.config.js';
import { defineConfig } from 'vitest/config';
const alias = (base as any).resolve.alias;
export default defineConfig({ root: (base as any).root, resolve: { alias }, test: { name: 'profile', root: (base as any).root, include: [process.env.ONLY ?? 'tests/bench/.profile/*.test.ts'], environment: 'node', testTimeout: 30 * 60_000 } });
