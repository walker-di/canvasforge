<!--
@component
Templates panel (CF-209): the document's template variables.

- Declared variables, each with its type, how often it is used and its
  default: a text field (text), a colour field (colour) or a choice of the
  document's image assets plus an upload (image). Rename (rewrites every use
  in one undo step), Remove (an unused variable at once; a used one asks
  first and then writes its default into every use).
- Names used in `{{name}}` placeholders, image refs or colour bindings but not
  declared, each with a one-click Declare (type from its uses).
- Add variable: name and type, validated as you type (`aria-invalid` and an
  error linked with `aria-errormessage`); focus stays in the name field.
- Preview with values: draws the stage with per-variable preview values
  (`editor.setTemplatePreview`); the document and the history are unchanged.
- Insert placeholder: while a text is edited inline, inserts `{{name}}` at the
  caret (the buttons keep the session open); with one text element selected
  and no inline session, appends it to that text. Keyboard users insert at the
  caret from `<Studio>`'s text toolbar (Alt+F10 from the text box), which has
  the same names in a Placeholder select and an Insert placeholder button.
- Colour defaults and preview values have an opacity field next to the
  colour picker, so `#rrggbbaa` values can be made and are kept when the
  picker changes the colour.

Binding an image element or a colour slot to a variable is done in the
Inspector, next to the fill, stroke, text colour and image fields.

