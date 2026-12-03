import type { Node } from '../types.js';

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const ID_LENGTH = 12;
/** Largest multiple of 36 that fits in a byte; bytes at or above it are rejected to avoid modulo bias. */
const UNBIASED_LIMIT = 252;

interface RandomSource {
	getRandomValues(array: Uint8Array): Uint8Array;
}

function randomSource(): RandomSource {
	const source = (globalThis as { crypto?: RandomSource }).crypto;
	if (source === undefined || typeof source.getRandomValues !== 'function') {
		throw new Error('createId needs globalThis.crypto.getRandomValues (Web Crypto)');
	}
	return source;
}

/**
 * Create a new random id: `prefix + "_" + 12 base36 chars` (`[0-9a-z]`),
 * e.g. `n_k3v9x0q2m7ab`. About 62 bits of entropy from
 * `crypto.getRandomValues`, sampled without modulo bias.
 *
 * Editor-only: ids are generated when a command runs, never while rendering,
 * so the randomness does not affect render determinism (RNF-03). An empty
 * prefix gives `"_" + 12 chars`.
 *
 * @param prefix Leading tag, by convention `s` scene, `l` layer, `g` group, `n` node. Default `"n"`.
 * @throws Error when Web Crypto is unavailable.
 */
export function createId(prefix: string = 'n'): string {
	const source = randomSource();
	let out = '';
	const bytes = new Uint8Array(ID_LENGTH * 2);
	while (out.length < ID_LENGTH) {
		source.getRandomValues(bytes);
		for (let i = 0; i < bytes.length && out.length < ID_LENGTH; i++) {
			const byte = bytes[i]!;
			if (byte < UNBIASED_LIMIT) out += ID_ALPHABET[byte % 36];
		}
	}
	return `${prefix}_${out}`;
}

/**
 * Deep copy of a JSON-like value (plain objects, arrays, primitives). The copy
 * is never frozen even when the source is, so it can be handed to immer
 * without freezing the caller's object. Internal helper, not part of the barrel.
 */
export function cloneJson<T>(value: T): T {
	if (Array.isArray(value)) return value.map((item: unknown) => cloneJson(item)) as T;
	if (value !== null && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
			Object.defineProperty(out, key, { value: cloneJson(item), enumerable: true, writable: true, configurable: true });
		}
		return out as T;
	}
	return value;
}

/**
 * Give every node in `nodes` (recursively) a new id from `makeId`, recording
 * `old -> new` in `idMap`, then rewrite every `mask.nodeId` that points at a
 * remapped node. Mask references to nodes outside the given trees are kept.
 * Mutates the nodes in place, so pass unfrozen copies. Internal helper.
 */
export function remapNodeIds(nodes: Node[], idMap: Map<string, string>, makeId: (node: Node) => string): void {
	const all: Node[] = [];
	const assign = (list: Node[]): void => {
		for (const node of list) {
			const next = makeId(node);
			idMap.set(node.id, next);
			node.id = next;
			all.push(node);
			if (node.type === 'group') assign(node.children);
		}
	};
	assign(nodes);
	for (const node of all) {
		if (node.mask !== undefined) {
			const target = idMap.get(node.mask.nodeId);
			if (target !== undefined) node.mask.nodeId = target;
		}
	}
}

/**
 * Deep copy of `node` where the node and every nested child get a fresh id
 * ({@link createId} with prefix `g` for groups, `n` otherwise). Any
 * `mask.nodeId` inside the copied subtree that pointed at a node of the same
 * subtree is remapped to that node's new id; references to nodes outside the
 * subtree are kept as they are. The input is not modified (it may be frozen).
 */
export function cloneNodeWithNewIds(node: Node): Node {
	const copy = cloneJson(node);
	remapNodeIds([copy], new Map(), (item) => createId(item.type === 'group' ? 'g' : 'n'));
	return copy;
}
