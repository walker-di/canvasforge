import type { Node, Transition } from '@canvasforge/editor';

/** Every transition kind of the document schema (`Scene.transitionIn.kind`). */
export type TransitionKind = Transition['kind'];

/** Every node type of the document schema (`Node.type`). */
export type NodeKind = Node['type'];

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
	/** Export SVG button (active scene; shown only when the editor options carry an `svgExporter`). */
	exportSvg: string;
	/** Status after an SVG export that drew some elements as placeholders or skipped them. Placeholders: `{count}`, `{names}` (element names, comma separated). */
	exportSvgWarnings: string;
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
	/** `aria-label` of the stage (`role="group"`). Placeholder: `{scene}` (the active scene's name). */
	stage: string;
	/** `aria-label` of the focusable editing area laid over the canvas (keyboard editing starts here). */
	canvasArea: string;
	/** `aria-label` of the header's selection button group. */
	selectionActions: string;
	/** Group button (groups the selected elements; Ctrl/Cmd+G). */
	group: string;
	/** Ungroup button (ungroups the selected groups; Shift+Ctrl/Cmd+G). */
	ungroup: string;
	/** Use as mask button (the top-most selected shape masks the other selected elements; Ctrl+Alt+M / Cmd+Option+M). */
	useAsMask: string;
	/** Release mask button (removes the masks of the selected elements or of the elements a selected shape masks; Ctrl+Alt+M / Cmd+Option+M). */
	releaseMask: string;
	/** Delete button (removes the selected elements; Delete/Backspace). */
	deleteSelection: string;
	/** Toggle button (`aria-pressed`): moves and resizes on the stage snap to smart guides. */
	snapToGuides: string;
	/** Toggle button (`aria-pressed`): crop mode for the one selected image or video (CF-203; Enter on the stage, or double-click). */
	crop: string;
	/** Button: remove the crop of the selected image or video (the whole picture shows again). */
	resetCrop: string;
	/** Description of a disabled Crop button when the selected image or video's asset has no pixel size. */
	cropNeedsSize: string;
	/** Status line when crop mode starts. Placeholder: `{name}`. */
	cropStart: string;
	/** Status line when crop mode ends. Placeholder: `{name}`. */
	cropEnd: string;
	/** `aria-label` of the text toolbar (shown while a text element is selected or edited, CF-204). */
	textToolbar: string;
	/** Toggle button (`aria-pressed`, `mixed` when only part is bold): bold text (Ctrl/Cmd+B while editing). */
	bold: string;
	/** Toggle button: italic text (Ctrl/Cmd+I while editing). */
	italic: string;
	/** Toggle button: underlined text (Ctrl/Cmd+U while editing). */
	underline: string;
	/** Toggle button: strikethrough text. */
	strikethrough: string;
	/** Label of the font size field (px). */
	fontSize: string;
	/** Label of the text colour field. */
	textColor: string;
	/** Label of the highlight (text background) colour field. */
	backgroundColor: string;
	/** Toggle button (`aria-pressed`): highlight the text with the highlight colour, or remove the highlight. */
	highlight: string;
	/** Placeholder of a field whose value differs across the selected text. */
	mixed: string;
	/** Accessible name of a colour field whose value differs across the selected text. Placeholder: `{label}`. */
	mixedField: string;
	/** Accessible name of the highlight colour field when the text has no highlight. Placeholder: `{label}`. */
	noneField: string;
	/** Status line when inline text editing starts. Placeholder: `{name}`. */
	textEditStart: string;
	/** Status line when inline text editing ends. Placeholder: `{name}`. */
	textEditEnd: string;
	/** Accessible name of the inline text box of a text element without a name. */
	textEditor: string;
	/** Button: pick an SVG file to import (CF-206; also drop a file on the stage or paste SVG markup). */
	importSvg: string;
	/** Status after an import. Placeholder: `{name}`. */
	importedSvg: string;
	/** Status after an import from which unsafe or unsupported content was removed. Placeholder: `{name}`. */
	importedSvgCleaned: string;
	/** Status after a failed import, for an error without a message of its own. Placeholder: `{error}`. */
	importSvgFailed: string;
	/** Import error: the file or markup is empty. */
	svgErrorEmpty: string;
	/** Import error: the file is over the size limit. */
	svgErrorTooLarge: string;
	/** Import error: too many elements, nested too deep, or an attribute too long. */
	svgErrorTooComplex: string;
	/** Import error: the markup is not well-formed XML. */
	svgErrorMalformed: string;
	/** Import error: the file is not an SVG. */
	svgErrorNotSvg: string;
	/** Import error: the active scene has no visible, unlocked layer to import into. */
	svgErrorNoLayer: string;
	/** Status line when an SVG drop or paste arrives while another import is still running. */
	svgImportBusy: string;
	/** `aria-label` of the SVG recolour group (shown while one SVG element is selected). */
	svgColors: string;
	/** Accessible name of one recolour field. Placeholders: `{number}` (1-based), `{color}` (the original colour). */
	svgColor: string;
	/** Button: remove every recolour of the selected SVG element. */
	resetSvgColors: string;
	/** Status line when the selection becomes empty (announced, then shown until the next change). */
	selectionNone: string;
	/** Status line for one selected element. Placeholder: `{name}` (the element's name, or its type from {@link Messages.nodeTypes}). */
	selectionOne: string;
	/** Status line for several selected elements. Placeholder: `{count}`. */
	selectionMany: string;
	/** Name given to a group made with the Group button or Ctrl/Cmd+G. */
	groupName: string;
	/** Name of each node type, announced for an element without a name. */
	nodeTypes: Record<NodeKind, string>;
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