Use it inside `<Studio>` or `<EditorProvider>` (or pass `editor`).
-->
<script lang="ts">
	import {
		VARIABLE_TYPES,
		colorAlpha,
		defaultVariableValue,
		findNode,
		imageAssets,
		placeholderVariableNames,
		templatePlaceholder,
		templateVariableRows,
		variableNameIssue,
		variableValueIssue,
		withAlpha,
		type Editor,
		type TemplateValues,
		type TemplateVariableRow,
		type VariableType
	} from '@canvasforge/editor';
	import { tick, untrack } from 'svelte';
	import ColorField from './ColorField.svelte';
	import NumberField from './NumberField.svelte';
	import { useEditor } from './context.js';
	import { insertErrorText } from './import-errors.js';
	import { formatMessage, resolveMessages, type MessageOverrides } from './messages.js';

	interface Props {
		/** The editor; default the one from `useEditor()`. */
		editor?: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the panel title (1-6); the undeclared list's title is one level lower. Default 3. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
	}

	const { editor: editorProp, messages, headingLevel = 3 }: Props = $props();
	const contextEditor = untrack(() => editorProp) === undefined ? useEditor() : undefined;
	const editor = $derived(editorProp ?? contextEditor!);

	const m = $derived(resolveMessages(messages));
	const level = $derived(Math.min(6, Math.max(1, Math.round(headingLevel) || 3)));
	const headingTag = $derived(`h${level}`);
	const subTag = $derived(`h${Math.min(6, level + 1)}`);
	const uid = $props.id();

	const document = $derived($editor.document);
	const playing = $derived($editor.playing);
	const preview = $derived($editor.templatePreview);
	const textEditing = $derived($editor.textEditing);
	const rows = $derived(templateVariableRows(document));
	const declared = $derived(rows.filter((row) => row.def !== undefined));
	const undeclared = $derived(rows.filter((row) => row.def === undefined));
	const images = $derived(imageAssets(document));
	/** Names a placeholder can take: text variables and undeclared names. */
	const placeholderNames = $derived(placeholderVariableNames(document));
	/** The text element a placeholder goes into without an inline session: exactly one selected text. */
	const selectedText = $derived.by(() => {
		const selection = $editor.selection;
		if (selection.length !== 1) return undefined;
		const node = findNode(document, selection[0]!)?.node;
		return node?.type === 'text' && !node.locked ? node : undefined;
	});
	const canInsert = $derived(!playing && (textEditing !== null || selectedText !== undefined));

	let status = $state('');
	let newName = $state('');
	let newType: VariableType = $state('text');
	let newNameTouched = $state(false);
	let renaming: string | null = $state(null);
	let renameValue = $state('');
	let confirmRemove: string | null = $state(null);
	/** Draft text of a text default or preview value that failed validation, keyed by field id. */
	let drafts: Record<string, string> = $state({});
	let nameInput: HTMLInputElement | undefined = $state();
	let root: HTMLElement | undefined = $state();
	let uploadFor: string | null = null;
	let fileInput: HTMLInputElement | undefined = $state();
	let editorGeneration = 0;

	$effect.pre(() => {
		void editor;
		untrack(() => {
			editorGeneration++;
			status = '';
			newName = '';
			newType = 'text';
			newNameTouched = false;
			renaming = null;
			renameValue = '';
			confirmRemove = null;
			drafts = {};
			uploadFor = null;
		});
	});

	function errorText(error: unknown): string {
		return formatMessage(m.editFailed, { error: error instanceof Error ? error.message : String(error) });
	}

	function run(action: () => void, done?: string): boolean {
		try {
			action();
			status = done ?? '';
			return true;
		} catch (error) {
			status = errorText(error);
			return false;
		}
	}

	/** Why `name` cannot be a new name (`except`: the variable being renamed). */
	function nameError(name: string, except?: string): string | undefined {
		if (name.length === 0) return m.variableNameRequired;
		if (variableNameIssue(name) !== undefined) return m.invalidVariableName;
		if (name !== except && rows.some((row) => row.name === name)) return formatMessage(m.variableNameTaken, { name });
		return undefined;
	}

	const newNameError = $derived(newNameTouched ? nameError(newName.trim()) : undefined);
	const renameError = $derived(renaming === null ? undefined : nameError(renameValue.trim(), renaming));

	function add(event: SubmitEvent): void {
		event.preventDefault();
		newNameTouched = true;
		const name = newName.trim();
		if (nameError(name) !== undefined) {
			nameInput?.focus();
			return;
		}
		const ok = run(() => editor.commands.defineVariable(name, { type: newType, default: defaultVariableValue(editor.getState().document, newType, name) }), formatMessage(m.variableAdded, { name }));
		if (ok) {
			newName = '';
			newNameTouched = false;
		}
		nameInput?.focus();
	}

	function declare(row: TemplateVariableRow): void {
		run(
			() => editor.commands.defineVariable(row.name, { type: row.suggestedType, default: defaultVariableValue(editor.getState().document, row.suggestedType, row.name) }),
			formatMessage(m.variableAdded, { name: row.name })
		);
		void tick().then(() => focusRow(row.name, '[data-cf-variable-default]'));
	}

	function focusRow(name: string, selector: string): void {
		const item = [...(root?.querySelectorAll<HTMLElement>('[data-cf-variable]') ?? [])].find((element) => element.dataset['cfVariable'] === name);
		item?.querySelector<HTMLElement>(selector)?.focus();
	}

	function startRename(name: string): void {
		renaming = name;
		renameValue = name;
		confirmRemove = null;
		void tick().then(() => root?.querySelector<HTMLInputElement>('[data-cf-variable-rename-input]')?.select());
	}

	function commitRename(event: SubmitEvent): void {
		event.preventDefault();
		const from = renaming;
		if (from === null) return;
		const to = renameValue.trim();
		if (to === from) {
			cancelRename();
			return;
		}
		if (nameError(to, from) !== undefined) return;
		if (run(() => editor.commands.renameVariable(from, to), formatMessage(m.variableRenamed, { from, to }))) {
			delete drafts[`default:${from}`];
			delete drafts[`preview:${from}`];
			renaming = null;
			void tick().then(() => focusRow(to, '[data-cf-variable-rename]'));
		}
	}

	function cancelRename(): void {
		const name = renaming;
		renaming = null;
		if (name !== null) void tick().then(() => focusRow(name, '[data-cf-variable-rename]'));
	}

	/** After a row disappears: the next row's Remove button, else the previous one, else the name field. */
	async function focusAfterRemove(index: number): Promise<void> {
		await tick();
		const buttons = [...(root?.querySelectorAll<HTMLElement>('[data-cf-variable-remove]') ?? [])];
		(buttons[index] ?? buttons[index - 1] ?? nameInput)?.focus();
	}

	function remove(row: TemplateVariableRow, index: number, inline = false): void {
		if (row.useCount > 0 && !inline) {
			confirmRemove = row.name;
			renaming = null;
			void tick().then(() => focusRow(row.name, '[data-cf-variable-remove-inline]'));
			return;
		}
		if (run(() => editor.commands.removeVariable(row.name, { inline }), formatMessage(m.variableRemoved, { name: row.name }))) {
			delete drafts[`default:${row.name}`];
			delete drafts[`preview:${row.name}`];
			confirmRemove = null;
			void focusAfterRemove(index);
		}
	}

	function cancelRemove(name: string): void {
		confirmRemove = null;
		void tick().then(() => focusRow(name, '[data-cf-variable-remove]'));
	}

	function setDefault(name: string, value: string): void {
		run(() => editor.commands.updateVariable(name, { default: value }));
	}

	function setPreviewOn(on: boolean): void {
		editor.setTemplatePreview(on ? (preview ?? {}) : null);
	}

	function setPreviewValue(name: string, value: string | undefined): void {
		const current: Record<string, string> = { ...(editor.getState().templatePreview ?? {}) };
		if (value === undefined) delete current[name];
		else current[name] = value;
		editor.setTemplatePreview(current as TemplateValues);
	}

	/** Commit a text value when it is valid; otherwise keep it as an invalid draft. */
	function commitText(key: string, value: string, commit: (value: string) => void): void {
		if (variableValueIssue(document, 'text', value) !== undefined) {
			drafts[key] = value;
			return;
		}
		delete drafts[key];
		commit(value);
	}

	function pickUpload(name: string): void {
		uploadFor = name;
		fileInput?.click();
	}

	async function onUpload(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		const name = uploadFor;
		uploadFor = null;
		if (!file || name === null) return;
		const target = editor;
		const gen = editorGeneration;
		try {
			await target.setImageVariableFile(name, file);
			if (gen === editorGeneration) status = '';
		} catch (error) {
			if (gen === editorGeneration) status = insertErrorText(error, m);
		}
	}

	function insert(name: string): void {
		if (textEditing !== null) {
			editor.insertTemplatePlaceholder(name);
			return;
		}
		const target = selectedText;
		if (target) run(() => editor.commands.insertPlaceholder(target.id, name));
	}
