import { VARIABLE_TYPES, type ColorVarSlot, type VariableDef } from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';
import {
	WebMcpInputError,
	ok,
	optBoolean,
	optEnum,
	optInt,
	optNullableString,
	optString,
	reqEnum,
	reqString
} from '../validate.js';
import { defineTool, parseStringMap, type BuiltTool } from './shared.js';

const BIND_KINDS = ['image', 'color', 'placeholder'] as const;
const COLOR_SLOTS: readonly ColorVarSlot[] = ['fill', 'stroke'];

export function createTemplateTools(editor: Editor): BuiltTool[] {
	return [
		defineTool('templates', {
			name: 'define_variable',
			title: 'Define Template Variable',
			description: 'Declare a new template variable (text, image, or color) with its default value.',
			inputSchema: {
				type: 'object',
				properties: {
					name: { type: 'string' },
					type: { type: 'string', enum: [...VARIABLE_TYPES] },
					default: { type: 'string' }
				},
				required: ['name', 'type', 'default'],
				additionalProperties: false
			},
			execute(input) {
				const name = reqString(input, 'name');
				const type = reqEnum(input, 'type', VARIABLE_TYPES);
				const defVal = reqString(input, 'default', { minLength: 0 });
				editor.commands.defineVariable(name, { type, default: defVal });
				return ok({ name, variable: editor.store.get().variables[name] });
			}
		}),
		defineTool('templates', {
			name: 'update_variable',
			title: 'Update Template Variable',
			description: 'Update an existing template variable type and/or default value.',
			inputSchema: {
				type: 'object',
				properties: {
					name: { type: 'string' },
					type: { type: 'string', enum: [...VARIABLE_TYPES] },
					default: { type: 'string' }
				},
				required: ['name'],
				additionalProperties: false
			},
			execute(input) {
				const name = reqString(input, 'name');
				const type = optEnum(input, 'type', VARIABLE_TYPES);
				const defVal = optString(input, 'default', { minLength: 0 });
				if (type === undefined && defVal === undefined) {
					throw new WebMcpInputError('Provide at least one of "type" or "default"');
				}
				const patch: Partial<VariableDef> = {};
				if (type !== undefined) patch.type = type;
				if (defVal !== undefined) patch.default = defVal;
				editor.commands.updateVariable(name, patch);
				return ok({ name, variable: editor.store.get().variables[name] });
			}
		}),
		defineTool('templates', {
			name: 'remove_variable',
			title: 'Remove Template Variable',
			description: 'Remove a template variable; pass `inline: true` to replace existing uses with its default value.',
			inputSchema: {
				type: 'object',
				properties: {
					name: { type: 'string' },
					inline: { type: 'boolean' }
				},
				required: ['name'],
				additionalProperties: false
			},
			annotations: { destructiveHint: true },
			execute(input) {
				const name = reqString(input, 'name');
				const inline = optBoolean(input, 'inline');
				editor.commands.removeVariable(name, inline !== undefined ? { inline } : undefined);
				return ok({ removed: true, name, inline: inline ?? false });
			}
		}),
		defineTool('templates', {
			name: 'bind_variable',
			title: 'Bind Template Variable',
			description:
				'Bind or unbind a node to a template variable: `image` (assetId), `color` (fill/stroke slot), or `placeholder` ({{name}} in text).',
			inputSchema: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: [...BIND_KINDS] },
					nodeId: { type: 'string' },
					name: { type: ['string', 'null'], description: 'Variable name, or null to unbind image/color.' },
					slot: { type: 'string', enum: [...COLOR_SLOTS], description: 'Required when kind is "color".' },
					at: { type: 'integer', minimum: 0, description: 'Optional UTF-16 offset when kind is "placeholder".' }
				},
				required: ['kind', 'nodeId', 'name'],
				additionalProperties: false
			},
			execute(input) {
				const kind = reqEnum(input, 'kind', BIND_KINDS);
				const nodeId = reqString(input, 'nodeId');
				const name = optNullableString(input, 'name');
				if (name === undefined) {
					throw new WebMcpInputError('"name" is required (string or null)', { field: 'name' });
				}
				if (kind === 'image') {
					editor.commands.bindImageVariable(nodeId, name);
					return ok({ kind, nodeId, name });
				}
				if (kind === 'color') {
					const slot = reqEnum(input, 'slot', COLOR_SLOTS);
					editor.commands.bindColorVariable(nodeId, slot, name);
					return ok({ kind, nodeId, slot, name });
				}
				if (name === null) {
					throw new WebMcpInputError('"name" must be a non-empty string when kind is "placeholder"', { field: 'name' });
				}
				const at = optInt(input, 'at', { min: 0 });
				editor.commands.insertPlaceholder(nodeId, name, at);
				return ok({ kind, nodeId, name, ...(at !== undefined ? { at } : {}) });
			}
		}),
		defineTool('templates', {
			name: 'set_template_preview',
			title: 'Set Template Preview',
			description: 'Set or clear (`values: null`) live template preview values on the editor stage without mutating the document.',
			inputSchema: {
				type: 'object',
				properties: {
					values: {
						type: ['object', 'null'],
						additionalProperties: { type: 'string' }
					}
				},
				required: ['values'],
				additionalProperties: false
			},
			annotations: { idempotentHint: true },
			execute(input) {
				if (!('values' in input) || input['values'] === undefined) {
					throw new WebMcpInputError('"values" is required (object or null)', { field: 'values' });
				}
				const raw = input['values'];
				const values = raw === null ? null : parseStringMap(raw, 'values');
				editor.setTemplatePreview(values);
				return ok({ templatePreview: editor.getState().templatePreview });
			}
		})
	];
}