/** Partial overrides accepted by every component; `transitions` and `nodeTypes` are merged key by key. */
export type MessageOverrides = Partial<Omit<Messages, 'transitions' | 'nodeTypes'>> & {
	transitions?: Partial<Record<TransitionKind, string>>;
	nodeTypes?: Partial<Record<NodeKind, string>>;
};

/** English messages (the default). */
export const en: Messages = Object.freeze({
	untitled: 'Untitled',
	untitledScene: 'Scene {number}',
	toolbar: 'Document actions',
	undo: 'Undo',
	redo: 'Redo',
	exportPng: 'Export PNG',
	exportJson: 'Export JSON',
	exportSvg: 'Export SVG',
	exportSvgWarnings: 'SVG exported; {count} element(s) could not be drawn as in the editor: {names}',
	exporting: 'Exporting…',
	exportFailed: 'Export failed: {error}',
	loading: 'Loading the editor…',
	loadFailed: 'The editor could not start: {error}',
	replaceFailed: 'The new document could not be opened: {error}',
	stage: 'Canvas preview: {scene}',
	canvasArea: 'Canvas editing area. Arrow keys move the selection; Ctrl+A or Cmd+A selects all; Escape clears.',
	selectionActions: 'Selection actions',
	group: 'Group',
	ungroup: 'Ungroup',
	useAsMask: 'Use as mask',
	releaseMask: 'Release mask',
	deleteSelection: 'Delete selected',
	snapToGuides: 'Snap to guides',
	crop: 'Crop',
	resetCrop: 'Reset crop',
	cropNeedsSize: 'Cropping needs the image size (width and height) in its asset.',
	cropStart: 'Cropping {name}: drag to move the image in its frame, drag a corner to resize it, Enter or Escape when done',
	cropEnd: 'Finished cropping {name}.',
	textToolbar: 'Text formatting',
	bold: 'Bold',
	italic: 'Italic',
	underline: 'Underline',
	strikethrough: 'Strikethrough',
	fontSize: 'Size',
	textColor: 'Text colour',
	backgroundColor: 'Highlight colour',
	highlight: 'Highlight',
	mixed: 'Mixed',
	mixedField: '{label} (mixed)',
	noneField: '{label} (not applied)',
	textEditStart: 'Editing text in {name}. Escape or a click outside finishes; Ctrl or Cmd with B, I or U formats the selection; Alt+F10 moves to the formatting toolbar.',
	textEditEnd: 'Finished editing text in {name}.',
	textEditor: 'Text',
	importSvg: 'Import SVG',
	importedSvg: 'Imported {name}.',
	importedSvgCleaned: 'Imported {name}. Unsafe or unsupported content was removed.',
	importSvgFailed: 'The SVG could not be imported: {error}',
	svgErrorEmpty: 'The SVG could not be imported: the file is empty.',
	svgErrorTooLarge: 'The SVG could not be imported: the file is too large.',
	svgErrorTooComplex: 'The SVG could not be imported: it is too complex.',
	svgErrorMalformed: 'The SVG could not be imported: the file is damaged or not valid XML.',
	svgErrorNotSvg: 'The SVG could not be imported: the file is not an SVG.',
	svgErrorNoLayer: 'The SVG could not be imported: this scene has no visible, unlocked layer.',
	svgImportBusy: 'An SVG is still being imported. Try again when it is done.',
	svgColors: 'SVG colours',
	svgColor: 'Colour {number} ({color})',
	resetSvgColors: 'Reset colours',
	selectionNone: 'No elements selected',
	selectionOne: '1 element selected: {name}',
	selectionMany: '{count} elements selected',
	groupName: 'Group',
	nodeTypes: Object.freeze({
		group: 'group',
		shape: 'shape',
		path: 'path',
		text: 'text',
		image: 'image',
		svg: 'SVG',
		video: 'video',
		audio: 'audio',
		model3d: '3D model',
		procedural: 'procedural'
	}),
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
	exportSvg: 'SVG を書き出す',
	exportSvgWarnings: 'SVG を書き出しました。{count} 個の要素はエディターと同じには描けませんでした: {names}',
	exporting: '書き出し中…',
	exportFailed: '書き出しに失敗しました: {error}',
	loading: 'エディターを読み込んでいます…',
	loadFailed: 'エディターを起動できませんでした: {error}',
	replaceFailed: '新しいドキュメントを開けませんでした: {error}',
	stage: 'キャンバスのプレビュー: {scene}',
	canvasArea: 'キャンバスの編集エリア。矢印キーで選択範囲を移動、Ctrl+A または Cmd+A ですべて選択、Esc で選択を解除します。',
	selectionActions: '選択範囲の操作',
	group: 'グループ化',
	ungroup: 'グループ解除',
	useAsMask: 'マスクとして使用',
	releaseMask: 'マスクを解除',
	deleteSelection: '選択した要素を削除',
	snapToGuides: 'ガイドにスナップ',
	crop: 'トリミング',
	resetCrop: 'トリミングをリセット',
	cropNeedsSize: 'トリミングするには、アセットに画像のサイズ（幅と高さ）が必要です。',
	cropStart: '{name} をトリミング中: ドラッグで枠内の画像を移動、角をドラッグで拡大・縮小、Enter または Esc で終了',
	cropEnd: '{name} のトリミングを終了しました。',
	textToolbar: '文字の書式',
	bold: '太字',
	italic: '斜体',
	underline: '下線',
	strikethrough: '取り消し線',
	fontSize: 'サイズ',
	textColor: '文字の色',
	backgroundColor: 'マーカーの色',
	highlight: 'マーカー',
	mixed: '混在',
	mixedField: '{label}（混在）',
	noneField: '{label}（未適用）',
	textEditStart: '{name} のテキストを編集中: Esc または枠の外をクリックで終了、Ctrl または Cmd と B・I・U で選択範囲を太字・斜体・下線にします。Alt+F10 で書式ツールバーに移動します。',
	textEditEnd: '{name} のテキスト編集を終了しました。',
	textEditor: 'テキスト',
	importSvg: 'SVGを読み込む',
	importedSvg: '{name}を読み込みました。',
	importedSvgCleaned: '{name}を読み込みました。安全でない内容や未対応の内容は取り除きました。',
	importSvgFailed: 'SVGを読み込めませんでした: {error}',
	svgErrorEmpty: 'SVGを読み込めませんでした: ファイルが空です。',
	svgErrorTooLarge: 'SVGを読み込めませんでした: ファイルが大きすぎます。',
	svgErrorTooComplex: 'SVGを読み込めませんでした: 内容が複雑すぎます。',
	svgErrorMalformed: 'SVGを読み込めませんでした: ファイルが壊れているか、正しいXMLではありません。',
	svgErrorNotSvg: 'SVGを読み込めませんでした: SVGファイルではありません。',
	svgErrorNoLayer: 'SVGを読み込めませんでした: このシーンには表示中でロックされていないレイヤーがありません。',
	svgImportBusy: '別のSVGを読み込み中です。完了してからもう一度お試しください。',
	svgColors: 'SVGの色',
	svgColor: '色{number}（{color}）',
	resetSvgColors: '色をリセット',
	selectionNone: '要素が選択されていません',
	selectionOne: '1 個の要素を選択中: {name}',
	selectionMany: '{count} 個の要素を選択中',
	groupName: 'グループ',
	nodeTypes: Object.freeze({
		group: 'グループ',
		shape: '図形',
		path: 'パス',
		text: 'テキスト',
		image: '画像',
		svg: 'SVG',
		video: '動画',
		audio: '音声',
		model3d: '3D モデル',
		procedural: 'プロシージャル'
	}),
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
	exportSvg: 'Exportar SVG',
	exportSvgWarnings: 'SVG exportado; {count} elemento(s) não puderam ser desenhados como no editor: {names}',
	exporting: 'Exportando…',
	exportFailed: 'Falha ao exportar: {error}',
	loading: 'Carregando o editor…',
	loadFailed: 'Não foi possível iniciar o editor: {error}',
	replaceFailed: 'Não foi possível abrir o novo documento: {error}',
	stage: 'Prévia da tela: {scene}',
	canvasArea: 'Área de edição da tela. As setas movem a seleção; Ctrl+A ou Cmd+A seleciona tudo; Esc limpa a seleção.',
	selectionActions: 'Ações da seleção',
	group: 'Agrupar',
	ungroup: 'Desagrupar',
	useAsMask: 'Usar como máscara',
	releaseMask: 'Liberar máscara',
	deleteSelection: 'Excluir seleção',
	snapToGuides: 'Ajustar às guias',
	crop: 'Recortar',
	resetCrop: 'Remover recorte',
	cropNeedsSize: 'Para recortar, o recurso da imagem precisa informar o tamanho (largura e altura).',
	cropStart: 'Recortando {name}: arraste para mover a imagem dentro do quadro, arraste um canto para redimensioná-la, Enter ou Esc para concluir',
	cropEnd: 'Recorte de {name} concluído.',
	textToolbar: 'Formatação do texto',
	bold: 'Negrito',
	italic: 'Itálico',
	underline: 'Sublinhado',
	strikethrough: 'Tachado',
	fontSize: 'Tamanho',
	textColor: 'Cor do texto',
	backgroundColor: 'Cor do realce',
	highlight: 'Realce',
	mixed: 'Vários',
	mixedField: '{label} (vários valores)',
	noneField: '{label} (não aplicado)',
	textEditStart: 'Editando o texto de {name}: Esc ou um clique fora conclui; Ctrl ou Cmd com B, I ou U formata a seleção; Alt+F10 leva à barra de formatação.',
	textEditEnd: 'Edição do texto de {name} concluída.',
	textEditor: 'Texto',
	importSvg: 'Importar SVG',
	importedSvg: '{name} importado.',
	importedSvgCleaned: '{name} importado. Conteúdo inseguro ou não suportado foi removido.',
	importSvgFailed: 'Não foi possível importar o SVG: {error}',
	svgErrorEmpty: 'Não foi possível importar o SVG: o arquivo está vazio.',
	svgErrorTooLarge: 'Não foi possível importar o SVG: o arquivo é grande demais.',
	svgErrorTooComplex: 'Não foi possível importar o SVG: ele é complexo demais.',
	svgErrorMalformed: 'Não foi possível importar o SVG: o arquivo está danificado ou não é um XML válido.',
	svgErrorNotSvg: 'Não foi possível importar o SVG: o arquivo não é um SVG.',
	svgErrorNoLayer: 'Não foi possível importar o SVG: esta cena não tem uma camada visível e desbloqueada.',
	svgImportBusy: 'Um SVG ainda está sendo importado. Tente de novo quando terminar.',
	svgColors: 'Cores do SVG',
	svgColor: 'Cor {number} ({color})',
	resetSvgColors: 'Redefinir cores',
	selectionNone: 'Nenhum elemento selecionado',
	selectionOne: '1 elemento selecionado: {name}',
	selectionMany: '{count} elementos selecionados',
	groupName: 'Grupo',
	nodeTypes: Object.freeze({
		group: 'grupo',
		shape: 'forma',
		path: 'caminho',
		text: 'texto',
		image: 'imagem',
		svg: 'SVG',
		video: 'vídeo',
		audio: 'áudio',
		model3d: 'modelo 3D',
		procedural: 'procedural'
	}),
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
 * and `nodeTypes` are merged key by key; `undefined` values are ignored.
 */
export function resolveMessages(overrides?: MessageOverrides, base: Messages = en): Messages {
	if (!overrides) return base;
	const merged: Record<string, unknown> = { ...base };
	for (const [key, value] of Object.entries(overrides)) {
		if (key !== 'transitions' && key !== 'nodeTypes' && typeof value === 'string') merged[key] = value;
	}
	const nested = (from: Readonly<Record<string, string>>, over: Readonly<Record<string, string | undefined>> | undefined): Record<string, string> => {
		const out: Record<string, string> = { ...from };
		for (const [key, label] of Object.entries(over ?? {})) {
			if (typeof label === 'string') out[key] = label;
		}
		return out;
	};
	merged.transitions = nested(base.transitions, overrides.transitions);
	merged.nodeTypes = nested(base.nodeTypes, overrides.nodeTypes);
	return merged as unknown as Messages;
}

/**
 * Fill `{name}` placeholders of `template` from `values`. Unknown placeholders
 * are left as written, so a missing value is visible rather than silently empty.
 */
export function formatMessage(template: string, values: Readonly<Record<string, string | number>>): string {
	return template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}
