// Samples of docs/guides/templates-and-variables.md. They run in Node (examples/guides/test).
// #region define
import { applyTemplateVariables, bindColorVariable, createStore, defineVariable, insertPlaceholder, listTemplateVariables, setNodeProps, type CFDocument } from '@canvasforge/core';

/** Turns the sample document into a template: a `{{headline}}` placeholder and an `accent` colour bound to the card. */
export function makeTemplate(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	defineVariable(store, 'headline', { type: 'text', default: 'Hello, CanvasForge' });
	defineVariable(store, 'accent', { type: 'color', default: '#4f6bed' });
	setNodeProps(store, 'title', { text: '' });
	insertPlaceholder(store, 'title', 'headline'); // the text becomes "{{headline}}"
	bindColorVariable(store, 'card', 'fill', 'accent'); // the literal fill stays, equal to the default
	return store.get();
}
// #endregion define

// #region apply
/** What a server or an export does: strict values, a new document, the bindings resolved into literals. */
export function fillTemplate(template: CFDocument): CFDocument {
	console.log(listTemplateVariables(template)); // ['accent', 'headline']
	return applyTemplateVariables(template, { headline: 'Launch day', accent: '#e0533d' }); // TemplateError on a bad value
}
// #endregion apply
