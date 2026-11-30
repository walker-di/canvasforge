// Barrel for the store module: immutable document store, undo/redo and editing commands (CF-102).
export {
	createStore,
	type CFDraft,
	type CFPatch,
	type DocumentStore,
	type HistoryEntry,
	type PatchSource,
	type StoreOptions,
	type TransactOptions
} from './store.js';
export { cloneNodeWithNewIds, createId } from './ids.js';
export { findLayer, findNode, findScene, iterateNodes, type NodeLocation } from './find.js';
export {
	CommandError,
	addLayer,
	addNode,
	addScene,
	bringForward,
	bringToFront,
	duplicateScene,
	groupNodes,
	moveLayer,
	moveNode,
	moveScene,
	removeKeyframe,
	removeLayer,
	removeNodes,
	removeScene,
	reorderNode,
	sendBackward,
	sendToBack,
	setKeyframe,
	setNodeProps,
	ungroup,
	updateLayer,
	updateScene,
	type AnimatableProperty,
	type CommandErrorCode,
	type NodeParent
} from './commands.js';
