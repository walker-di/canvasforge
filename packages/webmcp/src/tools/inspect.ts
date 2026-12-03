import {
	colorVarSlots,
	findNode,
	iterateNodes,
	templateVariableUses,
	totalDurationMs,
	type Layer,
	type Node,
	type NodeType
} from '@canvasforge/core';
import { animatedProperties, keyframesOf, lockedNodeIds, type Editor } from '@canvasforge/editor';
import { listCuts } from '@canvasforge/storyboard';
import { optBoolean, optEnum, optString, ok } from '../validate.js';
import { defineTool, requireSceneInDoc, resolveTargetSceneId, summarizeAsset, type BuiltTool } from './shared.js';

const NODE_TYPES: readonly NodeType[] = [
	'group',
	'shape',
	'path',
	'text',
	'image',
	'svg',
	'video',
	'audio',
	'model3d',
	'procedural'
];

function summarizeNodeTree(node: Node): Record<string, unknown> {
	const base: Record<string, unknown> = {
		id: node.id,
		type: node.type,
		...(node.name !== undefined ? { name: node.name } : {}),
		visible: node.visible,
		locked: node.locked,
		...(node.clip !== undefined ? { clip: node.clip } : {}),
		...(node.mask !== undefined ? { mask: node.mask } : {}),
		filterCount: node.filters?.length ?? 0,
		effectCount: node.effects?.length ?? 0,
		animatedProperties: animatedProperties(node)
	};
	if (node.type === 'text') {
		base['text'] = node.text.length > 120 ? `${node.text.slice(0, 120)}...` : node.text;
	} else if (node.type === 'shape') {
		base['shape'] = node.shape;
		base['width'] = node.width;
		base['height'] = node.height;
	} else if (node.type === 'procedural') {
		base['preset'] = node.preset;
		base['width'] = node.width;
		base['height'] = node.height;
	} else if (node.type === 'image' || node.type === 'svg' || node.type === 'video' || node.type === 'audio') {
		base['assetId'] = node.assetId;
	} else if (node.type === 'model3d') {
		base['source'] = node.source;
	} else if (node.type === 'group') {
		base['children'] = node.children.map(summarizeNodeTree);
	}
	return base;
}

function summarizeLayerTree(layer: Layer): Record<string, unknown> {
	return {
		id: layer.id,
		name: layer.name,
		visible: layer.visible,
		locked: layer.locked,
		opacity: layer.opacity,
		...(layer.role !== undefined ? { role: layer.role } : {}),
		children: layer.children.map(summarizeNodeTree)
	};
}

function countSceneNodes(layers: readonly Layer[]): number {
	let count = 0;
	const walk = (nodes: readonly Node[]): void => {
		for (const node of nodes) {
			count++;
			if (node.type === 'group') walk(node.children);
		}
	};
	for (const layer of layers) walk(layer.children);
	return count;
}

