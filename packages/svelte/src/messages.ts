import type { Transition } from '@canvasforge/editor';

/** Every transition kind of the document schema (`Scene.transitionIn.kind`). */
export type TransitionKind = Transition['kind'];

/**
 * Every user-visible string and `aria-label` of the components. Strings may
 * contain `{name}` placeholders, filled by {@link formatMessage}.
 */
export interface Messages {
	/** Studio title when the document has none. */
	untitled: string;
	/** Name shown for a scene whose name is empty. Placeholder: `{number}` (1-based). */
	untitledScene: string;
	/** `aria-label` of the Studio header's button group. */
	toolbar: string;
	/** Undo button. */
	undo: string;
	/** Redo button. */
	redo: string;
	/** Export PNG button (active scene, scene size). */
	exportPng: string;
	/** Export JSON button (downloads the document). */
	exportJson: string;
	/** Status while an export runs. */
	exporting: string;
	/** Status after a failed export. Placeholder: `{error}`. */
	exportFailed: string;
	/** Status while the editor starts. */
	loading: string;
	/** Alert when the editor cannot start. Placeholder: `{error}`. */
	loadFailed: string;
	/** Status when a new `document` prop cannot replace the editor's document. Placeholder: `{error}`. */
	replaceFailed: string;
	/** `aria-label` of the stage (`role="img"`). Placeholder: `{scene}` (the active scene's name). */
	stage: string;
	/** `aria-label` of the playback bar. */
	playback: string;
	/** Play button (`aria-label` and visible text). */
	play: string;
	/** Pause button (`aria-label` and visible text). */
	pause: string;
	/** `aria-label` of the playhead slider. */
	seek: string;
	/** Spoken value of the playhead slider and title of the timecode. Placeholders: `{current}`, `{total}`. */
	timecode: string;
	/** `aria-label` of the scene list. */
	scenes: string;
	/** `aria-label` of the scene-strip button group. */
	sceneActions: string;
	/** `aria-label` of one scene in the strip. Placeholders: `{number}`, `{name}`, `{duration}`, `{transition}`. */
	sceneItem: string;
	/** Add scene button. */
	addScene: string;
	/** Duplicate scene button. */
	duplicateScene: string;
	/** Delete scene button (disabled on the last scene). */
	deleteScene: string;
	/** Move the active scene one place left. */
	moveSceneLeft: string;
	/** Move the active scene one place right. */
	moveSceneRight: string;
	/** Name of each transition kind, shown in the scene strip. A first scene without `transitionIn` shows `cut`. */
	transitions: Record<TransitionKind, string>;
}

/** Partial overrides accepted by every component; `transitions` is merged key by key. */
export type MessageOverrides = Partial<Omit<Messages, 'transitions'>> & { transitions?: Partial<Record<TransitionKind, string>> };

/** English messages (the default). */
export const en: Messages = Object.freeze({
	untitled: 'Untitled',
	untitledScene: 'Scene {number}',
	toolbar: 'Document actions',
	undo: 'Undo',
	redo: 'Redo',
	exportPng: 'Export PNG',
	exportJson: 'Export JSON',
	exporting: 'Exporting…',
	exportFailed: 'Export failed: {error}',
	loading: 'Loading the editor…',
	loadFailed: 'The editor could not start: {error}',
	replaceFailed: 'The new document could not be opened: {error}',
	stage: 'Canvas preview: {scene}',
	playback: 'Playback',
	play: 'Play',
	pause: 'Pause',
	seek: 'Playhead',
	timecode: '{current} of {total}',
	scenes: 'Scenes',
	sceneActions: 'Scene actions',
	sceneItem: 'Scene {number}: {name}, {duration}, {transition}',
	addScene: 'Add scene',
	duplicateScene: 'Duplicate',
	deleteScene: 'Delete',
	moveSceneLeft: 'Move scene left',
	moveSceneRight: 'Move scene right',
	transitions: Object.freeze({
		cut: 'Cut',
		crossfade: 'Crossfade',
		zoom: 'Zoom',
		iris: 'Iris',
		glitch: 'Glitch',
		cube3d: 'Cube',
		flip3d: 'Flip',
		door3d: 'Door',
		fade_color: 'Fade through colour',
		slide: 'Slide',
		wipe: 'Wipe'
	})
});