</script>

{#snippet valueEditor(key: string, label: string, type: VariableType, value: string, commit: (value: string) => void, isPreview: boolean, allowNoImage: boolean = true)}
	{#if type === 'color'}
		<!-- The picker gives #rrggbb only: it keeps the value's alpha, which the opacity field sets (#rrggbbaa). -->
		<span class="cf-templates__field" data-cf-variable-default={isPreview ? undefined : ''}>
			<ColorField {label} {value} mixedLabel={label} disabled={playing} oninput={(color) => commit(withAlpha(color, colorAlpha(value)))} />
		</span>
		{@const opacityLabel = formatMessage(m.variableOpacity, { label })}
		<NumberField
			label={opacityLabel}
			value={colorAlpha(value)}
			min={0}
			max={1}
			step={0.01}
			display={100}
			disabled={playing}
			mixedText={m.mixed}
			invalidText={formatMessage(m.invalidNumber, { label: opacityLabel })}
			oncommit={(alpha) => commit(withAlpha(value, alpha))}
		/>
	{:else if type === 'image'}
		<div class="cf-templates__field">
			<label class="cf-templates__label" for="{uid}-{key}">{label}</label>
			<select
				id="{uid}-{key}"
				class="cf-templates__input"
				disabled={playing}
				data-cf-variable-default={isPreview ? undefined : ''}
				value={value}
				onchange={(event) => commit((event.currentTarget as HTMLSelectElement).value)}
			>
				<!-- "No image" only while no element shows the variable (core refuses it for a used one). -->
				{#if isPreview}<option value="">{m.previewUseDefault}</option>{:else if allowNoImage || value === ''}<option value="">{m.noImageOption}</option>{/if}
				{#each images as asset (asset.id)}<option value={asset.id}>{asset.id}</option>{/each}
			</select>
		</div>
	{:else}
		{@const draft = drafts[key]}
		{@const invalid = draft !== undefined}
		<!-- A preview value applies while typing (it is not in the history); a default commits on change, so typing is one undo step. -->

		<div class="cf-templates__field">
			<label class="cf-templates__label" for="{uid}-{key}">{label}</label>
			<input
				id="{uid}-{key}"
				type="text"
				class="cf-templates__input"
				value={draft ?? value}
				disabled={playing}
				data-cf-variable-default={isPreview ? undefined : ''}
				aria-invalid={invalid ? 'true' : undefined}
				aria-errormessage={invalid ? `${uid}-${key}-error` : undefined}
				oninput={isPreview ? (event) => commitText(key, (event.currentTarget as HTMLInputElement).value, commit) : undefined}
				onchange={(event) => commitText(key, (event.currentTarget as HTMLInputElement).value, commit)}
			/>
			{#if invalid}<span id="{uid}-{key}-error" class="cf-templates__error">{m.invalidTextValue}</span>{/if}
		</div>
	{/if}
{/snippet}

<section class="cf-templates" aria-labelledby="{uid}-title" data-cf-templates="" bind:this={root}>
	<svelte:element this={headingTag} id="{uid}-title" class="cf-templates__title">{m.templatesPanel}</svelte:element>
	<p class="cf-templates__hint">{m.templatesHint}</p>

	<label class="cf-templates__check">
		<input type="checkbox" checked={preview !== null} data-cf-template-preview="" onchange={(event) => setPreviewOn((event.currentTarget as HTMLInputElement).checked)} />
		<span>{m.previewToggle}</span>
	</label>

	{#if rows.length === 0}
		<p class="cf-templates__hint" data-cf-templates-empty="">{formatMessage(m.noVariables, { example: templatePlaceholder('name') })}</p>
	{/if}

	{#if declared.length > 0}
		<ul class="cf-templates__list">
			{#each declared as row, index (row.name)}
				{@const def = row.def!}
				<li class="cf-templates__item" data-cf-variable={row.name} data-cf-variable-type={def.type}>
					<div class="cf-templates__head">
						<code class="cf-templates__name">{row.name}</code>
						<span class="cf-templates__meta">{m.variableTypes[def.type]} · {formatMessage(m.variableUses, { count: row.useCount })}</span>
					</div>
					{@render valueEditor(`default:${row.name}`, formatMessage(m.variableDefault, { name: row.name }), def.type, def.default, (value) => setDefault(row.name, value), false, row.uses.image === 0)}
					{#if def.type === 'image'}
						<button type="button" class="cf-templates__button" aria-label={formatMessage(m.uploadImageLabel, { name: row.name })} disabled={playing} data-cf-variable-upload="" onclick={() => pickUpload(row.name)}>{m.uploadImage}</button>
					{/if}
					{#if preview !== null}
						{@const previewValue = Object.hasOwn(preview, row.name) ? preview[row.name]! : def.type === 'image' ? '' : def.default}
						{@render valueEditor(`preview:${row.name}`, formatMessage(m.previewValue, { name: row.name }), def.type, previewValue, (value) => setPreviewValue(row.name, def.type === 'image' && value === '' ? undefined : value), true)}
					{/if}
					{#if renaming === row.name}
						<form class="cf-templates__rename" onsubmit={commitRename}>
							<div class="cf-templates__field">
								<label class="cf-templates__label" for="{uid}-rename">{formatMessage(m.variableRename, { name: row.name })}</label>
								<input
									id="{uid}-rename"
									type="text"
									class="cf-templates__input"
									bind:value={renameValue}
									data-cf-variable-rename-input=""
									autocomplete="off"
									spellcheck="false"
									aria-invalid={renameError ? 'true' : undefined}
									aria-errormessage={renameError ? `${uid}-rename-error` : undefined}
									onkeydown={(event) => {
										if (event.key === 'Escape') {
											event.preventDefault();
											cancelRename();
										}
									}}
								/>
								{#if renameError}<span id="{uid}-rename-error" class="cf-templates__error">{renameError}</span>{/if}
							</div>
							<div class="cf-templates__actions">
								<button type="submit" class="cf-templates__button" disabled={renameError !== undefined}>{m.renameShort}</button>
								<button type="button" class="cf-templates__button" onclick={cancelRename}>{m.cancel}</button>
							</div>
						</form>
					{:else if confirmRemove === row.name}
						<div class="cf-templates__confirm" role="group" aria-labelledby="{uid}-confirm">
							<p id="{uid}-confirm" class="cf-templates__hint">{formatMessage(m.variableInUse, { name: row.name, count: row.useCount })}</p>
							<div class="cf-templates__actions">
								<button type="button" class="cf-templates__button cf-templates__button--danger" aria-label={formatMessage(m.removeVariableInline, { name: row.name })} data-cf-variable-remove-inline="" onclick={() => remove(row, index, true)}>{m.removeInlineShort}</button>
								<button type="button" class="cf-templates__button" onclick={() => cancelRemove(row.name)}>{m.cancel}</button>
							</div>
						</div>
					{:else}
						<div class="cf-templates__actions">
							<button type="button" class="cf-templates__button" aria-label={formatMessage(m.renameVariable, { name: row.name })} disabled={playing} data-cf-variable-rename="" onclick={() => startRename(row.name)}>{m.renameShort}</button>
							<button type="button" class="cf-templates__button" aria-label={formatMessage(m.removeVariable, { name: row.name })} disabled={playing} data-cf-variable-remove="" onclick={() => remove(row, index)}>{m.removeShort}</button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if undeclared.length > 0}
		<svelte:element this={subTag} id="{uid}-undeclared" class="cf-templates__subtitle">{m.undeclaredHeading}</svelte:element>
		<ul class="cf-templates__list" aria-labelledby="{uid}-undeclared">
			{#each undeclared as row (row.name)}
				<li class="cf-templates__item cf-templates__item--undeclared" data-cf-undeclared={row.name}>
					<div class="cf-templates__head">
						<code class="cf-templates__name">{row.name}</code>
						<span class="cf-templates__meta">{m.variableTypes[row.suggestedType]} · {formatMessage(m.variableUses, { count: row.useCount })}</span>
					</div>
					<button type="button" class="cf-templates__button" aria-label={formatMessage(m.declareVariable, { name: row.name })} disabled={playing} data-cf-declare="" onclick={() => declare(row)}>{m.declareShort}</button>
				</li>
			{/each}
		</ul>
	{/if}

	<form class="cf-templates__add" onsubmit={add} novalidate>
		<div class="cf-templates__field">
			<label class="cf-templates__label" for="{uid}-new-name">{m.variableNameField}</label>
			<input
				id="{uid}-new-name"
				bind:this={nameInput}
				type="text"
				class="cf-templates__input"
				bind:value={newName}
				autocomplete="off"
				spellcheck="false"
				data-cf-new-variable-name=""
				disabled={playing}
				aria-invalid={newNameError ? 'true' : undefined}
				aria-errormessage={newNameError ? `${uid}-new-name-error` : undefined}
				oninput={() => (newNameTouched = newName.length > 0)}
			/>
			{#if newNameError}<span id="{uid}-new-name-error" class="cf-templates__error">{newNameError}</span>{/if}
		</div>
		<div class="cf-templates__field">
			<label class="cf-templates__label" for="{uid}-new-type">{m.variableTypeField}</label>
			<select id="{uid}-new-type" class="cf-templates__input" bind:value={newType} disabled={playing} data-cf-new-variable-type="">
				{#each VARIABLE_TYPES as type (type)}<option value={type}>{m.variableTypes[type]}</option>{/each}
			</select>
		</div>
		<button type="submit" class="cf-templates__button" disabled={playing} data-cf-add-variable="">{m.addVariable}</button>
	</form>

	{#if placeholderNames.length > 0}
		<!-- The text-toolbar attribute keeps an inline text session open while these buttons take focus (CF-204). -->
		<div class="cf-templates__insert" role="group" aria-labelledby="{uid}-insert" data-cf-text-toolbar="">
			<span id="{uid}-insert" class="cf-templates__label">{m.insertPlaceholderGroup}</span>
			<div class="cf-templates__actions">
				{#each placeholderNames as name (name)}
					{@const placeholder = templatePlaceholder(name)}
					<button
						type="button"
						class="cf-templates__button cf-templates__chip"
						aria-label={formatMessage(m.insertPlaceholder, { placeholder })}
						aria-describedby={canInsert ? undefined : `${uid}-insert-hint`}
						disabled={!canInsert}
						data-cf-insert-placeholder={name}
						onmousedown={(event) => event.preventDefault()}
						onclick={() => insert(name)}>{placeholder}</button
					>
				{/each}
			</div>
			{#if !canInsert}<span id="{uid}-insert-hint" class="cf-templates__hint">{m.insertPlaceholderHint}</span>{/if}
		</div>
	{/if}

	<input bind:this={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" class="cf-templates__hidden" tabindex="-1" aria-hidden="true" data-cf-variable-file="" onchange={onUpload} />
	<p class="cf-templates__status" role="status">{status}</p>
</section>

<style>
	.cf-templates {
		display: grid;
		gap: 8px;
		min-width: 0;
		color: var(--cf-ink, #1b1d22);
	}

	.cf-templates__title,
	.cf-templates__subtitle {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--cf-muted, #575d6b);
	}

	.cf-templates__subtitle {
		font-size: 0.75rem;
	}

	.cf-templates__hint,
	.cf-templates__status {
		margin: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-templates__status {
		min-height: 1.2em;
	}

	.cf-templates__check {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.8125rem;
	}

	.cf-templates__list {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.cf-templates__item {
		display: grid;
		gap: 6px;
		padding: 8px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
		background: var(--cf-panel, #ffffff);
	}

	.cf-templates__head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px;
		min-width: 0;
	}

	.cf-templates__name {
		overflow-wrap: anywhere;
		font-family: ui-monospace, monospace;
		font-size: 0.8125rem;
		font-weight: 600;
	}

	.cf-templates__meta,
	.cf-templates__label {
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-templates__field {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.cf-templates__input {
		box-sizing: border-box;
		width: 100%;
		min-height: 28px;
		padding: 2px 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.8125rem;
	}

	.cf-templates__input[aria-invalid='true'] {
		border-color: var(--cf-danger, #b3261e);
	}

	.cf-templates__error {
		color: var(--cf-danger, #b3261e);
		font-size: 0.75rem;
	}

	.cf-templates__actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.cf-templates__add,
	.cf-templates__rename,
	.cf-templates__confirm,
	.cf-templates__insert {
		display: grid;
		gap: 6px;
	}

	.cf-templates__button {
		justify-self: start;
		min-height: 28px;
		padding: 2px 10px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-ink, #1b1d22);
		font: inherit;
		font-size: 0.75rem;
		cursor: pointer;
	}

	.cf-templates__button--danger {
		border-color: var(--cf-danger, #b3261e);
		color: var(--cf-danger, #b3261e);
	}

	.cf-templates__chip {
		font-family: ui-monospace, monospace;
	}

	.cf-templates__button:disabled,
	.cf-templates__input:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-templates__button:focus-visible,
	.cf-templates__input:focus-visible,
	.cf-templates__check input:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-templates__hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}
</style>
