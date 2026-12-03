import { CommandError, sceneFieldIssues, type DocumentStore, type StoryboardMeta } from '@canvasforge/core';
import { cutNumberAssignments, storyboardMeta, type RenumberOptions } from './cuts.js';

/** Fields {@link updateStoryboardMeta} can change; a value `undefined` removes an optional field. */
export type StoryboardMetaPatch = { [K in keyof StoryboardMeta]?: StoryboardMeta[K] | undefined };

const REQUIRED: readonly (keyof StoryboardMeta)[] = ['cutNumber', 'action', 'dialogue', 'sound', 'telop'];
const KNOWN: readonly string[] = [...REQUIRED, 'shotSize', 'cameraAngle', 'cameraMove', 'reuse', 'ux'];

function sameValue(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
	}
	const keysA = Object.keys(a as Record<string, unknown>);
	const keysB = Object.keys(b as Record<string, unknown>);
	if (keysA.length !== keysB.length) return false;
	return keysA.every((key) => Object.hasOwn(b, key) && sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * Change storyboard fields of a scene through a core store: one transaction,
 * label `update-storyboard`, target `<sceneId>:<sorted field names>`, so
 * typing in one field coalesces into one undo step while an edit of another
 * field (or another scene) is a step of its own. A scene without storyboard
 * fields gets them (empty texts) first. A key set to `undefined` removes an
 * optional field (`shotSize`, `cameraAngle`, `cameraMove`, `reuse`, `ux`).
 * The result is checked against the document schema (lengths, codes). A patch
 * that changes nothing does nothing (no history entry).
 *
 * @returns Whether the document changed.
 * @throws CommandError `not_found` (no such scene) or `invalid` (removing a
 * required field, unknown key, or a value the schema rejects).
 */
export function updateStoryboardMeta(store: DocumentStore, sceneId: string, patch: StoryboardMetaPatch): boolean {
	const doc = store.get();
	const index = doc.scenes.findIndex((scene) => scene.id === sceneId);
	const scene = doc.scenes[index];
	if (!scene) throw new CommandError('not_found', `scene "${sceneId}" is not in the document`);
	const next: Record<string, unknown> = { ...storyboardMeta(scene) };
	const keys = Object.keys(patch).sort();
	for (const key of keys) {
		if (!KNOWN.includes(key)) throw new CommandError('invalid', `storyboard has no field "${key}"`);
		const value = (patch as Record<string, unknown>)[key];
		if (value === undefined) {
			if ((REQUIRED as readonly string[]).includes(key)) throw new CommandError('invalid', `storyboard.${key} is required`);
			delete next[key];
		} else if (key === 'ux' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
			// Only the three documented UX fields; the scene schema would silently drop others.
			const extra = Object.keys(value).filter((name) => name !== 'stage' && name !== 'emotion' && name !== 'touchpoint');
			if (extra.length > 0) throw new CommandError('invalid', `storyboard.ux has no field "${extra[0]}"`);
			const ux = Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
			next[key] = ux;
		} else next[key] = value;
	}
	const issues = sceneFieldIssues({ ...scene, storyboard: next });
	if (issues.length > 0) throw new CommandError('invalid', `storyboard: ${issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')}`);
	// Compare with the fields as read (empty texts for a bare scene), so an
	// empty patch on a scene without storyboard fields adds no history entry.
	if (sameValue(storyboardMeta(scene), next)) return false;
	store.transact(
		'update-storyboard',
		(draft) => {
			draft.scenes[index]!.storyboard = next as unknown as StoryboardMeta;
		},
		{ target: `${sceneId}:${keys.join(',')}` }
	);
	return true;
}

/**
 * Renumber the cuts through a core store (see `renumberCuts` for the rules):
 * one transaction, label `renumber-cuts`, so one undo step. Scenes without
 * storyboard fields get them. Nothing happens when every number is already
 * right.
 *
 * @returns Whether the document changed.
 */
export function applyCutNumbers(store: DocumentStore, options: RenumberOptions = {}): boolean {
	const doc = store.get();
	const numbers = cutNumberAssignments(doc, options);
	const changes = doc.scenes.flatMap((scene, index) => (scene.storyboard?.cutNumber === numbers[index] ? [] : [index]));
	if (changes.length === 0) return false;
	store.transact('renumber-cuts', (draft) => {
		for (const index of changes) {
			const scene = draft.scenes[index]!;
			if (scene.storyboard) scene.storyboard.cutNumber = numbers[index]!;
			else scene.storyboard = { ...storyboardMeta(doc.scenes[index]!), cutNumber: numbers[index]! };
		}
	});
	return true;
}
