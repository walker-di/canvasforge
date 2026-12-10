import {
	FPS_VALUES,
	MAX_CANVAS_SIDE,
	MAX_SCENE_DURATION_MS,
	MIN_SCENE_DURATION_MS,
	addScene as coreAddScene,
	findLayer,
	type DocumentFields,
	type Fps,
	type Layer,
	type Scene,
	type Transition
} from '@canvasforge/core';
import { NEW_SCENE_DURATION_MS, type Editor } from '@canvasforge/editor';
import {
	WebMcpInputError,
	asRecord,
	fail,
	ok,
	optBoolean,
	optInt,
	optNullableEnum,
	optNullableInt,
	optNullableString,
	optNumber,
	optString,
	reqInt,
	reqString
} from '../validate.js';
import { defineTool, requireSceneInDoc, resolveTargetSceneId, type BuiltTool } from './shared.js';

const LAYER_ROLES = ['content', 'guide'] as const;

export function createSceneTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('scenes', {
			name: 'update_document',
			title: 'Update Document',
			description: 'Update document-level title, canvas dimensions (width/height), frame rate (fps), or background color.',
			inputSchema: {
				type: 'object',
				properties: {
					title: { type: 'string', maxLength: 200 },
					width: { type: 'integer', minimum: 1, maximum: MAX_CANVAS_SIDE },
					height: { type: 'integer', minimum: 1, maximum: MAX_CANVAS_SIDE },
					fps: { type: 'integer', enum: [...FPS_VALUES] },
					background: { type: 'string', description: 'Hex color (#rrggbb or #rrggbbaa).' }
				},
				additionalProperties: false
			},
			execute(input) {
				const patch: Partial<DocumentFields> = {};
				const title = optString(input, 'title', { minLength: 0, maxLength: 200 });
				const width = optInt(input, 'width', { min: 1 });
				const height = optInt(input, 'height', { min: 1 });
				const fps = optInt(input, 'fps');
				const background = optString(input, 'background');
				if (title !== undefined) patch.title = title;
				if (width !== undefined) patch.width = width;
				if (height !== undefined) patch.height = height;
				if (fps !== undefined) patch.fps = fps as Fps;
				if (background !== undefined) patch.background = background;
				editor.commands.updateDocument(patch);
				const doc = editor.store.get();
				return ok({
					title: doc.title,
					width: doc.width,
					height: doc.height,
					fps: doc.fps,
					background: doc.background
				});
			}
		}),
		defineTool('scenes', {
			name: 'add_scene',
			title: 'Add Scene',
			description: 'Insert a new scene (defaults to after the active scene with default duration) and select it unless select=false.',
			inputSchema: {
				type: 'object',
				properties: {
					name: { type: 'string', maxLength: 200 },
					durationMs: { type: 'integer', minimum: MIN_SCENE_DURATION_MS, maximum: MAX_SCENE_DURATION_MS },
					background: { type: 'string' },
					width: { type: 'integer', minimum: 1, maximum: MAX_CANVAS_SIDE },
					height: { type: 'integer', minimum: 1, maximum: MAX_CANVAS_SIDE },
					index: { type: 'integer', minimum: 0, description: 'Insert position (0..scenes.length).' },
					select: { type: 'boolean', description: 'Select the new scene (default true).' }
				},
				additionalProperties: false
			},
			execute(input) {
				const name = optString(input, 'name', { maxLength: 200 });
				const durationMs = optInt(input, 'durationMs');
				const background = optString(input, 'background');
				const width = optInt(input, 'width', { min: 1 });
				const height = optInt(input, 'height', { min: 1 });
				const index = optInt(input, 'index', { min: 0 });
				const select = optBoolean(input, 'select') ?? true;

				let sceneId: string;
				if (
					name === undefined &&
					durationMs === undefined &&
					background === undefined &&
					width === undefined &&
					height === undefined &&
					index === undefined &&
					select
				) {
					sceneId = editor.commands.addScene();
				} else {
					const latest = editor.store.get();
					const activeIdx = latest.scenes.findIndex((s) => s.id === editor.getState().activeSceneId);
					const insertAt = index ?? (activeIdx < 0 ? latest.scenes.length : activeIdx + 1);
					const partial: Partial<Scene> = {
						durationMs: durationMs ?? NEW_SCENE_DURATION_MS,
						...(name !== undefined ? { name } : {}),
						...(background !== undefined ? { background } : {}),
						...(width !== undefined ? { width } : {}),
						...(height !== undefined ? { height } : {})
					};
					sceneId = coreAddScene(editor.store, partial, insertAt);
					if (select) editor.selectScene(sceneId);
				}
				const { scene, index: finalIndex } = requireSceneInDoc(editor.store.get(), sceneId);
				return ok({ sceneId, index: finalIndex, name: scene.name, durationMs: scene.durationMs });
			}
		}),
		defineTool('scenes', {
			name: 'duplicate_scene',
			title: 'Duplicate Scene',
			description: 'Duplicate a scene (defaults to the active scene), insert the copy after it, and select it.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Scene ID to duplicate (defaults to active scene).' }
				},
				additionalProperties: false
			},
			execute(input) {
				const sceneId = optString(input, 'sceneId');
				const newSceneId = editor.commands.duplicateScene(sceneId);
				const { scene, index } = requireSceneInDoc(editor.store.get(), newSceneId);
				return ok({ sceneId: newSceneId, index, name: scene.name, durationMs: scene.durationMs });
			}
		}),
		defineTool('scenes', {
			name: 'update_scene',
			title: 'Update Scene',
			description: 'Update a scene name, durationMs, background, size override, or transitionIn (pass null to clear optional fields).',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Scene ID (defaults to active scene).' },
					name: { type: 'string', maxLength: 200 },
					durationMs: { type: 'integer', minimum: MIN_SCENE_DURATION_MS, maximum: MAX_SCENE_DURATION_MS },
					background: { type: ['string', 'null'] },
					width: { type: ['integer', 'null'] },
					height: { type: ['integer', 'null'] },
					transitionIn: { type: ['object', 'null'] }
				},
				additionalProperties: false
			},
			execute(input) {
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const patch: Partial<Omit<Scene, 'id' | 'layers'>> = {};
				const name = optString(input, 'name', { minLength: 0, maxLength: 200 });
				const durationMs = optInt(input, 'durationMs');
				const background = optNullableString(input, 'background');
				const width = optNullableInt(input, 'width', { min: 1 });
				const height = optNullableInt(input, 'height', { min: 1 });
				if (name !== undefined) patch.name = name;
				if (durationMs !== undefined) patch.durationMs = durationMs;
				if (background !== undefined) patch.background = background === null ? undefined : background;
				if (width !== undefined) patch.width = width === null ? undefined : width;
				if (height !== undefined) patch.height = height === null ? undefined : height;
				if ('transitionIn' in input && input['transitionIn'] !== undefined) {
					if (input['transitionIn'] === null) {
						patch.transitionIn = undefined;
					} else {
						patch.transitionIn = asRecord(input['transitionIn'], 'transitionIn') as unknown as Transition;
					}
				}
				editor.commands.updateScene(sceneId, patch);
				const { scene } = requireSceneInDoc(editor.store.get(), sceneId);
				return ok({
					sceneId: scene.id,
					name: scene.name,
					durationMs: scene.durationMs,
					...(scene.background !== undefined ? { background: scene.background } : {}),
					...(scene.width !== undefined ? { width: scene.width } : {}),
					...(scene.height !== undefined ? { height: scene.height } : {}),
					...(scene.transitionIn !== undefined ? { transitionIn: scene.transitionIn } : {})
				});
			}
		}),
		defineTool('scenes', {
			name: 'move_scene',
			title: 'Move Scene',
			description: 'Reorder a scene to a target zero-based index in the document.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string' },
					toIndex: { type: 'integer', minimum: 0 }
				},
				required: ['sceneId', 'toIndex'],
				additionalProperties: false
			},
			execute(input) {
				const sceneId = reqString(input, 'sceneId');
				const toIndex = reqInt(input, 'toIndex', { min: 0 });
				editor.commands.moveScene(sceneId, toIndex);
				return ok({ sceneId, index: requireSceneInDoc(editor.store.get(), sceneId).index });
			}
		}),
		defineTool('scenes', {
			name: 'remove_scene',
			title: 'Remove Scene',
			description: 'Delete a scene (defaults to the active scene). Cannot remove the last remaining scene.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Scene ID to remove (defaults to active scene).' }
				},
				additionalProperties: false
			},
			annotations: { destructiveHint: true },
			execute(input) {
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const removed = editor.commands.removeScene(sceneId);
				if (!removed) {
					return fail('last_scene', 'Cannot remove the last remaining scene in the document');
				}
				return ok({
					removed: true,
					sceneId,
					activeSceneId: editor.getState().activeSceneId,
					sceneCount: editor.store.get().scenes.length
				});
			}
		}),
		defineTool('scenes', {
			name: 'add_layer',
			title: 'Add Layer',
			description: 'Add a new empty layer on top of a scene (defaults to the active scene).',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string' },
					name: { type: 'string', maxLength: 200 },
					visible: { type: 'boolean' },
					locked: { type: 'boolean' },
					opacity: { type: 'number', minimum: 0, maximum: 1 },
					parallax: { type: 'number', minimum: 0, maximum: 4 },
					role: { type: 'string', enum: [...LAYER_ROLES] }
				},
				additionalProperties: false
			},
			execute(input) {
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const layerPatch: Partial<Omit<Layer, 'id' | 'children'>> = {};
				const name = optString(input, 'name', { minLength: 0, maxLength: 200 });
				const visible = optBoolean(input, 'visible');
				const locked = optBoolean(input, 'locked');
				const opacity = optNumber(input, 'opacity', { min: 0, max: 1 });
				const parallax = optNumber(input, 'parallax', { min: 0, max: 4 });
				const role = optNullableEnum(input, 'role', LAYER_ROLES);
				if (name !== undefined) layerPatch.name = name;
				if (visible !== undefined) layerPatch.visible = visible;
				if (locked !== undefined) layerPatch.locked = locked;
				if (opacity !== undefined) layerPatch.opacity = opacity;
				if (parallax !== undefined) layerPatch.parallax = parallax;
				if (role !== undefined && role !== null) layerPatch.role = role;
				if (role === null) throw new WebMcpInputError('"role" cannot be null when adding a layer', { field: 'role' });
				const layerId = editor.commands.addLayer(sceneId, layerPatch);
				const found = findLayer(editor.store.get(), layerId)!;
				return ok({
					sceneId,
					layerId,
					index: found.index,
					name: found.layer.name,
					visible: found.layer.visible,
					locked: found.layer.locked,
					opacity: found.layer.opacity,
					...(found.layer.parallax !== undefined ? { parallax: found.layer.parallax } : {})
				});
			}
		}),
		defineTool('scenes', {
			name: 'update_layer',
			title: 'Update Layer',
			description: 'Update layer name, visibility, lock state, opacity, or role (pass null to clear role).',
			inputSchema: {
				type: 'object',
				properties: {
					layerId: { type: 'string' },
					name: { type: 'string', maxLength: 200 },
					visible: { type: 'boolean' },
					locked: { type: 'boolean' },
					opacity: { type: 'number', minimum: 0, maximum: 1 },
					parallax: { type: 'number', minimum: 0, maximum: 4 },
					role: { type: ['string', 'null'], enum: [...LAYER_ROLES, null] }
				},
				required: ['layerId'],
				additionalProperties: false
			},
			execute(input) {
				const layerId = reqString(input, 'layerId');
				const patch: Partial<Omit<Layer, 'id' | 'children'>> = {};
				const name = optString(input, 'name', { minLength: 0, maxLength: 200 });
				const visible = optBoolean(input, 'visible');
				const locked = optBoolean(input, 'locked');
				const opacity = optNumber(input, 'opacity', { min: 0, max: 1 });
				const parallax = optNumber(input, 'parallax', { min: 0, max: 4 });
				const role = optNullableEnum(input, 'role', LAYER_ROLES);
				if (name !== undefined) patch.name = name;
				if (visible !== undefined) patch.visible = visible;
				if (locked !== undefined) patch.locked = locked;
				if (opacity !== undefined) patch.opacity = opacity;
				if (parallax !== undefined) patch.parallax = parallax;
				if (role !== undefined) patch.role = role === null ? undefined : role;
				editor.commands.updateLayer(layerId, patch);
				const found = findLayer(editor.store.get(), layerId)!;
				return ok({
					layerId: found.layer.id,
					name: found.layer.name,
					visible: found.layer.visible,
					locked: found.layer.locked,
					opacity: found.layer.opacity,
					...(found.layer.parallax !== undefined ? { parallax: found.layer.parallax } : {}),
					...(found.layer.role !== undefined ? { role: found.layer.role } : {})
				});
			}
		}),
		defineTool('scenes', {
			name: 'remove_layer',
			title: 'Remove Layer',
			description: 'Remove a layer and its nodes from a scene (refused if the layer or any node inside it is locked).',
			inputSchema: {
				type: 'object',
				properties: {
					layerId: { type: 'string' }
				},
				required: ['layerId'],
				additionalProperties: false
			},
			annotations: { destructiveHint: true },
			execute(input) {
				const layerId = reqString(input, 'layerId');
				editor.commands.removeLayer(layerId);
				return ok({ removed: true, layerId });
			}
		})
	];
}
