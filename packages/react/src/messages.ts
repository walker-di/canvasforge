/** The strings `<CanvasForgeStage>` shows or announces. `{name}` placeholders are filled by {@link formatMessage}. */
export interface ReactMessages {
	/** Accessible name of the stage group; `{scene}` is the active scene's name. */
	stage: string;
	/** Name of a scene without one; `{number}` is its 1-based position. */
	untitledScene: string;
	/** Status while the editor module loads and the editor starts. */
	loading: string;
	/** Status when the editor could not start; `{error}` is the error's message. */
	loadFailed: string;
}

/** Message overrides: any subset of {@link ReactMessages}. */
export type ReactMessageOverrides = Partial<ReactMessages>;

/** English (default). The same wording as `@canvasforge/svelte`. */
export const en: ReactMessages = Object.freeze({
	stage: 'Canvas preview: {scene}',
	untitledScene: 'Scene {number}',
	loading: 'Loading the editor…',
	loadFailed: 'The editor could not start: {error}'
});

/** Japanese. */
export const ja: ReactMessages = Object.freeze({
	stage: 'キャンバスのプレビュー: {scene}',
	untitledScene: 'シーン {number}',
	loading: 'エディターを読み込んでいます…',
	loadFailed: 'エディターを起動できませんでした: {error}'
});

/** Brazilian Portuguese. */
export const ptBR: ReactMessages = Object.freeze({
	stage: 'Prévia da tela: {scene}',
	untitledScene: 'Cena {number}',
	loading: 'Carregando o editor…',
	loadFailed: 'Não foi possível iniciar o editor: {error}'
});

/** {@link en} with `overrides` applied (an `undefined` value keeps the English string). */
export function resolveMessages(overrides?: ReactMessageOverrides): ReactMessages {
	if (!overrides) return en;
	const out: ReactMessages = { ...en };
	for (const key of Object.keys(en) as (keyof ReactMessages)[]) {
		const value = overrides[key];
		if (typeof value === 'string') out[key] = value;
	}
	return out;
}

/** Replace `{name}` placeholders with `values[name]`; unknown placeholders stay as written. */
export function formatMessage(template: string, values: Readonly<Record<string, string | number>>): string {
	return template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}