export function createInspectTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('inspect', {
			name: 'get_editor_state',
			title: 'Get Editor State',
			description: 'Read current editor playback, active scene, selection, zoom, undo/redo availability, and template preview state.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute() {
				const s = editor.getState();
				return ok({
					state: {
						activeSceneId: s.activeSceneId,
						activeSceneIndex: s.activeSceneIndex,
						mode: s.mode,
						timeMs: s.timeMs,
						sceneLocalMs: s.sceneLocalMs,
						zoom: s.zoom,
						displayScale: s.displayScale,
						canUndo: s.canUndo,
						canRedo: s.canRedo,
						playing: s.playing,
						durationMs: s.durationMs,
						selection: s.selection,
						enteredGroupId: s.enteredGroupId,
						tool: s.tool,
						cropTarget: s.cropTarget,
						snapping: s.snapping,
						textEditing: s.textEditing,
						textStyle: s.textStyle,
						templatePreview: s.templatePreview,
						stageView: s.stageView,
						exportingVideo: s.exportingVideo,
						revision: s.revision
					}
				});
			}
		}),
		defineTool('inspect', {
			name: 'get_document_summary',
			title: 'Get Document Summary',
			description:
				'Summarize the CanvasForge document: metadata, scenes, layers, node counts, assets (metadata without raw data: bytes), template variables, storyboard cuts, and audio tracks.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute() {
				const doc = editor.store.get();
				const byType: Partial<Record<NodeType, number>> = {};
				let totalNodes = 0;
				for (const { node } of iterateNodes(doc)) {
					totalNodes++;
					byType[node.type] = (byType[node.type] ?? 0) + 1;
				}
				const uses = templateVariableUses(doc);
				const variables = Object.entries(doc.variables).map(([name, def]) => ({
					name,
					type: def.type,
					default: def.default,
					uses: uses.get(name) ?? { text: 0, image: 0, color: 0 }
				}));
				return ok({
					id: doc.id,
					schemaVersion: doc.schemaVersion,
					title: doc.title,
					width: doc.width,
					height: doc.height,
					fps: doc.fps,
					background: doc.background,
					durationMs: totalDurationMs(doc),
					fonts: doc.fonts,
					scenes: doc.scenes.map((scene, index) => ({
						id: scene.id,
						name: scene.name,
						index,
						width: scene.width ?? doc.width,
						height: scene.height ?? doc.height,
						...(scene.background !== undefined ? { background: scene.background } : {}),
						durationMs: scene.durationMs,
						...(scene.transitionIn !== undefined ? { transitionIn: scene.transitionIn } : {}),
						hasCamera: scene.camera !== undefined,
						layerCount: scene.layers.length,
						nodeCount: countSceneNodes(scene.layers),
						layers: scene.layers.map((layer) => ({
							id: layer.id,
							name: layer.name,
							visible: layer.visible,
							locked: layer.locked,
							opacity: layer.opacity,
							...(layer.role !== undefined ? { role: layer.role } : {}),
							nodeCount: countSceneNodes([layer])
						})),
						...(scene.storyboard !== undefined ? { storyboard: scene.storyboard } : {})
					})),
					nodeCounts: { total: totalNodes, byType },
					assets: Object.values(doc.assets).map(summarizeAsset),
					variables,
					cuts: listCuts(doc),
					audioTracks: doc.audioTracks.map((track) => ({
						id: track.id,
						name: track.name,
						clipCount: track.clips.length
					}))
				});
			}
		}),
		defineTool('inspect', {
			name: 'get_scene_tree',
			title: 'Get Scene Tree',
			description: 'Return the recursive layer, group, and node hierarchy of a scene (defaults to the active scene).',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Scene ID to inspect. Defaults to the active scene.' }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute(input) {
				const doc = editor.store.get();
				const sceneId = resolveTargetSceneId(editor, optString(input, 'sceneId'));
				const { scene, index } = requireSceneInDoc(doc, sceneId);
				return ok({
					sceneId: scene.id,
					index,
					name: scene.name,
					width: scene.width ?? doc.width,
					height: scene.height ?? doc.height,
					durationMs: scene.durationMs,
					...(scene.background !== undefined ? { background: scene.background } : {}),
					...(scene.transitionIn !== undefined ? { transitionIn: scene.transitionIn } : {}),
					...(scene.camera !== undefined ? { camera: scene.camera } : {}),
					layers: scene.layers.map(summarizeLayerTree)
				});
			}
		}),
		defineTool('inspect', {
			name: 'get_node',
			title: 'Get Node',
			description: 'Inspect full details of a node by ID, including its scene/layer location, keyframes, and bindable color slots.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string', description: 'ID of the node to inspect.' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute(input) {
				const doc = editor.store.get();
				const nodeId = typeof input['nodeId'] === 'string' && input['nodeId'].length > 0
					? input['nodeId']
					: (() => {
							return optString(input, 'nodeId') ?? '';
						})();
				if (!nodeId) {
					return { ok: false, code: 'invalid_input', message: '"nodeId" is required' };
				}
				const location = findNode(doc, nodeId);
				if (!location) {
					return { ok: false, code: 'not_found', message: `node "${nodeId}" not found` };
				}
				const scene = doc.scenes[location.sceneIndex]!;
				const layer = scene.layers[location.layerIndex]!;
				const keyframes: Record<string, unknown> = {};
				for (const prop of animatedProperties(location.node)) {
					keyframes[prop] = keyframesOf(location.node, prop);
				}
				return ok({
					node: location.node,
					sceneId: scene.id,
					sceneIndex: location.sceneIndex,
					layerId: layer.id,
					groupPath: location.groupPath,
					index: location.index,
					keyframes,
					colorVarSlots: colorVarSlots(location.node)
				});
			}
		}),
		defineTool('inspect', {
			name: 'find_nodes',
			title: 'Find Nodes',
			description: 'Search nodes across the document or within a scene by type, name substring, text substring, or locked state.',
			inputSchema: {
				type: 'object',
				properties: {
					sceneId: { type: 'string', description: 'Optional scene ID filter.' },
					type: { type: 'string', enum: [...NODE_TYPES], description: 'Optional node type filter.' },
					name: { type: 'string', description: 'Case-insensitive substring matched against node.name.' },
					text: { type: 'string', description: 'Case-insensitive substring matched against text node content.' },
					locked: { type: 'boolean', description: 'Filter by node.locked boolean.' }
				},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			execute(input) {
				const doc = editor.store.get();
				const sceneId = optString(input, 'sceneId');
				let targetSceneIndex: number | undefined;
				if (sceneId !== undefined) {
					targetSceneIndex = requireSceneInDoc(doc, sceneId).index;
				}
				const type = optEnum(input, 'type', NODE_TYPES);
				const nameQuery = optString(input, 'name', { minLength: 0 })?.toLowerCase();
				const textQuery = optString(input, 'text', { minLength: 0 })?.toLowerCase();
				const locked = optBoolean(input, 'locked');
				const lockedIds = lockedNodeIds(doc);

				const matches: Record<string, unknown>[] = [];
				for (const loc of iterateNodes(doc)) {
					if (targetSceneIndex !== undefined && loc.sceneIndex !== targetSceneIndex) continue;
					const { node } = loc;
					if (type !== undefined && node.type !== type) continue;
					if (locked !== undefined && node.locked !== locked) continue;
					if (nameQuery !== undefined && !(node.name ?? '').toLowerCase().includes(nameQuery)) continue;
					if (textQuery !== undefined && (node.type !== 'text' || !node.text.toLowerCase().includes(textQuery))) continue;
					const scene = doc.scenes[loc.sceneIndex]!;
					const layer = scene.layers[loc.layerIndex]!;
					matches.push({
						id: node.id,
						type: node.type,
						...(node.name !== undefined ? { name: node.name } : {}),
						sceneId: scene.id,
						layerId: layer.id,
						groupPath: loc.groupPath,
						visible: node.visible,
						locked: node.locked,
						effectiveLocked: lockedIds.has(node.id),
						...(node.type === 'text' ? { text: node.text } : {})
					});
				}
				return ok({ count: matches.length, nodes: matches });
			}
		})
	];
}
