import { CAMERA_ANGLES, CAMERA_MOVE_TYPES, SHOT_SIZES } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import {
	TIMING_MODES,
	applyCutNumbers,
	listCuts,
	toBeatSheet,
	toShotListMarkdown,
	updateStoryboardMeta,
	type StoryboardMetaPatch
} from '@canvasforge/storyboard';
import {
	WebMcpInputError,
	asRecord,
	ok,
	optBoolean,
	optEnum,
	optNullableBoolean,
	optNullableEnum,
	optNullableString,
	optString
} from '../validate.js';
import { defineTool, requireSceneInDoc, resolveTargetSceneId, type BuiltTool } from './shared.js';

const STORYBOARD_EXPORT_FORMATS = ['markdown', 'beat-sheet'] as const;

export function createStoryboardTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('storyboard', {
			name: 'list_cuts',
			title: 'List Storyboard Cuts',
			description: 'List every scene as a storyboard cut with timing, incoming transition, cut label, and notes.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute() {
				const cuts = listCuts(editor.store.get());
				return ok({ count: cuts.length, cuts });
			}
		}),
		defineTool('storyboard', {
			name: 'update_storyboard_meta',
			title: 'Update Storyboard Metadata',
			description:
				'Update storyboard notes (cutNumber, shotSize, cameraAngle, cameraMove, action, dialogue, sound, telop, reuse, ux) on a scene (defaults to active scene).',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string' },
					cutNumber: { type: 'string', maxLength: 32 },
					shotSize: { type: ['string', 'null'], enum: [...SHOT_SIZES, null] },
					cameraAngle: { type: ['string', 'null'], enum: [...CAMERA_ANGLES, null] },
					cameraMove: { type: ['string', 'null'], enum: [...CAMERA_MOVE_TYPES, null] },
					action: { type: 'string', maxLength: 4000 },
					dialogue: { type: 'string', maxLength: 4000 },
					sound: { type: 'string', maxLength: 2000 },
					telop: { type: 'string', maxLength: 1000 },
					reuse: { type: ['boolean', 'null'] },
					ux: {
						type: ['object', 'null'],
						properties: {
							stage: { type: ['string', 'null'] },
							emotion: { type: ['string', 'null'] },
							touchpoint: { type: ['string', 'null'] }
						},
						additionalProperties: false
					}
				},
				additionalProperties: false
			},
			execute(input) {
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const patch: StoryboardMetaPatch = {};
				const cutNumber = optString(input, 'cutNumber', { minLength: 0 });
				const shotSize = optNullableEnum(input, 'shotSize', SHOT_SIZES);
				const cameraAngle = optNullableEnum(input, 'cameraAngle', CAMERA_ANGLES);
				const cameraMove = optNullableEnum(input, 'cameraMove', CAMERA_MOVE_TYPES);
				const action = optString(input, 'action', { minLength: 0 });
				const dialogue = optString(input, 'dialogue', { minLength: 0 });
				const sound = optString(input, 'sound', { minLength: 0 });
				const telop = optString(input, 'telop', { minLength: 0 });
				const reuse = optNullableBoolean(input, 'reuse');

				if (cutNumber !== undefined) patch.cutNumber = cutNumber;
				if (shotSize !== undefined) patch.shotSize = shotSize === null ? undefined : shotSize;
				if (cameraAngle !== undefined) patch.cameraAngle = cameraAngle === null ? undefined : cameraAngle;
				if (cameraMove !== undefined) patch.cameraMove = cameraMove === null ? undefined : cameraMove;
				if (action !== undefined) patch.action = action;
				if (dialogue !== undefined) patch.dialogue = dialogue;
				if (sound !== undefined) patch.sound = sound;
				if (telop !== undefined) patch.telop = telop;
				if (reuse !== undefined) patch.reuse = reuse === null ? undefined : reuse;

				if ('ux' in input && input['ux'] !== undefined) {
					if (input['ux'] === null) {
						patch.ux = undefined;
					} else {
						const uxObj = asRecord(input['ux'], 'ux');
						const knownUx = new Set(['stage', 'emotion', 'touchpoint']);
						for (const key of Object.keys(uxObj)) {
							if (!knownUx.has(key)) {
								throw new WebMcpInputError(`"ux.${key}" is not a known UX field`, { field: `ux.${key}` });
							}
						}
						const stage = optNullableString(uxObj, 'stage', { minLength: 0 });
						const emotion = optNullableString(uxObj, 'emotion', { minLength: 0 });
						const touchpoint = optNullableString(uxObj, 'touchpoint', { minLength: 0 });
						patch.ux = {
							...(stage !== undefined ? { stage: stage === null ? undefined : stage } : {}),
							...(emotion !== undefined ? { emotion: emotion === null ? undefined : emotion } : {}),
							...(touchpoint !== undefined ? { touchpoint: touchpoint === null ? undefined : touchpoint } : {})
						};
					}
				}
				const changed = updateStoryboardMeta(editor.store, sceneId, patch);
				const { scene } = requireSceneInDoc(editor.store.get(), sceneId);
				return ok({
					sceneId,
					changed,
					storyboard: scene.storyboard ?? null
				});
			}
		}),
		defineTool('storyboard', {
			name: 'renumber_cuts',
			title: 'Renumber Storyboard Cuts',
			description: 'Assign cut numbers sequentially (`locked: false`) or fill blanks with letter suffixes while preserving existing numbers (`locked: true`).',
			inputSchema: {
				type: 'object',
				properties: {
					locked: { type: 'boolean', description: 'Preserve existing cut numbers and fill blanks with letter suffixes (default false).' }
				},
				additionalProperties: false
			},
			execute(input) {
				const locked = optBoolean(input, 'locked') ?? false;
				const changed = applyCutNumbers(editor.store, { locked });
				const cuts = listCuts(editor.store.get()).map((cut) => ({
					sceneId: cut.sceneId,
					index: cut.index,
					cutNumber: cut.cutNumber,
					label: cut.label
				}));
				return ok({ changed, locked, cuts });
			}
		}),
		defineTool('storyboard', {
			name: 'export_storyboard',
			title: 'Export Storyboard',
			description: 'Export the document storyboard as a Markdown shot list (`markdown`) or JSON beat sheet (`beat-sheet`).',
			inputSchema: {
				type: 'object',
				properties: {
					format: { type: 'string', enum: [...STORYBOARD_EXPORT_FORMATS], description: 'Output format (default "markdown").' },
					timing: { type: 'string', enum: [...TIMING_MODES], description: 'Timing display mode for Markdown export.' }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute(input) {
				const format = optEnum(input, 'format', STORYBOARD_EXPORT_FORMATS) ?? 'markdown';
				const timing = optEnum(input, 'timing', TIMING_MODES);
				const doc = editor.store.get();
				if (format === 'beat-sheet') {
					return ok({ format, beatSheet: toBeatSheet(doc) });
				}
				return ok({
					format,
					markdown: toShotListMarkdown(doc, timing !== undefined ? { timing } : undefined)
				});
			}
		})
	];
}
