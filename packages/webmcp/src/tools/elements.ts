import {
	CommandError,
	MODEL3D_PRIMITIVES,
	PROCEDURAL_PRESETS,
	decodeDataUrl,
	findNode,
	type AssetRef,
	type EffectRef,
	type Filter,
	type NodePropsEdit
} from '@canvasforge/core';
import { ELEMENT_KINDS, type Editor, type ElementDefaults } from '@canvasforge/editor';
import {
	WebMcpInputError,
	asRecord,
	ok,
	optBoolean,
	optEnum,
	optNullableInt,
	optNullableString,
	optNumber,
	optString,
	optStringArray,
	reqEnum,
	reqString
} from '../validate.js';
import { defineTool, nullToUndefinedShallow, parsePoint, type BuiltTool } from './shared.js';

const SVG_MODES = ['vector', 'texture'] as const;

export function createElementTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('elements', {
			name: 'insert_element',
			title: 'Insert Element',
			description: 'Insert a shape, line, arrow, text, or procedural element into a scene.',
			inputSchema: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: [...ELEMENT_KINDS] },
					sceneId: { type: 'string' },
					layerId: { type: 'string' },
					center: {
						type: 'object',
						properties: { x: { type: 'number' }, y: { type: 'number' } },
						required: ['x', 'y'],
						additionalProperties: false
					},
					select: { type: 'boolean' },
					name: { type: 'string', maxLength: 200 },
					fill: { type: 'string' },
					stroke: { type: 'string' },
					textFill: { type: 'string' },
					text: { type: 'string' },
					fontFamily: { type: 'string' }
				},
				required: ['kind'],
				additionalProperties: false
			},
			execute(input) {
				const kind = reqEnum(input, 'kind', ELEMENT_KINDS);
				const sceneId = optString(input, 'sceneId');
				const layerId = optString(input, 'layerId');
				const select = optBoolean(input, 'select');
				const center = input['center'] !== undefined ? parsePoint(input['center']) : undefined;
				const defaults: ElementDefaults = {};
				const name = optString(input, 'name', { maxLength: 200 });
				const fill = optString(input, 'fill');
				const stroke = optString(input, 'stroke');
				const textFill = optString(input, 'textFill');
				const text = optString(input, 'text', { minLength: 0 });
				const fontFamily = optString(input, 'fontFamily');
				if (name !== undefined) defaults.name = name;
				if (fill !== undefined) defaults.fill = fill;
				if (stroke !== undefined) defaults.stroke = stroke;
				if (textFill !== undefined) defaults.textFill = textFill;
				if (text !== undefined) defaults.text = text;
				if (fontFamily !== undefined) defaults.fontFamily = fontFamily;

				const nodeId = editor.insertElement(kind, {
					...(sceneId !== undefined ? { sceneId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(center !== undefined ? { center } : {}),
					...(select !== undefined ? { select } : {}),
					...(Object.keys(defaults).length > 0 ? { defaults } : {})
				});
				const loc = findNode(editor.store.get(), nodeId)!;
				const scene = editor.store.get().scenes[loc.sceneIndex]!;
				const layer = scene.layers[loc.layerIndex]!;
				return ok({
					nodeId,
					kind,
					type: loc.node.type,
					sceneId: scene.id,
					layerId: layer.id
				});
			}
		}),
		defineTool('elements', {
			name: 'insert_model3d',
			title: 'Insert 3D Model Primitive',
			description: 'Insert a 3D primitive (cube, torus, crystal, or mockup) into a scene.',
			inputSchema: {
				type: 'object',
				properties: {
					shape: { type: 'string', enum: [...MODEL3D_PRIMITIVES] },
					sceneId: { type: 'string' },
					layerId: { type: 'string' },
					center: {
						type: 'object',
						properties: { x: { type: 'number' }, y: { type: 'number' } },
						required: ['x', 'y'],
						additionalProperties: false
					},
					select: { type: 'boolean' },
					name: { type: 'string', maxLength: 200 }
				},
				required: ['shape'],
				additionalProperties: false
			},
			execute(input) {
				const shape = reqEnum(input, 'shape', MODEL3D_PRIMITIVES);
				const sceneId = optString(input, 'sceneId');
				const layerId = optString(input, 'layerId');
				const select = optBoolean(input, 'select');
				const name = optString(input, 'name', { maxLength: 200 });
				const center = input['center'] !== undefined ? parsePoint(input['center']) : undefined;
				const nodeId = editor.insertModel3d(shape, {
					...(sceneId !== undefined ? { sceneId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(center !== undefined ? { center } : {}),
					...(select !== undefined ? { select } : {}),
					...(name !== undefined ? { name } : {})
				});
				return ok({
					nodeId,
					shape,
					model3dAvailable: editor.model3dAvailable
				});
			}
		}),
		defineTool('elements', {
			name: 'insert_image',
			title: 'Insert Image',
			description: 'Insert a raster image from a data: URL or an external AssetRef into a scene.',
			inputSchema: {
				type: 'object',
				properties: {
					dataUrl: { type: 'string', description: 'Image data: URL (PNG, JPEG, GIF, or WebP).' },
					asset: {
						type: 'object',
						description: 'External AssetRef (when inserting a pre-stored asset without inline base64).',
						properties: {
							id: { type: 'string' },
							src: { type: 'string' },
							mime: { type: 'string' },
							width: { type: 'number', exclusiveMinimum: 0 },
							height: { type: 'number', exclusiveMinimum: 0 },
							bytes: { type: 'number', minimum: 0 },
							sha256: { type: 'string' }
						},
						required: ['id', 'src', 'mime'],
						additionalProperties: false
					},
					sceneId: { type: 'string' },
					layerId: { type: 'string' },
					center: {
						type: 'object',
						properties: { x: { type: 'number' }, y: { type: 'number' } },
						required: ['x', 'y'],
						additionalProperties: false
					},
					name: { type: 'string', maxLength: 200 },
					select: { type: 'boolean' },
					storage: { type: 'string', enum: ['inline', 'external'] },
					fit: { type: 'string', enum: ['contain', 'full-scene'] }
				},
				additionalProperties: false
			},
			async execute(input) {
				const sceneId = optString(input, 'sceneId');
				const layerId = optString(input, 'layerId');
				const center = input['center'] !== undefined ? parsePoint(input['center']) : undefined;
				const name = optString(input, 'name', { maxLength: 200 });
				const select = optBoolean(input, 'select');
				const storage = optEnum(input, 'storage', ['inline', 'external'] as const);
				const fit = optEnum(input, 'fit', ['contain', 'full-scene'] as const);
				const dataUrl = optString(input, 'dataUrl');
				if (input['asset'] !== undefined) {
					const rawAsset = asRecord(input['asset'], 'asset');
					const assetRef: AssetRef = {
						id: reqString(rawAsset, 'id'),
						kind: 'image',
						src: reqString(rawAsset, 'src'),
						mime: reqString(rawAsset, 'mime'),
						...(optNumber(rawAsset, 'width', { min: 1 }) !== undefined ? { width: optNumber(rawAsset, 'width', { min: 1 }) } : {}),
						...(optNumber(rawAsset, 'height', { min: 1 }) !== undefined ? { height: optNumber(rawAsset, 'height', { min: 1 }) } : {}),
						...(optNumber(rawAsset, 'bytes', { min: 0 }) !== undefined ? { bytes: optNumber(rawAsset, 'bytes', { min: 0 }) } : {}),
						...(optString(rawAsset, 'sha256') !== undefined ? { sha256: optString(rawAsset, 'sha256') } : {})
					};
					const inserted = editor.insertAssetImage(assetRef, {
						...(sceneId !== undefined ? { sceneId } : {}),
						...(layerId !== undefined ? { layerId } : {}),
						...(center !== undefined ? { center } : {}),
						...(name !== undefined ? { name } : {}),
						...(select !== undefined ? { select } : {}),
						...(fit !== undefined ? { fit } : {})
					});
					return ok({ nodeId: inserted.nodeId, assetId: inserted.assetId });
				}
				if (dataUrl === undefined) {
					throw new WebMcpInputError('insert_image requires either "dataUrl" or "asset"', { field: 'dataUrl' });
				}
				const decoded = decodeDataUrl(dataUrl);
				if (!decoded) {
					throw new WebMcpInputError('"dataUrl" is not a valid data: URL', { field: 'dataUrl' });
				}
				const blob = new Blob([new Uint8Array(decoded.bytes)], { type: decoded.mime || 'image/png' });
				const inserted = await editor.insertImage(blob, {
					...(sceneId !== undefined ? { sceneId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(center !== undefined ? { center } : {}),
					...(name !== undefined ? { name } : {}),
					...(select !== undefined ? { select } : {}),
					...(storage !== undefined ? { storage } : {})
				});
				return ok({ nodeId: inserted.nodeId, assetId: inserted.assetId });
			}
		}),
		defineTool('elements', {
			name: 'import_svg',
			title: 'Import SVG',
			description: 'Sanitize SVG markup with the CanvasForge allow-list sanitizer and insert it as an SVG asset + node (or decomposed editable layers).',
			inputSchema: {
				type: 'object',
				properties: {
					svg: { type: 'string', description: 'Raw SVG markup.' },
					sceneId: { type: 'string' },
					layerId: { type: 'string' },
					center: {
						type: 'object',
						properties: { x: { type: 'number' }, y: { type: 'number' } },
						required: ['x', 'y'],
						additionalProperties: false
					},
					maxWidth: { type: 'number', exclusiveMinimum: 0 },
					maxHeight: { type: 'number', exclusiveMinimum: 0 },
					mode: { type: 'string', enum: [...SVG_MODES] },
					decompose: { type: 'boolean', description: 'When true, decompose SVG into native editable layers.' },
					name: { type: 'string', maxLength: 200 },
					select: { type: 'boolean' }
				},
				required: ['svg'],
				additionalProperties: false
			},
			async execute(input) {
				const svg = reqString(input, 'svg', { minLength: 1 });
				const sceneId = optString(input, 'sceneId');
				const layerId = optString(input, 'layerId');
				const center = input['center'] !== undefined ? parsePoint(input['center']) : undefined;
				const maxWidth = optNumber(input, 'maxWidth', { min: 1 });
				const maxHeight = optNumber(input, 'maxHeight', { min: 1 });
				const mode = optEnum(input, 'mode', SVG_MODES);
				const decompose = optBoolean(input, 'decompose');
				const name = optString(input, 'name', { maxLength: 200 });
				const select = optBoolean(input, 'select');
				const imported = await editor.importSvg(svg, {
					...(sceneId !== undefined ? { sceneId } : {}),
					...(layerId !== undefined ? { layerId } : {}),
					...(center !== undefined ? { center } : {}),
					...(maxWidth !== undefined ? { maxWidth } : {}),
					...(maxHeight !== undefined ? { maxHeight } : {}),
					...(mode !== undefined ? { mode } : {}),
					...(decompose !== undefined ? { decompose } : {}),
					...(name !== undefined ? { name } : {}),
					...(select !== undefined ? { select } : {})
				});
				return ok({
					nodeId: imported.nodeId,
					assetId: imported.assetId,
					mode: imported.mode,
					warnings: imported.warnings,
					...(imported.layerIds !== undefined ? { layerIds: imported.layerIds } : {}),
					...(imported.nodeIds !== undefined ? { nodeIds: imported.nodeIds } : {})
				});
			}
		}),
		defineTool('elements', {
			name: 'update_nodes',
			title: 'Update Nodes',
			description: 'Batch-edit properties on one or more nodes in a single undoable transaction.',
			inputSchema: {
				type: 'object',
				properties: {
					edits: {
						type: 'array',
						minItems: 1,
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								patch: { type: 'object' }
							},
							required: ['id', 'patch'],
							additionalProperties: false
						}
					},
					label: { type: 'string' }
				},
				required: ['edits'],
				additionalProperties: false
			},
			execute(input) {
				const rawEdits = input['edits'];
				if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
					throw new WebMcpInputError('"edits" must be a non-empty array', { field: 'edits' });
				}
				const edits: NodePropsEdit[] = rawEdits.map((item, idx) => {
					const rec = asRecord(item, `edits[${idx}]`);
					const id = reqString(rec, 'id');
					const patch = asRecord(rec['patch'], `edits[${idx}].patch`);
					return { id, patch: nullToUndefinedShallow(patch) };
				});
				const label = optString(input, 'label');
				editor.commands.setNodesProps(edits, label !== undefined ? { label } : undefined);
				return ok({ updatedIds: [...new Set(edits.map((e) => e.id))] });
			}
		}),
		defineTool('elements', {
			name: 'set_text_content',
			title: 'Set Text Content',
			description: 'Update text, style runs, paragraph alignment/lineHeight, base text style, or layout box on a text node.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					text: { type: 'string', maxLength: 20000 },
					runs: { type: 'array', items: { type: 'object' } },
					paragraph: { type: 'object' },
					base: { type: 'object' },
					width: { type: 'number', exclusiveMinimum: 0 },
					autoHeight: { type: 'boolean' },
					height: { type: ['number', 'null'] }
				},
				required: ['nodeId', 'text'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const text = reqString(input, 'text', { minLength: 0, maxLength: 20_000 });
				const loc = findNode(editor.store.get(), nodeId);
				if (!loc) throw new CommandError('not_found', `node "${nodeId}" not found`);
				if (loc.node.type !== 'text') {
					throw new CommandError('invalid', `node "${nodeId}" is not a text node`);
				}
				const patch: Record<string, unknown> = { text };
				if ('runs' in input && input['runs'] !== undefined) {
					if (!Array.isArray(input['runs'])) {
						throw new WebMcpInputError('"runs" must be an array', { field: 'runs' });
					}
					patch['runs'] = input['runs'];
				} else if (loc.node.runs.length > 0) {
					// Reset stale UTF-16 style runs when full text is replaced without explicit runs.
					patch['runs'] = [];
				}
				if ('paragraph' in input && input['paragraph'] !== undefined) {
					patch['paragraph'] = nullToUndefinedShallow(asRecord(input['paragraph'], 'paragraph'));
				}
				if ('base' in input && input['base'] !== undefined) {
					patch['base'] = nullToUndefinedShallow(asRecord(input['base'], 'base'));
				}
				const width = optNumber(input, 'width', { min: 0.0001 });
				if (width !== undefined) patch['width'] = width;
				const autoHeight = optBoolean(input, 'autoHeight');
				if (autoHeight !== undefined) patch['autoHeight'] = autoHeight;
				if ('height' in input && input['height'] !== undefined) {
					patch['height'] = input['height'] === null ? undefined : optNumber(input, 'height', { min: 0.0001 });
				}
				editor.commands.setNodesProps([{ id: nodeId, patch }], { label: 'set-text-content' });
				const updated = findNode(editor.store.get(), nodeId)!.node;
				if (updated.type !== 'text') throw new CommandError('invalid', `node "${nodeId}" is not a text node`);
				return ok({
					nodeId,
					text: updated.text,
					width: updated.width,
					autoHeight: updated.autoHeight,
					base: updated.base,
					paragraph: updated.paragraph
				});
			}
		}),
		defineTool('elements', {
			name: 'remove_nodes',
			title: 'Remove Nodes',
			description: 'Remove nodes by ID (locked nodes are preserved).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1 }
				},
				required: ['nodeIds'],
				additionalProperties: false
			},
			annotations: { destructiveHint: true },
			execute(input) {
				const nodeIds = optStringArray(input, 'nodeIds', { minLength: 1 });
				if (!nodeIds) throw new WebMcpInputError('"nodeIds" is required', { field: 'nodeIds' });
				const removedIds = editor.commands.removeNodes(nodeIds);
				return ok({
					removedIds,
					skippedCount: nodeIds.length - removedIds.length
				});
			}
		}),
		defineTool('elements', {
			name: 'set_mask',
			title: 'Set Mask',
			description: 'Mask one or more nodes using a shape or path node in the same scene.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
					targetId: { type: 'string' },
					inverse: { type: 'boolean' }
				},
				required: ['nodeIds', 'targetId'],
				additionalProperties: false
			},
			execute(input) {
				const nodeIds = optStringArray(input, 'nodeIds', { minLength: 1 });
				if (!nodeIds) throw new WebMcpInputError('"nodeIds" is required', { field: 'nodeIds' });
				const targetId = reqString(input, 'targetId');
				const inverse = optBoolean(input, 'inverse');
				editor.commands.setMask(nodeIds, targetId, inverse !== undefined ? { inverse } : undefined);
				return ok({ nodeIds, targetId, inverse: inverse ?? false });
			}
		}),
		defineTool('elements', {
			name: 'clear_mask',
			title: 'Clear Mask',
			description: 'Remove the mask from one or more nodes.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1 }
				},
				required: ['nodeIds'],
				additionalProperties: false
			},
			execute(input) {
				const nodeIds = optStringArray(input, 'nodeIds', { minLength: 1 });
				if (!nodeIds) throw new WebMcpInputError('"nodeIds" is required', { field: 'nodeIds' });
				editor.commands.clearMask(nodeIds);
				return ok({ nodeIds });
			}
		}),
		defineTool('elements', {
			name: 'set_filters',
			title: 'Set Filters',
			description: 'Replace the filter stack of a node (pass an empty array to clear filters).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					filters: { type: 'array', items: { type: 'object' } }
				},
				required: ['nodeId', 'filters'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const rawFilters = input['filters'];
				if (!Array.isArray(rawFilters)) {
					throw new WebMcpInputError('"filters" must be an array', { field: 'filters' });
				}
				editor.commands.setFilters(nodeId, rawFilters as Filter[]);
				const node = findNode(editor.store.get(), nodeId)!.node;
				return ok({ nodeId, filters: node.filters ?? [] });
			}
		}),
		defineTool('elements', {
			name: 'set_effects',
			title: 'Set Effects',
			description: 'Replace the preset animation effects of a node (pass an empty array to clear effects).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					effects: { type: 'array', items: { type: 'object' } }
				},
				required: ['nodeId', 'effects'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const rawEffects = input['effects'];
				if (!Array.isArray(rawEffects)) {
					throw new WebMcpInputError('"effects" must be an array', { field: 'effects' });
				}
				editor.commands.setEffects(nodeId, rawEffects as EffectRef[]);
				const node = findNode(editor.store.get(), nodeId)!.node;
				return ok({ nodeId, effects: node.effects ?? [] });
			}
		}),
		defineTool('elements', {
			name: 'set_procedural_params',
			title: 'Set Procedural Parameters',
			description: 'Update preset, parameters, or random seed on a procedural node (pass null parameter values to reset to defaults).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					preset: { type: 'string', enum: [...PROCEDURAL_PRESETS] },
					params: { type: 'object' },
					seed: { type: 'integer' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const preset = optEnum(input, 'preset', PROCEDURAL_PRESETS);
				const seed = optNullableInt(input, 'seed');
				if (seed === null) throw new WebMcpInputError('"seed" must be an integer', { field: 'seed' });
				let patch: Record<string, number | string | undefined> | undefined;
				if ('params' in input && input['params'] !== undefined) {
					const raw = asRecord(input['params'], 'params');
					patch = {};
					for (const [k, v] of Object.entries(raw)) {
						if (v === null) {
							patch[k] = undefined;
						} else if (typeof v === 'number' || typeof v === 'string') {
							patch[k] = v;
						} else {
							throw new WebMcpInputError(`"params.${k}" must be a number, string, or null`, { field: `params.${k}` });
						}
					}
				}
				if (preset === undefined && patch === undefined && seed === undefined) {
					throw new WebMcpInputError('Provide at least one of "preset", "params", or "seed"');
				}
				if (preset !== undefined) editor.commands.setProceduralPreset(nodeId, preset);
				if (patch !== undefined) editor.commands.setProceduralParams(nodeId, patch);
				if (seed !== undefined) editor.commands.setProceduralSeed(nodeId, seed, { coalesce: false });
				const node = findNode(editor.store.get(), nodeId)!.node;
				if (node.type !== 'procedural') throw new CommandError('invalid', `node "${nodeId}" is not procedural`);
				return ok({
					nodeId,
					preset: node.preset,
					seed: node.seed,
					params: node.params
				});
			}
		}),
		defineTool('elements', {
			name: 'get_svg_palette',
			title: 'Get SVG Palette',
			description: 'List the paint colors used in an SVG node and its current recolor overrides.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true, idempotentHint: true },
			async execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const colors = await editor.svgPalette(nodeId);
				const node = findNode(editor.store.get(), nodeId)?.node;
				return ok({
					nodeId,
					colors,
					recolor: node?.type === 'svg' ? (node.recolor ?? {}) : {}
				});
			}
		}),
		defineTool('elements', {
			name: 'recolor_svg',
			title: 'Recolor SVG',
			description: 'Recolor an SVG node either by replacing its full recolor map (`recolor`) or updating a single color (`from`, `to`).',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string' },
					recolor: { type: ['object', 'null'], description: 'Full color mapping (#rrggbb -> #rrggbb) or null to reset.' },
					from: { type: 'string', description: 'Source palette color to remap.' },
					to: { type: ['string', 'null'], description: 'Replacement color, or null to restore original.' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			execute(input) {
				const nodeId = reqString(input, 'nodeId');
				const hasRecolor = 'recolor' in input && input['recolor'] !== undefined;
				const from = optString(input, 'from');
				const to = optNullableString(input, 'to');
				if (hasRecolor && (from !== undefined || to !== undefined)) {
					throw new WebMcpInputError('Provide either "recolor" or ("from" / "to"), not both');
				}
				if (hasRecolor) {
					const raw = input['recolor'];
					if (raw === null) {
						editor.commands.setSvgRecolor(nodeId, undefined);
					} else {
						const obj = asRecord(raw, 'recolor');
						const map: Record<string, string> = {};
						for (const [k, v] of Object.entries(obj)) {
							if (typeof v !== 'string') {
								throw new WebMcpInputError(`"recolor.${k}" must be a string`, { field: `recolor.${k}` });
							}
							map[k] = v;
						}
						editor.commands.setSvgRecolor(nodeId, map);
					}
				} else if (from !== undefined) {
					editor.commands.setSvgColor(nodeId, from, to ?? null);
				} else {
					throw new WebMcpInputError('Provide either "recolor" or "from"');
				}
				const node = findNode(editor.store.get(), nodeId)?.node;
				return ok({
					nodeId,
					recolor: node?.type === 'svg' ? (node.recolor ?? {}) : {}
				});
			}
		})
	];
}
