import { CommandError, findNode } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import { WebMcpInputError, ok, optNumber, optString, optStringArray, reqEnum, reqString } from '../validate.js';
import { defineTool, ensureActiveScene, type BuiltTool } from './shared.js';

const PLAYBACK_ACTIONS = ['play', 'pause', 'toggle'] as const;

export function createNavigateTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('navigate', {
			name: 'select_nodes',
			title: 'Select Nodes',
			description: 'Set the stage node selection by ID (pass an empty array to clear selection).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeIds: {
						type: 'array',
						items: { type: 'string' },
						description: 'Node IDs to select.'
					}
				},
				required: ['nodeIds'],
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				const nodeIds = optStringArray(input, 'nodeIds');
				if (nodeIds === undefined) {
					throw new WebMcpInputError('"nodeIds" is required', { field: 'nodeIds' });
				}
				const doc = editor.store.get();
				for (const id of nodeIds) {
					if (!findNode(doc, id)) {
						throw new CommandError('not_found', `node "${id}" not found`);
					}
				}
				const applied = editor.select(nodeIds);
				return ok({
					applied,
					interactive: editor.interaction !== null,
					selection: editor.getState().selection
				});
			}
		}),
		defineTool('navigate', {
			name: 'select_scene',
			title: 'Select Scene',
			description: 'Switch the active scene and move the playhead to its start.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Scene ID to activate.' }
				},
				required: ['sceneId'],
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				const sceneId = reqString(input, 'sceneId');
				editor.selectScene(sceneId);
				const state = editor.getState();
				return ok({
					activeSceneId: state.activeSceneId,
					activeSceneIndex: state.activeSceneIndex,
					timeMs: state.timeMs,
					sceneLocalMs: state.sceneLocalMs
				});
			}
		}),
		defineTool('navigate', {
			name: 'seek',
			title: 'Seek Playhead',
			description: 'Move the playhead to a document time (`ms`) or a scene-local time (`localMs`, optionally targeting `sceneId`).',
			inputSchema: {
				type: 'object',
				properties: {
					ms: { type: 'number', minimum: 0, description: 'Document time in milliseconds.' },
					localMs: { type: 'number', minimum: 0, description: 'Scene-local time in milliseconds.' },
					sceneId: { type: 'string', description: 'Optional scene ID when seeking by localMs.' }
				},
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				const ms = optNumber(input, 'ms', { min: 0 });
				const localMs = optNumber(input, 'localMs', { min: 0 });
				const sceneId = optString(input, 'sceneId');
				if (ms !== undefined && localMs !== undefined) {
					throw new WebMcpInputError('Provide either "ms" or "localMs", not both');
				}
				if (ms === undefined && localMs === undefined) {
					throw new WebMcpInputError('Either "ms" or "localMs" is required');
				}
				if (ms !== undefined) {
					if (sceneId !== undefined) {
						throw new WebMcpInputError('"sceneId" is only valid with "localMs"');
					}
					editor.seek(ms);
				} else {
					ensureActiveScene(editor, sceneId);
					editor.timeline.seekLocal(localMs!);
				}
				const state = editor.getState();
				return ok({
					timeMs: state.timeMs,
					sceneLocalMs: state.sceneLocalMs,
					activeSceneId: state.activeSceneId,
					activeSceneIndex: state.activeSceneIndex
				});
			}
		}),
		defineTool('navigate', {
			name: 'set_playback',
			title: 'Set Playback',
			description: 'Start, pause, or toggle timeline playback.',
			inputSchema: {
				type: 'object',
				properties: {
					action: { type: 'string', enum: [...PLAYBACK_ACTIONS], description: 'Playback control action.' }
				},
				required: ['action'],
				additionalProperties: false
			},
			execute(input) {
				const action = reqEnum(input, 'action', PLAYBACK_ACTIONS);
				if (action === 'play') editor.play();
				else if (action === 'pause') editor.pause();
				else editor.togglePlay();
				const state = editor.getState();
				return ok({
					playing: state.playing,
					mode: state.mode,
					timeMs: state.timeMs
				});
			}
		}),
		defineTool('navigate', {
			name: 'set_zoom',
			title: 'Set Zoom',
			description: 'Set the stage canvas zoom to "fit" or a positive numeric scale factor.',
			inputSchema: {
				type: 'object',
				properties: {
					zoom: {
						oneOf: [{ type: 'string', enum: ['fit'] }, { type: 'number', exclusiveMinimum: 0 }],
						description: 'Zoom factor or "fit".'
					}
				},
				required: ['zoom'],
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				const rawZoom = input['zoom'];
				if (rawZoom === 'fit') {
					editor.setZoom('fit');
				} else if (typeof rawZoom === 'number') {
					editor.setZoom(rawZoom);
				} else {
					throw new WebMcpInputError('"zoom" must be "fit" or a positive finite number', { field: 'zoom' });
				}
				const state = editor.getState();
				return ok({ zoom: state.zoom, displayScale: state.displayScale });
			}
		}),
		defineTool('navigate', {
			name: 'undo',
			title: 'Undo',
			description: 'Undo the most recent document edit in the editor history.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			execute() {
				const undone = editor.undo();
				const state = editor.getState();
				return ok({
					undone,
					canUndo: state.canUndo,
					canRedo: state.canRedo,
					activeSceneId: state.activeSceneId,
					timeMs: state.timeMs
				});
			}
		}),
		defineTool('navigate', {
			name: 'redo',
			title: 'Redo',
			description: 'Redo the most recently undone document edit in the editor history.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			execute() {
				const redone = editor.redo();
				const state = editor.getState();
				return ok({
					redone,
					canUndo: state.canUndo,
					canRedo: state.canRedo,
					activeSceneId: state.activeSceneId,
					timeMs: state.timeMs
				});
			}
		})
	];
}
