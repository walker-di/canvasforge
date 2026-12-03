import {
	CAMERA_PRESETS,
	EASING_PRESETS,
	findNode,
	setKeyframe,
	type AnimatableProperty,
	type CameraPreset,
	type Easing,
	type NormRect
} from '@canvasforge/core';
import {
	KEYFRAME_PROPERTIES,
	isKeyframeProperty,
	type ClipWindow,
	type Editor,
	type KeyframeRef
} from '@canvasforge/editor';
import {
	WebMcpInputError,
	asRecord,
	ok,
	optBoolean,
	optString,
	reqEnum,
	reqInt,
	reqNumber,
	reqString
} from '../validate.js';
import { defineTool, ensureActiveScene, type BuiltTool } from './shared.js';

const CAMERA_ACTIONS = ['enable', 'disable', 'reset', 'setRect', 'applyPreset', 'applyStoryboardMove'] as const;

function parseEasing(raw: unknown): Easing | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === 'string') {
		if ((EASING_PRESETS as readonly string[]).includes(raw)) return raw as Easing;
		throw new WebMcpInputError(`"easing" must be one of: ${EASING_PRESETS.join(', ')} or { cubicBezier: [x1,y1,x2,y2] }`, {
			field: 'easing'
		});
	}
	const obj = asRecord(raw, 'easing');
	const cb = obj['cubicBezier'];
	if (!Array.isArray(cb) || cb.length !== 4 || !cb.every((v) => typeof v === 'number' && Number.isFinite(v))) {
		throw new WebMcpInputError('"easing.cubicBezier" must be an array of 4 finite numbers', { field: 'easing.cubicBezier' });
	}
	return { cubicBezier: [cb[0]!, cb[1]!, cb[2]!, cb[3]!] };
}

function parseNormRect(raw: unknown): NormRect {
	const obj = asRecord(raw, 'rect');
	return {
		x: reqNumber(obj, 'x'),
		y: reqNumber(obj, 'y'),
		w: reqNumber(obj, 'w', { min: 0.0001 }),
		h: reqNumber(obj, 'h', { min: 0.0001 })
	};
}