/** Japanese messages. */
export const ja: Messages = Object.freeze({
	untitled: '無題',
	untitledScene: 'シーン {number}',
	toolbar: 'ドキュメント操作',
	undo: '元に戻す',
	redo: 'やり直す',
	exportPng: 'PNG を書き出す',
	exportJson: 'JSON を書き出す',
	exporting: '書き出し中…',
	exportFailed: '書き出しに失敗しました: {error}',
	loading: 'エディターを読み込んでいます…',
	loadFailed: 'エディターを起動できませんでした: {error}',
	replaceFailed: '新しいドキュメントを開けませんでした: {error}',
	stage: 'キャンバスのプレビュー: {scene}',
	playback: '再生',
	play: '再生',
	pause: '一時停止',
	seek: '再生位置',
	timecode: '{current} / {total}',
	scenes: 'シーン',
	sceneActions: 'シーンの操作',
	sceneItem: 'シーン {number}: {name}、{duration}、{transition}',
	addScene: 'シーンを追加',
	duplicateScene: '複製',
	deleteScene: '削除',
	moveSceneLeft: 'シーンを左へ移動',
	moveSceneRight: 'シーンを右へ移動',
	transitions: Object.freeze({
		cut: 'カット',
		crossfade: 'クロスフェード',
		zoom: 'ズーム',
		iris: 'アイリス',
		glitch: 'グリッチ',
		cube3d: 'キューブ',
		flip3d: 'フリップ',
		door3d: 'ドア',
		fade_color: '色を経由してフェード',
		slide: 'スライド',
		wipe: 'ワイプ'
	})
});

/** Brazilian Portuguese messages. */
export const ptBR: Messages = Object.freeze({
	untitled: 'Sem título',
	untitledScene: 'Cena {number}',
	toolbar: 'Ações do documento',
	undo: 'Desfazer',
	redo: 'Refazer',
	exportPng: 'Exportar PNG',
	exportJson: 'Exportar JSON',
	exporting: 'Exportando…',
	exportFailed: 'Falha ao exportar: {error}',
	loading: 'Carregando o editor…',
	loadFailed: 'Não foi possível iniciar o editor: {error}',
	replaceFailed: 'Não foi possível abrir o novo documento: {error}',
	stage: 'Prévia da tela: {scene}',
	playback: 'Reprodução',
	play: 'Reproduzir',
	pause: 'Pausar',
	seek: 'Posição de reprodução',
	timecode: '{current} de {total}',
	scenes: 'Cenas',
	sceneActions: 'Ações da cena',
	sceneItem: 'Cena {number}: {name}, {duration}, {transition}',
	addScene: 'Adicionar cena',
	duplicateScene: 'Duplicar',
	deleteScene: 'Excluir',
	moveSceneLeft: 'Mover cena para a esquerda',
	moveSceneRight: 'Mover cena para a direita',
	transitions: Object.freeze({
		cut: 'Corte',
		crossfade: 'Fusão',
		zoom: 'Zoom',
		iris: 'Íris',
		glitch: 'Glitch',
		cube3d: 'Cubo',
		flip3d: 'Giro',
		door3d: 'Porta',
		fade_color: 'Fade por cor',
		slide: 'Deslizar',
		wipe: 'Cortina'
	})
});

/** The shipped dictionaries by BCP 47 tag. */
export const locales: Readonly<Record<'en' | 'ja' | 'pt-BR', Messages>> = Object.freeze({ en, ja, 'pt-BR': ptBR });

/**
 * Merge overrides onto a base dictionary (default {@link en}). `transitions`
 * is merged key by key; `undefined` values are ignored.
 */
export function resolveMessages(overrides?: MessageOverrides, base: Messages = en): Messages {
	if (!overrides) return base;
	const merged: Record<string, unknown> = { ...base };
	for (const [key, value] of Object.entries(overrides)) {
		if (key !== 'transitions' && typeof value === 'string') merged[key] = value;
	}
	const transitions: Record<string, string> = { ...base.transitions };
	for (const [kind, label] of Object.entries(overrides.transitions ?? {})) {
		if (typeof label === 'string') transitions[kind] = label;
	}
	merged.transitions = transitions;
	return merged as unknown as Messages;
}

/**
 * Fill `{name}` placeholders of `template` from `values`. Unknown placeholders
 * are left as written, so a missing value is visible rather than silently empty.
 */
export function formatMessage(template: string, values: Readonly<Record<string, string | number>>): string {
	return template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}