export function createTimelineTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('timeline', {
			name: 'set_clip_window',
			title: 'Set Clip Window',
			description: 'Set or clear (clip: null) a node visibility window (startMs, durationMs) inside its scene.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					clip: {
						type: ['object', 'null'],
						properties: {
							startMs: { type: 'number', minimum: 0 },
							durationMs: { type: 'number', minimum: 1 }
						},
						required: ['startMs', 'durationMs'],
						additionalProperties: false
					},
					sceneId: { type: 'string', description: 'Optional scene ID containing the node.' }
				},
				required: ['nodeId', 'clip'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const sceneId = optString(input, 'sceneId');
				if (!('clip' in input)) {
					throw new WebMcpInputError('"clip" is required (object or null)', { field: 'clip' });
				}
				let clip: ClipWindow | null;
				if (input['clip'] === null) {
					clip = null;
				} else {
					const rec = asRecord(input['clip'], 'clip');
					clip = {
						startMs: reqNumber(rec, 'startMs', { min: 0 }),
						durationMs: reqNumber(rec, 'durationMs', { min: 1 })
					};
				}
				ensureActiveScene(editor, sceneId);
				editor.timeline.setClipWindow(nodeId, clip);
				const updated = findNode(editor.store.get(), nodeId)?.node.clip ?? null;
				return ok({ nodeId, clip: updated });
			}
		}),
		defineTool('timeline', {
			name: 'set_keyframe',
			title: 'Set Keyframe',
			description: 'Add or update a numeric property keyframe at a scene-local time (`atMs`) via the document store.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					property: { type: 'string', enum: [...KEYFRAME_PROPERTIES] },
					atMs: { type: 'integer', minimum: 0 },
					value: { type: 'number' },
					easing: {
						oneOf: [
							{ type: 'string', enum: [...EASING_PRESETS] },
							{
								type: 'object',
								properties: { cubicBezier: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 } },
								required: ['cubicBezier'],
								additionalProperties: false
							}
						]
					}
				},
				required: ['nodeId', 'property', 'atMs', 'value'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const property = reqEnum(input, 'property', KEYFRAME_PROPERTIES) as AnimatableProperty;
				const atMs = reqInt(input, 'atMs', { min: 0 });
				const value = reqNumber(input, 'value');
				const easing = parseEasing(input['easing']);
				setKeyframe(editor.store, nodeId, property, atMs, value, easing);
				return ok({
					nodeId,
					property,
					atMs,
					value,
					easing: easing ?? 'linear'
				});
			}
		}),
		defineTool('timeline', {
			name: 'delete_keyframes',
			title: 'Delete Keyframes',
			description: 'Delete one or more keyframes identified by `{ nodeId, property, atMs }` in the active (or specified) scene.',
			inputSchema: {
				type: 'object',
				properties: {
					refs: {
						type: 'array',
						minItems: 1,
						items: {
							type: 'object',
							properties: {
								nodeId: { type: 'string' },
								property: { type: 'string' },
								atMs: { type: 'integer', minimum: 0 }
							},
							required: ['nodeId', 'property', 'atMs'],
							additionalProperties: false
						}
					},
					sceneId: { type: 'string' }
				},
				required: ['refs'],
				additionalProperties: false
			},
			execute(input) {
				const rawRefs = input['refs'];
				if (!Array.isArray(rawRefs) || rawRefs.length === 0) {
					throw new WebMcpInputError('"refs" must be a non-empty array', { field: 'refs' });
				}
				const refs: KeyframeRef[] = rawRefs.map((raw, idx) => {
					const rec = asRecord(raw, `refs[${idx}]`);
					const nodeId = reqString(rec, 'nodeId');
					const prop = reqString(rec, 'property');
					if (!isKeyframeProperty(prop)) {
						throw new WebMcpInputError(`"refs[${idx}].property" is not a valid keyframe property`, {
							field: `refs[${idx}].property`
						});
					}
					const atMs = reqInt(rec, 'atMs', { min: 0 });
					return { nodeId, property: prop, atMs };
				});
				const sceneId = optString(input, 'sceneId');
				ensureActiveScene(editor, sceneId);
				const changedProperties = editor.timeline.deleteKeyframes(refs);
				return ok({ changedProperties, requested: refs.length });
			}
		}),
		defineTool('timeline', {
			name: 'set_camera',
			title: 'Set Scene Camera',
			description:
				'Control the virtual camera on the active (or specified) scene: enable, disable, reset, setRect, applyPreset, or applyStoryboardMove.',
			inputSchema: {
				type: 'object',
				properties: {
					action: { type: 'string', enum: [...CAMERA_ACTIONS] },
					sceneId: { type: 'string' },
					rect: {
						type: 'object',
						properties: {
							x: { type: 'number' },
							y: { type: 'number' },
							w: { type: 'number' },
							h: { type: 'number' }
						},
						required: ['x', 'y', 'w', 'h'],
						additionalProperties: false
					},
					keepAspect: { type: 'boolean' },
					preset: { type: 'string', enum: [...CAMERA_PRESETS] },
					easing: {
						oneOf: [
							{ type: 'string', enum: [...EASING_PRESETS] },
							{
								type: 'object',
								properties: { cubicBezier: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 } },
								required: ['cubicBezier'],
								additionalProperties: false
							}
						]
					}
				},
				required: ['action'],
				additionalProperties: false
			},
			execute(input) {
				const action = reqEnum(input, 'action', CAMERA_ACTIONS);
				const sceneId = optString(input, 'sceneId');
				const keepAspect = optBoolean(input, 'keepAspect');
				const easing = parseEasing(input['easing']);
				ensureActiveScene(editor, sceneId);

				let appliedPreset: CameraPreset | null | undefined;
				switch (action) {
					case 'enable': {
						const rect = input['rect'] !== undefined ? parseNormRect(input['rect']) : undefined;
						editor.camera.enable(rect);
						break;
					}
					case 'disable':
						editor.camera.disable();
						break;
					case 'reset':
						editor.camera.reset();
						break;
					case 'setRect': {
						if (input['rect'] === undefined) {
							throw new WebMcpInputError('"rect" is required for action "setRect"', { field: 'rect' });
						}
						const rect = parseNormRect(input['rect']);
						editor.camera.setRect(rect, keepAspect !== undefined ? { keepAspect } : undefined);
						break;
					}
					case 'applyPreset': {
						const preset = reqEnum(input, 'preset', CAMERA_PRESETS);
						editor.camera.applyPreset(preset, easing !== undefined ? { easing } : undefined);
						appliedPreset = preset;
						break;
					}
					case 'applyStoryboardMove': {
						appliedPreset = editor.camera.applyStoryboardMove();
						break;
					}
				}
				return ok({
					action,
					sceneId: editor.getState().activeSceneId,
					enabled: editor.camera.enabled,
					animated: editor.camera.animated,
					rect: editor.camera.rect(),
					keyframes: editor.camera.keyframes(),
					...(appliedPreset !== undefined ? { appliedPreset } : {})
				});
			}
		})
	];
}
