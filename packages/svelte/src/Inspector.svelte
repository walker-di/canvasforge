<!--
@component
Inspector (CF-208): the properties of the stage selection, or of the active
scene and the document when nothing is selected.

- Nothing selected: scene name, duration, background, own canvas size and
  transition in; the scene's virtual camera (CF-309: on / off, x, y, width
  and height in percent of the scene with keyframe buttons for the frame,
  "Keep scene aspect", a camera move preset with Apply, "Apply storyboard
  move" when the scene's storyboard names one, "Reset camera"); document
  title, size, frame rate and background.
- Elements: name, shown, locked, opacity and blend mode; transform (x, y,
  width, height, scale, rotation, skew, anchor); then by type: shape
  (corner radius, points, inner ratio), fill (none, solid colour with
  opacity, linear or radial gradient with its stops and angle; different
  gradients over a selection are shown read-only), stroke (colour, width,
  dash, ends, corners), text style (font, size, weight, italic, fill and
  letter spacing through the CF-204 text styling, which also styles the
  selected range while editing; line height, alignment and auto height),
  image (fit, tint, crop through the CF-203 crop mode), SVG (render mode and
  recolour), filters (add, remove, reorder and edit each parameter within its
  schema range; one element at a time) and mask (mask with the top shape,
  remove, show outside the mask).
- Several elements: each field shows the shared value or "Mixed", and a
  change edits all of them in ONE undo step (locked ones are skipped; name,
  shown and locked apply to them too, so they can be unlocked here).
- A keyframed field (◆) shows its value at the playhead; a change sets a
  keyframe there, like a stage drag (between whole milliseconds the keyframe
  value is clamped into the field's range).
- Keyframe navigation (CF-306): under each animatable field (opacity,
  position, scale, rotation, skew, volume, blur strength) "previous" and
  "next" move the playhead to the selected elements' previous / next
  keyframe of that field, and the ◆ toggle (`aria-pressed` when there is a
  keyframe at the playhead) adds a keyframe holding the current value or
  removes the one there (one undo step each).
- Number fields commit on Enter or leaving the field, Escape reverts, the
  arrow keys step (Shift: ×10; nothing on a mixed field); out-of-range values
  are clamped and text that is not a number (or a dash pattern or colour
  matrix that does not parse) is marked invalid with an error message and
  never written. Another selection drops drafts and invalid entries. Colour pickers and
  repeated changes of one field coalesce into one undo step.
- Video (CF-303): trim in/out, speed, loop, muted, and (CF-304) volume
  (percent, keyframable) and fade in/out. Audio nodes (CF-304): trim in/out,
  volume and fade in/out (a selection of audio and video nodes shows the
  Video section, whose shared fields edit both).

- Procedural elements (CF-307), one at a time: kind (bar chart, particles,
  spectrum; another kind starts from its defaults), seed with Reseed, and
  every documented parameter of the kind (numbers within their ranges,
  colours, choices, the label font, and comma lists of values, labels or
  colours that are checked before they are written). One undo step per edit.
- Effects (CF-307), one element at a time: add, remove, reorder and edit
  preset effects (phase, effect (only those the phase draws), duration or
  loop period, delay, amount within the effect's range); one undo step per
  edit, shown on the stage at the playhead.

- 3D (CF-308): the model (a primitive or a file, with its loading state or
  why it cannot be drawn), rotation X / Y / Z in degrees (keyframable, with
  the keyframe buttons), auto-spin axis and speed, camera field of view and
  distance, lighting (room environment or plain lights), material overrides
  (colour, metalness, roughness, wireframe) and, for a glTF model with
  animations, the clip played by scene time. One undo step per edit.

Use it inside `<Studio>` or `<EditorProvider>` (or pass `editor`).
-->
<script lang="ts">
	import {
		BLEND_MODES,
		COLOR_FILTER_RANGES,
		DIRECTIONAL_TRANSITION_KINDS,
		EASING_PRESETS,
		EFFECT_AMOUNT_RANGES,
		EFFECT_PHASE_PRESETS,
		MAX_EFFECTS,
		MAX_EFFECT_MS,
		MAX_PROCEDURAL_STRING,
		PROCEDURAL_PARAMS,
		PROCEDURAL_PRESETS,
		effectAmount,
		effectDuration,
		nextSeed,
		proceduralParam,
		proceduralParamIssue,
		splitProceduralList,
		type EffectRef,
		type ProceduralNode,
		type ProceduralParamSpec,
		FILTER_TYPES,
		FPS_VALUES,
		MAX_CANVAS_SIDE,
		MAX_FILTERS,
		MAX_FILTER_BLUR,
		MAX_FILTER_OFFSET,
		MAX_FONT_SIZE,
		MAX_MODEL3D_FILE_BYTES,
		MAX_SCENE_DURATION_MS,
		MIN_FONT_SIZE,
		MIN_SCENE_DURATION_MS,
		MIXED,
		NUMBER_FIELDS,
		TIMED_TRANSITION_KINDS,
		TRANSITION_DIRECTIONS,
		DEFAULT_ELEMENT_FILL,
		colorAlpha,
		withAlpha,
		animatableAt,
		cropBlocker,
		findNode,
		gradientFrom,
		inspectedNodes,
		isAnimated,
		keyframeAtPlayhead,
		lockedNodeIds,
		maskActionState,
		nodesMaskedBy,
		numberField,
		numberFieldEdits,
		parseDash,
		playheadKeyframes,
		sampleNumber,
		transitionEasing,
		valueField,
		valueFieldEdits,
		anyColorSlotBound,
		colorBinding,
		imageBinding,
		variablesOfType,
		type BindingValue,
		type ColorVarSlot,
		type Easing,
		type Editor,
		type Filter,
		type GradientPaint,
		type Mixed,
		type Node,
		type NodePropsEdit,
		type NumberFieldKey,
		type KeyframeProperty,
		type Paint,
		type Scene,
		type Transition,
		type ValueFieldKey,
		type ValueFields,
		CAMERA_PRESETS,
		cameraKeyframes,
		sceneCameraRect,
		type CameraPreset,
		type NormRect
	} from '@canvasforge/editor';
	import { tick, untrack, type Snippet } from 'svelte';
	import ColorField from './ColorField.svelte';
	import NumberField from './NumberField.svelte';
	import SvgColors from './SvgColors.svelte';
	import { useEditor } from './context.js';
	import { model3dDrawErrorText, model3dWarningsText } from './import-errors.js';
	import { formatMessage, resolveMessages, type MessageOverrides, type ProceduralOptionName, type ProceduralParamName, type TransitionKind } from './messages.js';

	interface Props {
		/** The editor; default the one from `useEditor()`. */
		editor?: Editor;
		/** Message overrides. */
		messages?: MessageOverrides;
		/** Heading level of the panel title (1-6); section titles are one level lower. Default 3. */
		headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
		/** Optional extra content rendered at the bottom of the inspector. */
		extra?: Snippet;
	}

	const { editor: editorProp, messages, headingLevel = 3, extra }: Props = $props();
	const contextEditor = untrack(() => editorProp) === undefined ? useEditor() : undefined;
	const editor = $derived(editorProp ?? contextEditor!);

	const m = $derived(resolveMessages(messages));
	const level = $derived(Math.min(6, Math.max(1, Math.round(headingLevel) || 3)));
	const headingTag = $derived(`h${level}`);
	const sectionTag = $derived(`h${Math.min(6, level + 1)}`);
	const uid = $props.id();

	const document = $derived($editor.document);
	const sceneId = $derived($editor.activeSceneId);
	const scene = $derived(document.scenes.find((item) => item.id === sceneId));
	const selection = $derived($editor.selection);
	const playing = $derived($editor.playing);
	const localMs = $derived($editor.sceneLocalMs);
	const textStyle = $derived($editor.textStyle);
	const textEditing = $derived($editor.textEditing);
	const nodes = $derived(inspectedNodes(document, selection));

	const aiProvenance = $derived.by(() => {
		const node = nodes.length === 1 ? nodes[0] : undefined;
		if (!node) return null;
		const nodeAi = node.meta && typeof node.meta === 'object' ? (node.meta as Record<string, unknown>).ai : undefined;
		let assetAi: unknown;
		if ('assetId' in node && typeof node.assetId === 'string') {
			const asset = document.assets[node.assetId];
			if (asset?.meta && typeof asset.meta === 'object') {
				assetAi = (asset.meta as Record<string, unknown>).ai;
			}
		}
		const raw = (nodeAi && typeof nodeAi === 'object' ? nodeAi : assetAi && typeof assetAi === 'object' ? assetAi : null) as Record<string, unknown> | null;
		if (!raw) return null;
		return {
			model: typeof raw.model === 'string' ? raw.model : undefined,
			prompt: typeof raw.prompt === 'string' ? raw.prompt : undefined,
			resolution: typeof raw.resolution === 'string' ? raw.resolution : undefined
		};
	});

	let convertingSvg = $state(false);
	async function convertSvgToEditableLayers(nodeId: string): Promise<void> {
		if (convertingSvg || playing) return;
		convertingSvg = true;
		try {
			await editor.decomposeSvgNode(nodeId);
			status = m.convertSvgSuccess;
		} catch (error) {
			status = formatMessage(m.editFailed, { error: error instanceof Error ? error.message : String(error) });
		} finally {
			convertingSvg = false;
		}
	}
	const selectionKey = $derived(selection.join(','));
	let editorEpoch = $state(0);
	/** Fields are mounted afresh for another editor, selection or scene, so a draft or an invalid entry never carries over. */
	const viewKey = $derived(`${editorEpoch}|${sceneId}|${selectionKey}`);
	const single = $derived(nodes.length === 1 ? nodes[0] : undefined);
	/** Locked node ids of the document (one walk per document, shared by every field). */
	const lockedIds = $derived(lockedNodeIds(document));
	const isLocked = (id: string): boolean => lockedIds.has(id);
	const allLocked = $derived(nodes.length > 0 && nodes.every((node) => isLocked(node.id)));
	const TRANSFORM_KEYS = ['x', 'y', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY'] as const;
	/** Whether a selected node animates a field the inspector shows. */
	const animated = $derived(
		nodes.some(
			(node) =>
				isAnimated(node.opacity) ||
				TRANSFORM_KEYS.some((key) => isAnimated(node.transform[key])) ||
				(node.filters ?? []).some((filter) => filter.type === 'blur' && isAnimated(filter.strength)) ||
				((node.type === 'audio' || node.type === 'video') && isAnimated(node.volume)) ||
				(node.type === 'model3d' && (isAnimated(node.rotX) || isAnimated(node.rotY) || isAnimated(node.rotZ)))
		)
	);
	/**
	 * Time the fields are sampled at: the playhead when something selected is animated, else 0
	 * (any time gives the same values). During playback of unanimated elements this stays 0, so
	 * no field recomputes per frame.
	 */
	const sampleMs = $derived(animated ? localMs : 0);
	/** Playhead for the keyframe toggles (whole ms); `-1` while playing, so nothing recomputes per frame. */
	const navMs = $derived(playing ? -1 : Math.round(localMs));
	/** Number fields that are keyframable, with their timeline property. */
	const KEYFRAME_FIELDS: Partial<Record<NumberFieldKey, KeyframeProperty>> = {
		opacity: 'opacity',
		x: 'transform.x',
		y: 'transform.y',
		scaleX: 'transform.scaleX',
		scaleY: 'transform.scaleY',
		rotation: 'transform.rotation',
		skewX: 'transform.skewX',
		skewY: 'transform.skewY',
		volume: 'volume',
		rotX: 'rotX',
		rotY: 'rotY',
		rotZ: 'rotZ'
	};
	const has = $derived.by(() => {
		const types = new Set(nodes.map((node) => node.type));
		return {
			paint: types.has('shape') || types.has('path'),
			image: types.has('image'),
			video: types.has('video'),
			audio: types.has('audio'),
			/** Only audio selected: nothing is drawn, so the visual parts (opacity, blend, transform, filters, mask) are left out. */
			onlyAudio: types.size === 1 && types.has('audio'),
			svg: types.has('svg'),
			text: types.has('text'),
			procedural: types.has('procedural'),
			model3d: types.has('model3d')
		};
	});

	/** Bumped when the stage's 3D bridge reports a model loaded or failed (clip names, errors). */
	let model3dTick = $state(0);
	$effect(() => editor.on('model3d', () => model3dTick++));
	/** What the 3D bridge knows about the single selected model3d node. */
	const model3dInfo = $derived.by(() => {
		void model3dTick;
		return single?.type === 'model3d' ? editor.model3dInfo(single.id) : undefined;
	});

	let status = $state('');
	let root: HTMLElement | undefined = $state();

	/**
	 * After an action that removed or disabled the focused button (Remove filter, Remove mask,
	 * Remove crop), move focus to `fallback()` (or the stage) instead of the page body.
	 */
	async function keepFocus(event: MouseEvent, fallback: () => HTMLElement | null | undefined): Promise<void> {
		const button = event.currentTarget as HTMLButtonElement;
		await tick();
		if (button.isConnected && !button.disabled) return;
		const active = window.document.activeElement;
		if (active !== null && active !== window.document.body && active !== button) return;
		const next = fallback();
		if (next && next.isConnected && !(next as HTMLButtonElement).disabled) next.focus();
		else if (editor.overlay?.isConnected) editor.overlay.focus({ preventScroll: true });
	}

	// Shared helpers -------------------------------------------------------

	/** Run an edit; a refused one is reported in the status line (the document is unchanged). */
	function run(action: () => unknown): void {
		try {
			action();
			status = '';
		} catch (error) {
			status = formatMessage(m.editFailed, { error: error instanceof Error ? error.message : String(error) });
		}
	}

	function apply(edits: readonly NodePropsEdit[], key: string, continuous = true): void {
		if (edits.length === 0) return;
		run(() => editor.commands.setNodesProps(edits, continuous ? { label: `inspector-${key}`, target: `inspector:${key}:${selectionKey}` } : { label: `inspector-${key}` }));
	}

	/** Keyframe toggle and navigation of the Inspector (CF-306). */
	function toggleKeyframe(ids: readonly string[], property: KeyframeProperty): void {
		run(() => editor.timeline.toggleKeyframe(ids, property));
	}

	function seekKeyframe(direction: 1 | -1, ids: readonly string[], property: KeyframeProperty): void {
		if (editor.timeline.seekKeyframe(direction, ids, property) === null) status = m.timelineNoKeyframes;
		else status = '';
	}

	function editNumber(key: NumberFieldKey, value: number): void {
		apply(numberFieldEdits(editor.getState().document, selection, key, value, editor.getState().sceneLocalMs), key);
	}

	function editValue<K extends ValueFieldKey>(key: K, value: ValueFields[K], continuous = false): void {
		apply(valueFieldEdits(editor.getState().document, selection, key, value), key, continuous);
	}

	function vf<K extends ValueFieldKey>(key: K) {
		return valueField(document, nodes, key);
	}

	function nodeName(node: Node | undefined): string {
		if (!node) return '';
		if (node.name) return node.name;
		if (node.type === 'procedural') return m.proceduralPresets[node.preset] ?? m.nodeTypes.procedural;
		if (node.type === 'model3d' && node.source.kind === 'primitive') return m.elementKinds[node.source.shape];
		return node.type === 'shape' ? m.elementKinds[node.shape] : m.nodeTypes[node.type];
	}

	function nameById(id: string): string {
		return nodeName(findNode(document, id)?.node) || id;
	}

	function invalidText(label: string): string {
		return formatMessage(m.invalidNumber, { label });
	}

	/** Commit a text field on change; Escape puts the document's value back (and `reverted` clears the field's error). */
	function textKeydown(event: KeyboardEvent, current: string, reverted?: () => void): void {
		const input = event.currentTarget as HTMLInputElement;
		if (event.key === 'Escape' && input.value !== current) {
			event.preventDefault();
			event.stopPropagation();
			input.value = current;
			reverted?.();
		} else if (event.key === 'Enter') {
			input.blur();
		}
	}

	function checked(value: boolean | Mixed | undefined): boolean {
		return value === true;
	}

	function mixedLabel(label: string): string {
		return formatMessage(m.mixedField, { label });
	}

	// Scene camera (CF-309) ---------------------------------------------------

	const cameraOn = $derived(scene?.camera !== undefined);
	const cameraAnimated = $derived(scene ? cameraKeyframes(scene).length > 0 : false);
	/** The camera rect shown: at the playhead when keyframed (0 otherwise, so playback recomputes nothing). */
	const cameraRect = $derived(scene ? sceneCameraRect(scene, cameraAnimated ? localMs : 0) : undefined);
	const cameraKeyHere = $derived(scene !== undefined && navMs >= 0 && cameraKeyframes(scene).some((frame) => frame.atMs === navMs));
	let cameraKeepAspect = $state(true);
	let cameraPresetChoice: CameraPreset | '' = $state('');
	const storyboardPreset = $derived.by(() => {
		void scene;
		return editor.camera.storyboardPreset();
	});

	function setCameraField(key: keyof NormRect, label: string, value: number): void {
		const current = editor.camera.rect();
		const next = { ...current, [key]: value };
		if (cameraKeepAspect && (key === 'w' || key === 'h')) {
			// The other side follows, keeping the frame's ratio (the scene aspect for a square rect).
			if (key === 'w') next.h = (value * current.h) / current.w;
			else next.w = (value * current.w) / current.h;
		}
		let stored: NormRect | undefined;
		run(() => (stored = editor.camera.setRect(next)));
		// The frame stays inside the scene (x <= 100 % - width, ...): say so when the typed value was moved.
		if (stored && Math.abs(stored[key] - value) > 1e-6) {
			status = formatMessage(m.cameraClamped, { label, value: Math.round(stored[key] * 1e4) / 100 });
		}
	}

	function setCameraOn(on: boolean): void {
		run(() => (on ? editor.camera.enable() : editor.camera.disable()));
	}

	const cameraFields = $derived<readonly (readonly [keyof NormRect, string])[]>([
		['x', m.cameraX],
		['y', m.cameraY],
		['w', m.cameraWidth],
		['h', m.cameraHeight]
	]);

	function applyCameraPreset(preset: CameraPreset | null): void {
		if (preset === null) return;
		try {
			editor.camera.applyPreset(preset);
			status = formatMessage(m.cameraPresetApplied, { preset: m.cameraPresets[preset] });
		} catch (error) {
			status = formatMessage(m.editFailed, { error: error instanceof Error ? error.message : String(error) });
		}
	}

	function seekCameraKeyframe(direction: 1 | -1): void {
		if (editor.camera.seekKeyframe(direction) === null) status = m.timelineNoKeyframes;
		else status = '';
	}

	// Scene and document -----------------------------------------------------

	function updateScene(patch: Partial<Omit<Scene, 'id' | 'layers'>>): void {
		if (!scene) return;
		const id = scene.id;
		run(() => editor.commands.updateScene(id, patch));
	}

	const transitionKinds: readonly TransitionKind[] = ['cut', ...TIMED_TRANSITION_KINDS, 'fade_color', ...DIRECTIONAL_TRANSITION_KINDS];
	const directionLabel = $derived({ left: m.directionLeft, right: m.directionRight, up: m.directionUp, down: m.directionDown, diagonal: m.directionDiagonal } as const);

	function transitionOf(kind: TransitionKind | '', previous: Transition | undefined): Transition | undefined {
		if (kind === '') return undefined;
		const durationMs = previous && 'durationMs' in previous ? previous.durationMs : 500;
		if (kind === 'cut') return { kind };
		if (kind === 'fade_color') return { kind, color: previous?.kind === 'fade_color' ? previous.color : '#000000', durationMs };
		// An explicit easing carries over to another kind that has one.
		const easing = previous && 'easing' in previous && previous.easing !== undefined ? { easing: previous.easing } : {};
		if ((DIRECTIONAL_TRANSITION_KINDS as readonly string[]).includes(kind)) {
			return { kind: kind as (typeof DIRECTIONAL_TRANSITION_KINDS)[number], direction: previous && 'direction' in previous ? previous.direction : 'left', durationMs, ...easing };
		}
		return { kind: kind as (typeof TIMED_TRANSITION_KINDS)[number], durationMs, ...easing };
	}

	// Easing select: '' is the kind's default (no `easing` field); a cubic bezier is shown but only set through JSON or the API.
	type EasingChoice = '' | (typeof EASING_PRESETS)[number] | 'custom';
	const easingLabel = $derived({ linear: m.easingLinear, ease_in: m.easingEaseIn, ease_out: m.easingEaseOut, ease_in_out: m.easingEaseInOut } as const);

	function easingName(easing: Easing): string {
		return typeof easing === 'string' ? easingLabel[easing] : m.easingCustom;
	}

	function easingChoice(transition: Transition): EasingChoice {
		const easing = 'easing' in transition ? transition.easing : undefined;
		if (easing === undefined) return '';
		return typeof easing === 'string' ? easing : 'custom';
	}

	type EasedTransition = Exclude<Transition, { kind: 'cut' | 'fade_color' }>;

	/** The transition without its `easing` field (so it uses its kind's default). */
	function withoutEasing(transition: EasedTransition): EasedTransition {
		const copy = { ...transition };
		delete copy.easing;
		return copy;
	}

	function setTransitionEasing(choice: EasingChoice): void {
		const current = scene?.transitionIn;
		if (!current || current.kind === 'cut' || current.kind === 'fade_color' || choice === 'custom') return;
		const rest = withoutEasing(current);
		updateScene({ transitionIn: choice === '' ? rest : { ...rest, easing: choice } });
	}

	function updateTransition(patch: Record<string, unknown>): void {
		const current = scene?.transitionIn;
		if (!current) return;
		updateScene({ transitionIn: { ...current, ...patch } as Transition });
	}

	// Fill -------------------------------------------------------------------

	type FillType = 'none' | 'solid' | 'linear' | 'radial';

	function fillTypeOf(fill: Paint | undefined): FillType {
		return fill === undefined ? 'none' : typeof fill === 'string' ? 'solid' : fill.type;
	}

	const painted = $derived(nodes.filter((node): node is Extract<Node, { type: 'shape' | 'path' }> => node.type === 'shape' || node.type === 'path'));
	const editablePainted = $derived(painted.filter((node) => !isLocked(node.id)));
	const fillType = $derived.by((): FillType | Mixed | undefined => {
		let out: FillType | Mixed | undefined;
		for (const node of painted) {
			const type = fillTypeOf(node.fill);
			out = out === undefined ? type : out === type ? out : MIXED;
		}
		return out;
	});
	/** The gradient every painted node shares, or `undefined` (different or none). */
	const sharedGradient = $derived.by((): GradientPaint | undefined => {
		const first = painted[0]?.fill;
		if (first === undefined || typeof first === 'string') return undefined;
		const json = JSON.stringify(first);
		return painted.every((node) => typeof node.fill === 'object' && JSON.stringify(node.fill) === json) ? first : undefined;
	});

	function setFillType(type: FillType): void {
		const edits: NodePropsEdit[] = [];
		for (const node of editablePainted) {
			const fill = node.fill;
			if (fillTypeOf(fill) === type) continue;
			let next: Paint | undefined;
			if (type === 'none') next = undefined;
			else if (type === 'solid') next = typeof fill === 'object' ? (fill.stops[0]?.color ?? DEFAULT_ELEMENT_FILL) : DEFAULT_ELEMENT_FILL;
			else if (typeof fill === 'object') next = type === 'linear' ? { type, stops: fill.stops, angle: fill.angle ?? 90 } : { type, stops: fill.stops };
			else next = gradientFrom(typeof fill === 'string' ? fill : DEFAULT_ELEMENT_FILL, type);
			edits.push({ id: node.id, patch: { fill: next } });
		}
		apply(edits, 'fill-type', false);
	}

	function setGradient(next: GradientPaint, key: string): void {
		apply(
			editablePainted.filter((node) => typeof node.fill === 'object').map((node) => ({ id: node.id, patch: { fill: next } })),
			key
		);
	}

	function setStop(index: number, change: { color?: string; offset?: number }): void {
		const gradient = sharedGradient;
		if (!gradient) return;
		const stops = gradient.stops.map((stop, i) => {
			if (i !== index) return stop;
			const alpha = stop.color.length === 9 ? stop.color.slice(7) : '';
			return { offset: change.offset ?? stop.offset, color: change.color !== undefined ? `${change.color.slice(0, 7)}${alpha}` : stop.color };
		});
		setGradient({ ...gradient, stops }, `gradient-stop-${index}`);
	}

	// Stroke -----------------------------------------------------------------

	let dashInvalid = $state(false);

	function setDash(input: HTMLInputElement): void {
		const parsed = parseDash(input.value);
		dashInvalid = parsed === null;
		if (parsed !== null) editValue('strokeDash', parsed.join(' '));
	}

	function setStrokeColor(color: string): void {
		const field = vf('strokeColor');
		const old = field && field.value !== MIXED && field.value !== 'none' ? field.value : '';
		editValue('strokeColor', old.length === 9 ? `${color.slice(0, 7)}${old.slice(7)}` : color, true);
	}

	// Text -------------------------------------------------------------------

	const fontFamilies = $derived.by(() => {
		const current = textStyle && textStyle.fontFamily !== MIXED ? [textStyle.fontFamily] : [];
		return [...new Set([...document.fonts.map((font) => font.family), ...current, 'sans-serif', 'serif'])];
	});
	const weights = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

	function styleText(patch: Parameters<Editor['setTextStyle']>[0]): void {
		run(() => editor.setTextStyle(patch));
	}

	// Image ------------------------------------------------------------------

	const tint = $derived(vf('tint'));

	// Template variable bindings (CF-209), for one element at a time.
	const colorVariables = $derived(variablesOfType(document, 'color'));
	const imageVariables = $derived(variablesOfType(document, 'image'));
	const painted1 = $derived(single && (single.type === 'shape' || single.type === 'path') ? single : undefined);
	const fillBinding = $derived(painted1 ? colorBinding(document, [painted1.id], 'fill') : undefined);
	const strokeBinding = $derived(painted1?.stroke ? colorBinding(document, [painted1.id], 'stroke') : undefined);
	const textFillBinding = $derived(single?.type === 'text' ? colorBinding(document, [single.id], 'fill') : undefined);
	const imageVariable = $derived(single?.type === 'image' ? imageBinding(document, [single.id]) : undefined);
	const isBound = (binding: { value: BindingValue } | undefined): boolean => typeof binding?.value === 'string' && binding.value !== MIXED;
	// A slot bound on ANY selected element locks the controls that write its literal (the binding
	// would hide the edit), for one element or several. Shapes/paths and texts are counted apart.
	const paintedIds = $derived(nodes.filter((node) => node.type === 'shape' || node.type === 'path').map((node) => node.id));
	const textIds = $derived(nodes.filter((node) => node.type === 'text').map((node) => node.id));
	const fillBound = $derived(anyColorSlotBound(document, paintedIds, 'fill'));
	const strokeBound = $derived(anyColorSlotBound(document, paintedIds, 'stroke'));
	const textFillBound = $derived(anyColorSlotBound(document, textIds, 'fill'));

	function bindColor(slot: ColorVarSlot, name: string | null): void {
		const node = single;
		if (node) run(() => editor.commands.bindColorVariable(node.id, slot, name));
	}

	function bindImage(name: string | null): void {
		const node = single;
		if (node) run(() => editor.commands.bindImageVariable(node.id, name));
	}

	// Filters ----------------------------------------------------------------

	const filters = $derived(single?.filters ?? []);
	const filtersLocked = $derived(single ? isLocked(single.id) : true);
	let filtersEpoch = $state(0);
	let effectsEpoch = $state(0);
	let newFilter: Filter['type'] = $state('blur');
	let matrixInvalid: number | null = $state(null);
	/** Per procedural list field (CF-307) whose last entry was rejected: its localised message (the rejected text stays in the field). */
	let listInvalid: Record<string, string> = $state({});
	/** The phase and preset of the next effect Add effect makes (CF-307); back to In / Fade for another selection. */
	let newEffectPhase: EffectRef['phase'] = $state('in');
	let newEffectPreset: EffectRef['preset'] = $state('fade');

	// Drop invalid entries and stale status when the inspected editor changes.
	$effect.pre(() => {
		void editor;
		untrack(() => {
			editorEpoch++;
			status = '';
			cameraPresetChoice = '';
		});
	});

	// Drop invalid entries of the dash and matrix fields when the inspected selection changes.
	$effect.pre(() => {
		void viewKey;
		untrack(() => {
			dashInvalid = false;
			matrixInvalid = null;
			listInvalid = {};
			newEffectPhase = 'in';
			newEffectPreset = 'fade';
		});
	});

	function defaultFilter(type: Filter['type']): Filter {
		switch (type) {
			case 'blur':
				return { type, strength: 4 };
			case 'color':
				return { type, brightness: 1, contrast: 0, saturation: 0, hue: 0 };
			case 'color_matrix':
				return { type, matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0] };
			case 'drop_shadow':
				return { type, color: '#000000', blur: 4, offsetX: 4, offsetY: 4, alpha: 0.5 };
			case 'chroma_key':
				return { type, color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.1 };
		}
	}

	function filterName(filter: Filter): string {
		return m.filterNames[filter.type];
	}

	function filterLabel(filter: Filter, index: number): string {
		return formatMessage(m.filterItem, { number: index + 1, filter: filterName(filter) });
	}

	function withFilter(action: (id: string) => void): void {
		const id = single?.id;
		if (id !== undefined) run(() => action(id));
	}

	function moveFilter(index: number, delta: -1 | 1): void {
		const list = [...filters];
		const target = index + delta;
		if (target < 0 || target >= list.length) return;
		[list[index], list[target]] = [list[target]!, list[index]!];
		matrixInvalid = null;
		filtersEpoch++;
		withFilter((id) => editor.commands.setFilters(id, list));
	}

	function updateFilter(index: number, patch: Record<string, unknown>): void {
		withFilter((id) => editor.commands.updateFilter(id, index, patch));
	}

	function setBlur(index: number, filter: Extract<Filter, { type: 'blur' }>, value: number): void {
		updateFilter(index, { strength: keyframeAtPlayhead(filter.strength, value, editor.getState().sceneLocalMs, 0, MAX_FILTER_BLUR) });
	}

	function setMatrix(index: number, text: string): void {
		const values = text.trim().split(/[\s,]+/u).map(Number);
		if (values.length !== 20 || values.some((value) => !Number.isFinite(value))) {
			matrixInvalid = index;
			return;
		}
		matrixInvalid = null;
		updateFilter(index, { matrix: values });
	}

	type FilterNumber = { key: string; label: string; min: number; max: number; step: number; display?: number; fallback: number };

	const filterNumbers = $derived({
		color: [
			{ key: 'brightness', label: m.fieldBrightness, min: COLOR_FILTER_RANGES.brightness[0], max: COLOR_FILTER_RANGES.brightness[1], step: 0.05, fallback: 1 },
			{ key: 'contrast', label: m.fieldContrast, min: COLOR_FILTER_RANGES.contrast[0], max: COLOR_FILTER_RANGES.contrast[1], step: 0.05, fallback: 0 },
			{ key: 'saturation', label: m.fieldSaturation, min: COLOR_FILTER_RANGES.saturation[0], max: COLOR_FILTER_RANGES.saturation[1], step: 0.05, fallback: 0 },
			{ key: 'hue', label: m.fieldHue, min: COLOR_FILTER_RANGES.hue[0], max: COLOR_FILTER_RANGES.hue[1], step: 1, fallback: 0 }
		],
		drop_shadow: [
			{ key: 'blur', label: m.fieldShadowBlur, min: 0, max: MAX_FILTER_BLUR, step: 1, fallback: 0 },
			{ key: 'offsetX', label: m.fieldOffsetX, min: -MAX_FILTER_OFFSET, max: MAX_FILTER_OFFSET, step: 1, fallback: 0 },
			{ key: 'offsetY', label: m.fieldOffsetY, min: -MAX_FILTER_OFFSET, max: MAX_FILTER_OFFSET, step: 1, fallback: 0 },
			{ key: 'alpha', label: m.fieldShadowAlpha, min: 0, max: 1, step: 0.01, display: 100, fallback: 1 }
		],
		chroma_key: [
			{ key: 'similarity', label: m.fieldSimilarity, min: 0, max: 1, step: 0.01, fallback: 0 },
			{ key: 'smoothness', label: m.fieldSmoothness, min: 0, max: 1, step: 0.01, fallback: 0 },
			{ key: 'spill', label: m.fieldSpill, min: 0, max: 1, step: 0.01, fallback: 0 }
		]
	} satisfies Record<string, FilterNumber[]>);

	function filterNumbersOf(filter: Filter): readonly FilterNumber[] {
		return filter.type === 'color' || filter.type === 'drop_shadow' || filter.type === 'chroma_key' ? filterNumbers[filter.type] : [];
	}

	// Procedural (CF-307) ------------------------------------------------------

	/** Parameters shown in percent (stored as 0..1 shares). */
	const PERCENT_PARAMS = new Set(['gap', 'sizeJitter', 'fade', 'minLevel']);

	function paramLabel(key: string): string {
		return m.proceduralParams[key as ProceduralParamName] ?? key;
	}

	function optionLabel(option: string): string {
		return m.proceduralOptions[option as ProceduralOptionName] ?? option;
	}

	function setParam(node: ProceduralNode, key: string, value: number | string | undefined): void {
		run(() => editor.commands.setProceduralParams(node.id, { [key]: value }));
	}

	/** Check a comma list before writing it; a bad one is marked invalid with a localised message and never written. */
	function setList(node: ProceduralNode, key: string, spec: ProceduralParamSpec, text: string): void {
		const issue = proceduralParamIssue(spec, text);
		if (issue !== undefined && spec.type !== 'number' && spec.type !== 'color' && spec.type !== 'choice') {
			const label = paramLabel(key);
			const items = splitProceduralList(text).length;
			const message =
				text.length > MAX_PROCEDURAL_STRING
					? formatMessage(m.textTooLong, { label, count: MAX_PROCEDURAL_STRING })
					: spec.type !== 'text' && items > spec.maxItems
						? formatMessage(m.tooManyItems, { label, count: spec.maxItems })
						: spec.type === 'colors'
							? formatMessage(m.invalidColors, { label })
							: formatMessage(m.invalidValues, { label });
			listInvalid = { ...listInvalid, [key]: message };
			return;
		}
		clearListInvalid(key);
		setParam(node, key, text);
	}

	/** Drop the error of one list field (an accepted entry, or Escape back to the stored value); the others keep theirs. */
	function clearListInvalid(key: string): void {
		if (!Object.hasOwn(listInvalid, key)) return;
		const next = { ...listInvalid };
		delete next[key];
		listInvalid = next;
	}

	function listHint(spec: ProceduralParamSpec): string {
		return spec.type === 'colors' ? m.colorsHint : spec.type === 'numbers' ? m.valuesHint : m.labelsHint;
	}

	/** Families the label font select offers: the document's fonts, the current one and generic families. */
	function labelFonts(current: string): string[] {
		return [...new Set([...document.fonts.map((font) => font.family), current, 'sans-serif', 'serif'])];
	}

	// Effects (CF-307) ---------------------------------------------------------

	const newEffectPresets = $derived(EFFECT_PHASE_PRESETS[newEffectPhase]);

	function effectLabel(effect: EffectRef, index: number): string {
		return formatMessage(m.effectItem, { number: index + 1, phase: m.effectPhases[effect.phase], effect: m.effectPresets[effect.preset] });
	}

	function withEffects(action: (id: string) => void): void {
		const id = single?.id;
		if (id !== undefined) run(() => action(id));
	}

	function moveEffect(effects: readonly EffectRef[], index: number, delta: -1 | 1): void {
		const list = [...effects];
		const target = index + delta;
		if (target < 0 || target >= list.length) return;
		[list[index], list[target]] = [list[target]!, list[index]!];
		effectsEpoch++;
		withEffects((id) => editor.commands.setEffects(id, list));
	}

	function updateEffect(index: number, patch: Partial<Record<keyof EffectRef, unknown>>): void {
		withEffects((id) => editor.commands.updateEffect(id, index, patch));
	}

	/** Another phase keeps the preset when that phase draws it (else its first preset) and drops an amount the new preset cannot take. */
	function setEffectPhase(effect: EffectRef, index: number, phase: EffectRef['phase']): void {
		const presets = EFFECT_PHASE_PRESETS[phase];
		const preset = presets.includes(effect.preset) ? effect.preset : presets[0]!;
		const patch: Partial<Record<keyof EffectRef, unknown>> = { phase, preset };
		if (preset !== effect.preset) patch.amount = undefined;
		updateEffect(index, patch);
	}

	/** Another phase for the next effect: its preset stays when that phase draws it, else the phase's first, so the Effect select never shows a blank. */
	function setNewEffectPhase(phase: EffectRef['phase']): void {
		newEffectPhase = phase;
		const presets = EFFECT_PHASE_PRESETS[phase];
		if (!presets.includes(newEffectPreset)) newEffectPreset = presets[0]!;
	}

	function addEffect(): void {
		const preset = newEffectPresets.includes(newEffectPreset) ? newEffectPreset : newEffectPresets[0]!;
		withEffects((id) => editor.commands.addEffect(id, { phase: newEffectPhase, preset }));
	}

	/** Amount field display factor and step per preset. */
	function amountSpec(preset: EffectRef['preset']): { display: number; step: number } {
		if (preset === 'fade' || preset === 'zoom') return { display: 100, step: 0.05 };
		if (preset === 'pulse') return { display: 100, step: 0.01 };
		if (preset === 'spin') return { display: 1, step: 5 };
		return { display: 1, step: 1 };
	}

	// Mask -------------------------------------------------------------------

	const maskedNodes = $derived(nodes.filter((node) => node.mask !== undefined));
	// The same rules as the Studio's Use as mask / Release mask (CF-205), evaluated once per document and selection.
	const maskState = $derived(maskActionState(document, selection));
	const canMaskWithTop = $derived(maskState.canUseAsMask);
	const canReleaseMask = $derived(maskState.canReleaseMask);
	const sharedMask = $derived.by(() => {
		const first = maskedNodes[0]?.mask;
		if (!first || maskedNodes.length !== nodes.length) return undefined;
		return maskedNodes.every((node) => node.mask!.nodeId === first.nodeId) ? first : undefined;
	});
	const inverse = $derived.by((): boolean | Mixed => {
		let out: boolean | Mixed | undefined;
		for (const node of maskedNodes) {
			const value = node.mask!.inverse === true;
			out = out === undefined ? value : out === value ? out : MIXED;
		}
		return out ?? false;
	});

	function setInverse(on: boolean): void {
		const editable = maskedNodes.filter((node) => !isLocked(node.id));
		const targets = [...new Set(editable.map((node) => node.mask!.nodeId))];
		if (targets.length === 1) {
			const ids = editable.map((node) => node.id);
			run(() => editor.commands.setMask(ids, targets[0]!, { inverse: on }));
			return;
		}
		// Several targets: one transaction through setNodesProps.
		apply(
			editable.map((node) => node.id).map((id) => {
				const mask = findNode(document, id)!.node.mask!;
				return { id, patch: { mask: { nodeId: mask.nodeId, ...(on ? { inverse: true } : {}) } } };
			}),
			'mask-inverse',
			false
		);
	}
</script>

{#snippet num(key: NumberFieldKey, label: string, off: boolean = false, hintId: string | undefined = undefined)}
	{@const field = numberField(document, nodes, key, sampleMs)}
	{#if field}
		{@const spec = NUMBER_FIELDS[key]}
		{@const property = KEYFRAME_FIELDS[key]}
		{#snippet input()}
			<NumberField
				{label}
				value={field.value}
				min={spec.min}
				max={spec.max}
				step={spec.step}
				integer={spec.integer ?? false}
				display={spec.display ?? 1}
				disabled={playing || field.locked || off}
				mixedText={m.mixed}
				invalidText={invalidText(label)}
				keyframed={field.keyframed}
				keyframedLabel={formatMessage(m.keyframedField, { label })}
				describedby={[field.keyframed ? `${uid}-keyframed` : undefined, hintId].filter(Boolean).join(' ') || undefined}
				oncommit={(value) => editNumber(key, value)}
			/>
		{/snippet}
		{#if property}
			{@const targetIds = nodes.filter((node) => !isLocked(node.id) && animatableAt(node, property) !== undefined).map((node) => node.id)}
			<div class="cf-inspector__animatable">
				{@render input()}
				{@render keyNav(
					targetIds,
					property,
					label,
					field.keyframed,
					playing || field.locked || off || targetIds.length === 0
				)}
			</div>
		{:else}
			{@render input()}
		{/if}
	{/if}
{/snippet}

{#snippet keyNav(ids: readonly string[], property: KeyframeProperty, label: string, keyframed: boolean, disabled: boolean)}
	{@const at = navMs < 0 || ids.length === 0 ? 0 : playheadKeyframes(document, sceneId, ids, navMs, property).length}
	<div class="cf-inspector__keynav" data-cf-keynav={property}>
		<button type="button" class="cf-inspector__keynav-button" aria-label={formatMessage(m.keyframePrevious, { label })} disabled={!keyframed} onclick={() => seekKeyframe(-1, ids, property)}
			><span aria-hidden="true">◀</span></button
		>
		<button
			type="button"
			class="cf-inspector__keynav-button"
			aria-label={formatMessage(m.keyframeToggle, { label })}
			aria-pressed={at > 0 && at === ids.length}
			{disabled}
			data-cf-keyframe-toggle={property}
			onclick={() => toggleKeyframe(ids, property)}><span aria-hidden="true">◆</span></button
		>
		<button type="button" class="cf-inspector__keynav-button" aria-label={formatMessage(m.keyframeNext, { label })} disabled={!keyframed} onclick={() => seekKeyframe(1, ids, property)}
			><span aria-hidden="true">▶</span></button
		>
	</div>
{/snippet}

{#snippet select<T extends string | number>(label: string, value: T | Mixed | undefined, options: readonly { value: T; label: string }[], disabled: boolean, onchange: (value: T) => void)}
	{@const MIXED_SENTINEL = '__cf_mixed__'}
	<label class="cf-inspector__field">
		<span class="cf-inspector__label">{label}</span>
		<select
			class="cf-inspector__select"
			{disabled}
			aria-label={value === MIXED ? mixedLabel(label) : undefined}
			value={value === MIXED || value === undefined ? MIXED_SENTINEL : String(value)}
			onchange={(event) => {
				const raw = (event.currentTarget as HTMLSelectElement).value;
				if (raw === MIXED_SENTINEL) return;
				const option = options.find((item) => String(item.value) === raw);
				if (option) onchange(option.value);
			}}
		>
			{#if value === MIXED || value === undefined}<option value={MIXED_SENTINEL} disabled>{m.mixed}</option>{/if}
			{#each options as option (option.value)}<option value={String(option.value)}>{option.label}</option>{/each}
		</select>
	</label>
{/snippet}

{#snippet checkbox(label: string, value: boolean | Mixed | undefined, disabled: boolean, onchange: (value: boolean) => void)}
	<label class="cf-inspector__check">
		<input
			type="checkbox"
			checked={checked(value)}
			indeterminate={value === MIXED}
			aria-checked={value === MIXED ? 'mixed' : undefined}
			{disabled}
			onchange={(event) => onchange((event.currentTarget as HTMLInputElement).checked)}
		/>
		<span>{label}</span>
	</label>
{/snippet}

{#snippet text(label: string, value: string | Mixed | undefined, disabled: boolean, maxlength: number, onchange: (value: string) => void)}
	{@const current = value === MIXED || value === undefined ? '' : value}
	<label class="cf-inspector__field cf-inspector__field--wide">
		<span class="cf-inspector__label">{label}</span>
		<input
			type="text"
			class="cf-inspector__text"
			value={current}
			placeholder={value === MIXED ? m.mixed : ''}
			{maxlength}
			{disabled}
			onkeydown={(event) => textKeydown(event, current)}
			onchange={(event) => onchange((event.currentTarget as HTMLInputElement).value)}
		/>
	</label>
{/snippet}

{#snippet binding(label: string, current: { value: BindingValue } | undefined, names: readonly string[], key: string, onchange: (name: string | null) => void)}
	{#if current && (names.length > 0 || isBound(current))}
		{@const value = typeof current.value === 'string' ? current.value : ''}
		<div class="cf-inspector__field">
			<label class="cf-inspector__label" for="{uid}-bind-{key}">{label}</label>
			<select
				id="{uid}-bind-{key}"
				class="cf-inspector__select"
				disabled={playing || allLocked}
				value={value}
				data-cf-bind={key}
				aria-describedby={isBound(current) ? `${uid}-bound-${key}` : undefined}
				onchange={(event) => {
					const raw = (event.currentTarget as HTMLSelectElement).value;
					onchange(raw === '' ? null : raw);
				}}
			>
				<option value="">{m.noVariableOption}</option>
				{#each names as name (name)}<option value={name}>{name}</option>{/each}
				{#if value !== '' && !names.includes(value)}<option {value}>{value}</option>{/if}
			</select>
		</div>
		{#if isBound(current)}<p id="{uid}-bound-{key}" class="cf-inspector__note cf-inspector__field--wide">{formatMessage(m.boundToVariable, { name: value })}</p>{/if}
	{/if}
{/snippet}

{#snippet section(title: string, key: string)}
	<svelte:element this={sectionTag} class="cf-inspector__section-title" id="{uid}-{key}">{title}</svelte:element>
{/snippet}

<section class="cf-inspector" aria-labelledby="{uid}-title" data-cf-inspector="" bind:this={root}>
	<svelte:element this={headingTag} id="{uid}-title" class="cf-inspector__title">{m.inspector}</svelte:element>
	<p id="{uid}-keyframed" class="cf-inspector__hidden">{m.keyframed}</p>

	{#key viewKey}
	{#if nodes.length === 0}
		{#if scene}
			<section class="cf-inspector__section" aria-labelledby="{uid}-scene" data-cf-section="scene">
				{@render section(m.sceneSection, 'scene')}
				<div class="cf-inspector__grid">
					{@render text(m.fieldName, scene.name, playing, 200, (name) => updateScene({ name }))}
					<NumberField
						label={m.fieldDuration}
						value={scene.durationMs}
						min={MIN_SCENE_DURATION_MS}
						max={MAX_SCENE_DURATION_MS}
						step={100}
						integer
						disabled={playing}
						mixedText={m.mixed}
						invalidText={invalidText(m.fieldDuration)}
						oncommit={(durationMs) => updateScene({ durationMs })}
					/>
					<ColorField label={m.fieldBackground} value={scene.background ?? document.background} mixedLabel={m.fieldBackground} disabled={playing} onchange={(background) => updateScene({ background })} />
					{@render checkbox(m.fieldCustomSize, scene.width !== undefined, playing, (on) =>
						updateScene(on ? { width: document.width, height: document.height } : { width: undefined, height: undefined })
					)}
					{#if scene.width !== undefined}
						<NumberField label={m.fieldWidth} value={scene.width} min={1} max={MAX_CANVAS_SIDE} integer disabled={playing} mixedText={m.mixed} invalidText={invalidText(m.fieldWidth)} oncommit={(width) => updateScene({ width })} />
						<NumberField label={m.fieldHeight} value={scene.height ?? document.height} min={1} max={MAX_CANVAS_SIDE} integer disabled={playing} mixedText={m.mixed} invalidText={invalidText(m.fieldHeight)} oncommit={(height) => updateScene({ height })} />
					{/if}
					{@render select(
						m.fieldTransition,
						scene.transitionIn?.kind ?? '',
						[{ value: '' as TransitionKind | '', label: m.noneOption }, ...transitionKinds.map((kind) => ({ value: kind as TransitionKind | '', label: m.transitions[kind] }))],
						playing,
						(kind) => updateScene({ transitionIn: transitionOf(kind, scene.transitionIn) })
					)}
					{#if scene.transitionIn && 'durationMs' in scene.transitionIn}
						<NumberField
							label={m.fieldTransitionDuration}
							value={scene.transitionIn.durationMs}
							min={0}
							max={MAX_SCENE_DURATION_MS}
							step={100}
							integer
							disabled={playing}
							mixedText={m.mixed}
							invalidText={invalidText(m.fieldTransitionDuration)}
							oncommit={(durationMs) => updateTransition({ durationMs })}
						/>
					{/if}
					{#if scene.transitionIn?.kind === 'fade_color'}
						<!-- The picker gives #rrggbb only: it keeps the colour's alpha, which the opacity field sets (#rrggbbaa). -->
						{@const fadeColor = scene.transitionIn.color}
						{@const fadeOpacityLabel = formatMessage(m.variableOpacity, { label: m.fieldTransitionColor })}
						<ColorField
							label={m.fieldTransitionColor}
							value={fadeColor}
							mixedLabel={m.fieldTransitionColor}
							disabled={playing}
							onchange={(color) => updateTransition({ color: withAlpha(color, colorAlpha(fadeColor)) })}
						/>
						<NumberField
							label={fadeOpacityLabel}
							value={colorAlpha(fadeColor)}
							min={0}
							max={1}
							step={0.01}
							display={100}
							disabled={playing}
							mixedText={m.mixed}
							invalidText={invalidText(fadeOpacityLabel)}
							oncommit={(alpha) => updateTransition({ color: withAlpha(fadeColor, alpha) })}
						/>
					{/if}
					{#if scene.transitionIn && 'direction' in scene.transitionIn}
						{@render select(
							m.fieldTransitionDirection,
							scene.transitionIn.direction,
							TRANSITION_DIRECTIONS.map((direction) => ({ value: direction, label: directionLabel[direction] })),
							playing,
							(direction) => updateTransition({ direction })
						)}
					{/if}
					{#if scene.transitionIn && scene.transitionIn.kind !== 'cut' && scene.transitionIn.kind !== 'fade_color'}
						{@const transition = scene.transitionIn}
						<label class="cf-inspector__field">
							<span class="cf-inspector__label">{m.fieldTransitionEasing}</span>
							<select
								class="cf-inspector__select"
								disabled={playing}
								value={easingChoice(transition)}
								onchange={(event) => setTransitionEasing((event.currentTarget as HTMLSelectElement).value as EasingChoice)}
							>
								<option value="">{formatMessage(m.easingDefault, { easing: easingName(transitionEasing(withoutEasing(transition))) })}</option>
								{#each EASING_PRESETS as easing (easing)}<option value={easing}>{easingLabel[easing]}</option>{/each}
								{#if easingChoice(transition) === 'custom'}<option value="custom" disabled>{m.easingCustom}</option>{/if}
							</select>
						</label>
					{/if}
				</div>
			</section>
		{/if}
		{#if scene}
			{@const keyframedHint = cameraAnimated ? `${uid}-keyframed` : undefined}
			<section class="cf-inspector__section" aria-labelledby="{uid}-camera" data-cf-section="camera">
				{@render section(m.cameraSection, 'camera')}
				<div class="cf-inspector__grid">
					{@render checkbox(m.cameraEnable, cameraOn, playing, setCameraOn)}
					{#if cameraOn && cameraRect}
						{#each cameraFields as [key, label] (key)}
							<NumberField
								{label}
								value={Math.round(cameraRect[key] * 1e4) / 1e4}
								min={key === 'w' || key === 'h' ? 0.05 : 0}
								max={1}
								step={0.01}
								display={100}
								disabled={playing}
								mixedText={m.mixed}
								invalidText={invalidText(label)}
								keyframed={cameraAnimated}
								keyframedLabel={formatMessage(m.keyframedField, { label })}
								describedby={[keyframedHint, `${uid}-camera-hint`].filter(Boolean).join(' ')}
								oncommit={(value) => setCameraField(key, label, value)}
							/>
						{/each}
						<div class="cf-inspector__keynav cf-inspector__field--wide" data-cf-keynav="camera">
							<button type="button" class="cf-inspector__keynav-button" aria-label={formatMessage(m.keyframePrevious, { label: m.cameraFrame })} disabled={!cameraAnimated} onclick={() => seekCameraKeyframe(-1)}
								><span aria-hidden="true">◀</span></button
							>
							<button
								type="button"
								class="cf-inspector__keynav-button"
								aria-label={formatMessage(m.keyframeToggle, { label: m.cameraFrame })}
								aria-pressed={cameraKeyHere}
								disabled={playing}
								data-cf-keyframe-toggle="camera"
								onclick={() => run(() => editor.camera.toggleKeyframe())}><span aria-hidden="true">◆</span></button
							>
							<button type="button" class="cf-inspector__keynav-button" aria-label={formatMessage(m.keyframeNext, { label: m.cameraFrame })} disabled={!cameraAnimated} onclick={() => seekCameraKeyframe(1)}
								><span aria-hidden="true">▶</span></button
							>
						</div>
						{@render checkbox(m.cameraKeepAspect, cameraKeepAspect, playing, (on) => (cameraKeepAspect = on))}
						{#if Math.abs(cameraRect.w - cameraRect.h) > 1e-6}<p class="cf-inspector__note cf-inspector__field--wide" data-cf-camera-stretched="">{m.cameraStretched}</p>{/if}
						<p id="{uid}-camera-hint" class="cf-inspector__note cf-inspector__field--wide">{m.cameraHint}</p>
					{/if}
					<label class="cf-inspector__field">
						<span class="cf-inspector__label">{m.cameraPreset}</span>
						<select class="cf-inspector__select" disabled={playing} value={cameraPresetChoice} data-cf-camera-preset="" onchange={(event) => (cameraPresetChoice = (event.currentTarget as HTMLSelectElement).value as CameraPreset | '')}>
							<option value="" disabled>{m.cameraPresetChoose}</option>
							{#each CAMERA_PRESETS as preset (preset)}<option value={preset}>{m.cameraPresets[preset]}</option>{/each}
						</select>
					</label>
					<div class="cf-inspector__actions cf-inspector__field--wide">
						<button type="button" class="cf-inspector__button" disabled={playing || cameraPresetChoice === ''} data-cf-camera-apply="" onclick={() => applyCameraPreset(cameraPresetChoice === '' ? null : cameraPresetChoice)}>{m.cameraApplyPreset}</button>
						{#if storyboardPreset !== null}
							<button type="button" class="cf-inspector__button" disabled={playing} data-cf-camera-storyboard="" onclick={() => applyCameraPreset(storyboardPreset)}
								>{formatMessage(m.cameraApplyStoryboard, { move: m.cameraPresets[storyboardPreset] })}</button
							>
						{/if}
						{#if cameraOn}
							<button type="button" class="cf-inspector__button" disabled={playing} data-cf-camera-reset="" onclick={() => run(() => editor.camera.reset())}>{m.cameraReset}</button>
						{/if}
					</div>
				</div>
			</section>
		{/if}
		<section class="cf-inspector__section" aria-labelledby="{uid}-document" data-cf-section="document">
			{@render section(m.documentSection, 'document')}
			<div class="cf-inspector__grid">
				{@render text(m.fieldTitle, document.title, playing, 200, (title) => run(() => editor.commands.updateDocument({ title })))}
				<NumberField label={m.fieldWidth} value={document.width} min={1} max={MAX_CANVAS_SIDE} integer disabled={playing} mixedText={m.mixed} invalidText={invalidText(m.fieldWidth)} oncommit={(width) => run(() => editor.commands.updateDocument({ width }))} />
				<NumberField label={m.fieldHeight} value={document.height} min={1} max={MAX_CANVAS_SIDE} integer disabled={playing} mixedText={m.mixed} invalidText={invalidText(m.fieldHeight)} oncommit={(height) => run(() => editor.commands.updateDocument({ height }))} />
				{@render select(
					m.fieldFps,
					document.fps,
					FPS_VALUES.map((fps) => ({ value: fps, label: String(fps) })),
					playing,
					(fps) => run(() => editor.commands.updateDocument({ fps }))
				)}
				<ColorField label={m.fieldBackground} value={document.background} mixedLabel={m.fieldBackground} disabled={playing} onchange={(background) => run(() => editor.commands.updateDocument({ background }))} />
			</div>
		</section>
	{:else}
		<section class="cf-inspector__section" aria-labelledby="{uid}-element" data-cf-section="element">
			{@render section(single ? m.selectionSection : formatMessage(m.selectionCount, { count: nodes.length }), 'element')}
			{#if allLocked}<p class="cf-inspector__note">{m.lockedNote}</p>{/if}
			<div class="cf-inspector__grid">
				{@render text(m.fieldName, vf('name')?.value, playing, 200, (name) => editValue('name', name))}
				{@render checkbox(m.fieldVisible, vf('visible')?.value, playing, (on) => editValue('visible', on))}
				{@render checkbox(m.fieldLocked, vf('locked')?.value, playing, (on) => editValue('locked', on))}
				{#if !has.onlyAudio}
					{@render num('opacity', m.fieldOpacity)}
					{@render select(
						m.fieldBlendMode,
						vf('blendMode')?.value,
						BLEND_MODES.map((mode) => ({ value: mode, label: m.blendModes[mode] })),
						playing || allLocked,
						(mode) => editValue('blendMode', mode)
					)}
				{/if}
			</div>
		</section>

		{#if !has.onlyAudio}
		<section class="cf-inspector__section" aria-labelledby="{uid}-transform" data-cf-section="transform">
			{@render section(m.transformSection, 'transform')}
			<div class="cf-inspector__grid">
				{@render num('x', m.fieldX)}
				{@render num('y', m.fieldY)}
				{@render num('width', m.fieldWidth)}
				{@render num('height', m.fieldHeight)}
				{@render num('scaleX', m.fieldScaleX)}
				{@render num('scaleY', m.fieldScaleY)}
				{@render num('rotation', m.fieldRotation)}
				{@render num('skewX', m.fieldSkewX)}
				{@render num('skewY', m.fieldSkewY)}
				{@render num('anchorX', m.fieldAnchorX)}
				{@render num('anchorY', m.fieldAnchorY)}
			</div>
		</section>
		{/if}

		{#if nodes.some((node) => node.type === 'shape' && node.shape !== 'ellipse')}
			<section class="cf-inspector__section" aria-labelledby="{uid}-shape" data-cf-section="shape">
				{@render section(m.shapeSection, 'shape')}
				<div class="cf-inspector__grid">
					{@render num('cornerRadius', m.fieldCornerRadius)}
					{@render num('points', m.fieldPoints)}
					{@render num('innerRatio', m.fieldInnerRatio)}
				</div>
			</section>
		{/if}

		{#if has.paint}
			{@const paintLocked = editablePainted.length === 0}
			<section class="cf-inspector__section" aria-labelledby="{uid}-fill" data-cf-section="fill">
				{@render section(m.fillSection, 'fill')}
				<div class="cf-inspector__grid">
					{@render select(
						m.fieldFillType,
						fillType,
						[
							{ value: 'none' as FillType, label: m.fillNone },
							{ value: 'solid', label: m.fillSolid },
							{ value: 'linear', label: m.fillLinear },
							{ value: 'radial', label: m.fillRadial }
						],
						playing || paintLocked || fillBound,
						setFillType
					)}
					{@render binding(m.fieldFillVariable, fillBinding, colorVariables, 'fill', (name) => bindColor('fill', name))}
					{#if !single && fillBound}<p class="cf-inspector__note cf-inspector__field--wide" data-cf-bound-in-selection="fill">{m.boundInSelection}</p>{/if}
					{#if fillType === 'solid'}
						{@const fill = vf('fill')}
						<ColorField
							label={m.fieldFillColor}
							value={fill?.value}
							mixedLabel={mixedLabel(m.fieldFillColor)}
							disabled={playing || paintLocked || fillBound}
							oninput={(color) => editValue('fill', color, true)}
						/>
						{@render num('fillAlpha', m.fieldFillAlpha, fillBound)}
					{:else if fillType === 'linear' || fillType === 'radial'}
						{#if sharedGradient}
							{@const gradient = sharedGradient}
							{#if gradient.type === 'linear'}
								<NumberField
									label={m.fieldAngle}
									value={gradient.angle ?? 0}
									min={-360}
									max={360}
									disabled={playing || paintLocked}
									mixedText={m.mixed}
									invalidText={invalidText(m.fieldAngle)}
									oncommit={(angle) => setGradient({ ...gradient, angle }, 'gradient-angle')}
								/>
							{/if}
							{#each gradient.stops as stop, index (`${gradient.stops.length}:${index}`)}
								{@const colorLabel = formatMessage(m.fieldStopColor, { number: index + 1 })}
								{@const offsetLabel = formatMessage(m.fieldStopOffset, { number: index + 1 })}
								<ColorField label={colorLabel} value={stop.color} mixedLabel={colorLabel} disabled={playing || paintLocked} oninput={(color) => setStop(index, { color })} />
								<NumberField
									label={offsetLabel}
									value={stop.offset}
									min={0}
									max={1}
									step={0.01}
									display={100}
									disabled={playing || paintLocked}
									mixedText={m.mixed}
									invalidText={invalidText(offsetLabel)}
									oncommit={(offset) => setStop(index, { offset })}
								/>
							{/each}
						{:else}
							<p class="cf-inspector__note cf-inspector__field--wide">{m.gradientMixed}</p>
						{/if}
					{/if}
				</div>
			</section>

			{@const strokeColor = vf('strokeColor')}
			{@const stroked = strokeColor === undefined ? undefined : strokeColor.value === MIXED ? MIXED : strokeColor.value !== 'none'}
			<section class="cf-inspector__section" aria-labelledby="{uid}-stroke" data-cf-section="stroke">
				{@render section(m.strokeSection, 'stroke')}
				<div class="cf-inspector__grid">
					{@render checkbox(m.fieldStroke, stroked, playing || paintLocked || strokeBound, (on) => editValue('strokeColor', on ? '#000000' : 'none'))}
					{#if !single && strokeBound}<p class="cf-inspector__note cf-inspector__field--wide" data-cf-bound-in-selection="stroke">{m.boundInSelection}</p>{/if}
					{#if stroked !== false && strokeColor}
						<ColorField
							label={m.fieldStrokeColor}
							value={strokeColor.value === 'none' ? undefined : strokeColor.value}
							mixedLabel={mixedLabel(m.fieldStrokeColor)}
							disabled={playing || paintLocked || strokeBound}
							oninput={setStrokeColor}
						/>
						{@render binding(m.fieldStrokeVariable, strokeBinding, colorVariables, 'stroke', (name) => bindColor('stroke', name))}
						{@render num('strokeWidth', m.fieldStrokeWidth)}
						{@const dash = vf('strokeDash')}
						<!-- Hint and error sit outside the <label>, so they are never part of the field's name. -->
						<div class="cf-inspector__field">
							<label class="cf-inspector__label" for="{uid}-dash">{m.fieldStrokeDash}</label>
							<input
								id="{uid}-dash"
								type="text"
								class="cf-inspector__text"
								value={dash?.value === MIXED ? '' : (dash?.value ?? '')}
								placeholder={dash?.value === MIXED ? m.mixed : ''}
								disabled={playing || paintLocked}
								aria-invalid={dashInvalid ? 'true' : undefined}
								aria-errormessage={dashInvalid ? `${uid}-dash-error` : undefined}
								aria-describedby="{uid}-dash-hint"
								onkeydown={(event) => textKeydown(event, dash?.value === MIXED ? '' : (dash?.value ?? ''), () => (dashInvalid = false))}
								onchange={(event) => setDash(event.currentTarget as HTMLInputElement)}
							/>
							<span id="{uid}-dash-hint" class="cf-inspector__hint">{m.dashHint}</span>
							{#if dashInvalid}<span id="{uid}-dash-error" class="cf-inspector__error">{formatMessage(m.invalidDash, { label: m.fieldStrokeDash })}</span>{/if}
						</div>
						{@render select(
							m.fieldStrokeCap,
							vf('strokeCap')?.value,
							[
								{ value: 'butt' as const, label: m.capButt },
								{ value: 'round' as const, label: m.capRound }
							],
							playing || paintLocked,
							(cap) => editValue('strokeCap', cap)
						)}
						{@render select(
							m.fieldStrokeJoin,
							vf('strokeJoin')?.value,
							[
								{ value: 'miter' as const, label: m.joinMiter },
								{ value: 'round' as const, label: m.capRound }
							],
							playing || paintLocked,
							(join) => editValue('strokeJoin', join)
						)}
					{/if}
				</div>
			</section>
		{/if}

		{#if has.text && textStyle}
			{@const style = textStyle}
			<!-- data-cf-text-toolbar: focusing these fields keeps an inline text session open (CF-204). -->
			<section class="cf-inspector__section" aria-labelledby="{uid}-text" data-cf-section="text" data-cf-text-toolbar="">
				{@render section(m.textSection, 'text')}
				{#if textEditing !== null}<p class="cf-inspector__note">{m.textTarget}</p>{/if}
				<div class="cf-inspector__grid">
					{@render select(
						m.fieldFontFamily,
						style.fontFamily,
						fontFamilies.map((family) => ({ value: family, label: family })),
						playing || allLocked,
						(fontFamily) => styleText({ fontFamily })
					)}
					<NumberField
						label={m.fieldFontSize}
						value={style.fontSize}
						min={MIN_FONT_SIZE}
						max={MAX_FONT_SIZE}
						disabled={playing || allLocked}
						mixedText={m.mixed}
						invalidText={invalidText(m.fieldFontSize)}
						oncommit={(fontSize) => styleText({ fontSize: Math.round(fontSize * 100) / 100 })}
					/>
					{@render select(
						m.fieldFontWeight,
						style.fontWeight,
						weights.map((weight) => ({ value: weight, label: String(weight) })),
						playing || allLocked,
						(fontWeight) => styleText({ fontWeight })
					)}
					{@render checkbox(m.fieldItalic, style.italic, playing || allLocked, (italic) => styleText({ italic }))}
					<ColorField
						label={m.fieldTextFill}
						value={style.fill}
						mixedLabel={mixedLabel(m.fieldTextFill)}
						disabled={playing || allLocked || (textEditing === null && textFillBound)}
						onchange={(fill) => styleText({ fill })}
					/>
					{#if textEditing === null}{@render binding(m.fieldTextFillVariable, textFillBinding, colorVariables, 'text-fill', (name) => bindColor('fill', name))}{/if}
					{#if textEditing === null && !single && textFillBound}<p class="cf-inspector__note cf-inspector__field--wide" data-cf-bound-in-selection="text-fill">{m.boundInSelection}</p>{/if}
					<NumberField
						label={m.fieldLetterSpacing}
						value={style.letterSpacing}
						min={-1000}
						max={1000}
						step={0.5}
						disabled={playing || allLocked}
						mixedText={m.mixed}
						invalidText={invalidText(m.fieldLetterSpacing)}
						oncommit={(letterSpacing) => styleText({ letterSpacing })}
					/>
					{@render num('lineHeight', m.fieldLineHeight)}
					{@render select(
						m.fieldAlign,
						vf('align')?.value,
						[
							{ value: 'left' as const, label: m.alignLeft },
							{ value: 'center' as const, label: m.alignCenter },
							{ value: 'right' as const, label: m.alignRight },
							{ value: 'justify' as const, label: m.alignJustify }
						],
						playing || allLocked,
						(align) => editValue('align', align)
					)}
					{@render checkbox(m.fieldAutoHeight, vf('autoHeight')?.value, playing || allLocked, (on) => editValue('autoHeight', on))}
				</div>
			</section>
		{/if}

		{#if has.image}
			{@const tinted = tint === undefined ? undefined : tint.value === MIXED ? MIXED : tint.value !== 'none'}
			<section class="cf-inspector__section" aria-labelledby="{uid}-image" data-cf-section="image">
				{@render section(m.imageSection, 'image')}
				<div class="cf-inspector__grid">
					{@render select(
						m.fieldFit,
						vf('fit')?.value,
						[
							{ value: 'fill' as const, label: m.fitFill },
							{ value: 'contain' as const, label: m.fitContain },
							{ value: 'cover' as const, label: m.fitCover }
						],
						playing || allLocked,
						(fit) => editValue('fit', fit)
					)}
					{@render binding(m.fieldImageVariable, imageVariable, imageVariables, 'image', bindImage)}
					{@render checkbox(m.fieldTintOn, tinted, playing || allLocked, (on) => editValue('tint', on ? '#ffffff' : 'none'))}
					{#if tinted !== false && tint}
						<ColorField
							label={m.fieldTint}
							value={tint.value === 'none' ? undefined : tint.value}
							mixedLabel={mixedLabel(m.fieldTint)}
							disabled={playing || allLocked}
							oninput={(color) => editValue('tint', color, true)}
						/>
					{/if}
					{#if single?.type === 'image'}
						{@const image = single}
						<div class="cf-inspector__actions cf-inspector__field--wide">
							<button type="button" class="cf-inspector__button" disabled={playing || allLocked} data-cf-edit-crop="" onclick={() => editor.beginCrop(image.id)}>{m.editCrop}</button>
							<button
								type="button"
								class="cf-inspector__button"
								disabled={playing || allLocked || image.crop === undefined}
								onclick={(event) => {
									editor.resetCrop(image.id);
									void keepFocus(event, () => root?.querySelector<HTMLElement>('[data-cf-edit-crop]'));
								}}>{m.removeCrop}</button
							>
						</div>
					{/if}
				</div>
			</section>
		{/if}

		{#if has.video}
			<section class="cf-inspector__section" aria-labelledby="{uid}-video" data-cf-section="video">
				{@render section(m.videoSection, 'video')}
				<div class="cf-inspector__grid">
					{@render num('trimInMs', m.fieldTrimIn)}
					{@render num('trimOutMs', m.fieldTrimOut, false, `${uid}-trim-out-hint`)}
					{@render num('playbackRate', m.fieldPlaybackRate)}
					{@render checkbox(m.fieldLoop, vf('loop')?.value, playing || allLocked, (on) => editValue('loop', on))}
					{@render checkbox(m.fieldMuted, vf('muted')?.value, playing || allLocked, (on) => editValue('muted', on))}
					{@render num('volume', m.fieldVolume)}
					{@render num('fadeInMs', m.fieldFadeIn)}
					{@render num('fadeOutMs', m.fieldFadeOut)}
					{#if single?.type === 'video'}
						{@const video = single}
						{@const blocker = cropBlocker(document, video.id)}
						<div class="cf-inspector__actions cf-inspector__field--wide">
							<button
								type="button"
								class="cf-inspector__button"
								disabled={playing || allLocked || blocker !== null}
								title={blocker === 'no-source-size' ? m.cropNeedsSize : undefined}
								data-cf-edit-crop=""
								onclick={() => editor.beginCrop(video.id)}>{m.editCrop}</button
							>
							<button
								type="button"
								class="cf-inspector__button"
								disabled={playing || allLocked || video.crop === undefined}
								onclick={(event) => {
									editor.resetCrop(video.id);
									void keepFocus(event, () => root?.querySelector<HTMLElement>('[data-cf-edit-crop]'));
								}}>{m.removeCrop}</button
							>
						</div>
					{/if}
					<p id="{uid}-trim-out-hint" class="cf-inspector__note cf-inspector__field--wide">{m.trimOutHint}</p>
				</div>
			</section>
		{/if}

		{#if has.audio && !has.video}
			<section class="cf-inspector__section" aria-labelledby="{uid}-audio" data-cf-section="audio">
				{@render section(m.audioSection, 'audio')}
				<div class="cf-inspector__grid">
					{@render num('trimInMs', m.fieldTrimIn)}
					{@render num('trimOutMs', m.fieldTrimOut, false, `${uid}-audio-trim-out-hint`)}
					{@render num('volume', m.fieldVolume)}
					{@render num('fadeInMs', m.fieldFadeIn)}
					{@render num('fadeOutMs', m.fieldFadeOut)}
					<p id="{uid}-audio-trim-out-hint" class="cf-inspector__note cf-inspector__field--wide">{m.audioTrimOutHint}</p>
				</div>
			</section>
		{/if}

		{#if has.model3d}
			{@const color = vf('materialColor')}
			{@const colored = color === undefined ? undefined : color.value === MIXED ? MIXED : color.value !== 'none'}
			{@const clip = vf('clipName')}
			<section class="cf-inspector__section" aria-labelledby="{uid}-model3d" data-cf-section="model3d">
				{@render section(m.model3dSection, 'model3d')}
				<div class="cf-inspector__grid">
					{#if single?.type === 'model3d'}
						{@const source = single.source}
						<p class="cf-inspector__note cf-inspector__field--wide" data-cf-model3d-source="">
							{m.fieldModelSource}: {source.kind === 'primitive' ? m.elementKinds[source.shape] : single.name || source.assetId}
						</p>
						{#if model3dInfo?.state === 'loading'}
							<p class="cf-inspector__note cf-inspector__field--wide" role="status">{m.model3dLoading}</p>
						{:else if model3dInfo?.state === 'error'}
							<p class="cf-inspector__note cf-inspector__field--wide" role="status" data-cf-model3d-error="">{formatMessage(m.model3dFailed, { error: model3dDrawErrorText(model3dInfo.error, m, MAX_MODEL3D_FILE_BYTES) })}</p>
						{:else if model3dInfo?.state === 'ready' && model3dInfo.warnings.length > 0}
							<p class="cf-inspector__note cf-inspector__field--wide" data-cf-model3d-warnings="">{model3dWarningsText(model3dInfo.warnings, m)}</p>
						{/if}
					{/if}
					{@render num('rotX', m.fieldRotX)}
					{@render num('rotY', m.fieldRotY)}
					{@render num('rotZ', m.fieldRotZ)}
					{@render select(
						m.fieldSpinAxis,
						vf('spinAxis')?.value,
						[
							{ value: 'x' as const, label: m.axisX },
							{ value: 'y' as const, label: m.axisY },
							{ value: 'z' as const, label: m.axisZ }
						],
						playing || allLocked,
						(axis) => editValue('spinAxis', axis)
					)}
					{@render num('spinSpeed', m.fieldSpinSpeed)}
					{@render num('fov', m.fieldFov)}
					{@render num('cameraDistance', m.fieldCameraDistance)}
					{@render select(
						m.fieldEnvironment,
						vf('environment')?.value,
						[
							{ value: 'room' as const, label: m.environmentRoom },
							{ value: 'none' as const, label: m.environmentNone }
						],
						playing || allLocked,
						(environment) => editValue('environment', environment)
					)}
					{@render checkbox(m.fieldMaterialColorOn, colored, playing || allLocked, (on) => editValue('materialColor', on ? '#ffffff' : 'none'))}
					{#if colored !== false && color}
						<ColorField
							label={m.fieldMaterialColor}
							value={color.value === 'none' ? undefined : color.value}
							mixedLabel={mixedLabel(m.fieldMaterialColor)}
							disabled={playing || allLocked}
							oninput={(value) => editValue('materialColor', value.slice(0, 7), true)}
						/>
					{/if}
					{@render num('metalness', m.fieldMetalness)}
					{@render num('roughness', m.fieldRoughness)}
					{@render checkbox(m.fieldWireframe, vf('wireframe')?.value, playing || allLocked, (on) => editValue('wireframe', on))}
					{#if clip && single?.type === 'model3d' && model3dInfo && model3dInfo.clips.length > 0}
						{@const names = model3dInfo.clips}
						{@const current = clip.value === MIXED ? '' : clip.value}
						{@render select(
							m.fieldClip,
							clip.value,
							[{ value: '', label: m.clipFirst }, ...names.map((name) => ({ value: name, label: name })), ...(current !== '' && !names.includes(current) ? [{ value: current, label: current }] : [])],
							playing || allLocked,
							(name) => editValue('clipName', name)
						)}
					{/if}
				</div>
			</section>
		{/if}

		{#if has.svg}
			<section class="cf-inspector__section" aria-labelledby="{uid}-svg" data-cf-section="svg">
				{@render section(m.svgSection, 'svg')}
				<div class="cf-inspector__grid">
					{@render select(
						m.fieldRenderMode,
						vf('mode')?.value,
						[
							{ value: 'vector' as const, label: m.modeVector },
							{ value: 'texture' as const, label: m.modeTexture }
						],
						playing || allLocked,
						(mode) => editValue('mode', mode)
					)}
				</div>
				{#if single?.type === 'svg'}
					<SvgColors
						{editor}
						node={single}
						{m}
						disabled={playing || allLocked}
						onerror={(error) => (status = formatMessage(m.editFailed, { error }))}
						class="cf-inspector__swatches"
						fieldClass="cf-inspector__swatch"
						buttonClass="cf-inspector__button"
					/>
					<button
						type="button"
						class="cf-inspector__button"
						disabled={playing || allLocked || convertingSvg}
						data-cf-convert-svg-layers=""
						onclick={() => void convertSvgToEditableLayers(single.id)}
					>
						{m.convertSvgToLayers}
					</button>
				{/if}
			</section>
		{/if}

		{#if has.procedural}
			<section class="cf-inspector__section" aria-labelledby="{uid}-procedural" data-cf-section="procedural">
				{@render section(m.proceduralSection, 'procedural')}
				{#if single?.type === 'procedural'}
					{@const proc = single}
					{@const locked = playing || isLocked(proc.id)}
					<div class="cf-inspector__grid">
						{@render select(
							m.fieldProceduralPreset,
							proc.preset,
							PROCEDURAL_PRESETS.map((preset) => ({ value: preset, label: m.proceduralPresets[preset] })),
							locked,
							(preset) => run(() => editor.commands.setProceduralPreset(proc.id, preset))
						)}
						<div class="cf-inspector__animatable">
							<NumberField
								label={m.fieldSeed}
								value={proc.seed}
								min={-2147483648}
								max={2147483647}
								step={1}
								integer
								disabled={locked}
								mixedText={m.mixed}
								invalidText={invalidText(m.fieldSeed)}
								oncommit={(seed) => run(() => editor.commands.setProceduralSeed(proc.id, seed))}
							/>
							<button
								type="button"
								class="cf-inspector__button"
								aria-label={m.reseedLabel}
								disabled={locked}
								data-cf-reseed=""
								onclick={() => run(() => editor.commands.setProceduralSeed(proc.id, nextSeed(proc.seed), { coalesce: false }))}>{m.reseed}</button
							>
						</div>
						{#each Object.entries(PROCEDURAL_PARAMS[proc.preset]) as [key, spec] (`${proc.preset}:${key}`)}
							{@const label = paramLabel(key)}
							{@const value = proceduralParam(proc, key)}
							{#if spec.type === 'number'}
								<NumberField
									{label}
									value={Number(value)}
									min={spec.min}
									max={spec.max}
									step={spec.step}
									integer={spec.integer ?? false}
									display={PERCENT_PARAMS.has(key) ? 100 : 1}
									disabled={locked}
									mixedText={m.mixed}
									invalidText={invalidText(label)}
									oncommit={(next) => setParam(proc, key, next)}
								/>
							{:else if spec.type === 'color'}
								<ColorField {label} value={String(value)} mixedLabel={label} disabled={locked} oninput={(color) => setParam(proc, key, color)} />
							{:else if spec.type === 'choice'}
								{@render select(label, String(value), spec.options.map((option) => ({ value: option, label: optionLabel(option) })), locked, (option) => setParam(proc, key, option))}
							{:else if spec.type === 'text'}
								{@render select(label, String(value), labelFonts(String(value)).map((family) => ({ value: family, label: family })), locked, (family) => setParam(proc, key, family))}
							{:else}
								{@const current = String(value)}
								{@const invalid = Object.hasOwn(listInvalid, key) ? listInvalid[key] : undefined}
								<div class="cf-inspector__field cf-inspector__field--wide">
									<label class="cf-inspector__label" for="{uid}-param-{key}">{label}</label>
									<input
										id="{uid}-param-{key}"
										type="text"
										class="cf-inspector__text"
										value={current}
										disabled={locked}
										maxlength={MAX_PROCEDURAL_STRING + 100}
										data-cf-param={key}
										aria-invalid={invalid !== undefined ? 'true' : undefined}
										aria-errormessage={invalid !== undefined ? `${uid}-param-${key}-error` : undefined}
										aria-describedby="{uid}-param-{key}-hint"
										onkeydown={(event) => textKeydown(event, current, () => clearListInvalid(key))}
										onchange={(event) => setList(proc, key, spec, (event.currentTarget as HTMLInputElement).value)}
									/>
									<span id="{uid}-param-{key}-hint" class="cf-inspector__hint">{listHint(spec)}</span>
									{#if invalid !== undefined}<span id="{uid}-param-{key}-error" class="cf-inspector__error">{invalid}</span>{/if}
								</div>
							{/if}
						{/each}
						{#if proc.preset === 'spectrum'}<p class="cf-inspector__note cf-inspector__field--wide">{m.spectrumSynthetic}</p>{/if}
					</div>
				{:else}
					<p class="cf-inspector__note">{m.proceduralOneOnly}</p>
				{/if}
			</section>
		{/if}

		{#if !has.onlyAudio}
		<section class="cf-inspector__section" aria-labelledby="{uid}-filters" data-cf-section="filters">
			{@render section(m.filtersSection, 'filters')}
			{#if !single}
				<p class="cf-inspector__note">{m.filtersOneOnly}</p>
			{:else}
				{@const locked = playing || filtersLocked}
				{#if filters.length === 0}<p class="cf-inspector__note">{m.noFilters}</p>{/if}
				<ol class="cf-inspector__filters">
					{#each filters as filter, index (`${filtersEpoch}:${filters.length}:${filter.type}:${index}`)}
						{@const label = filterLabel(filter, index)}
						<li class="cf-inspector__filter" aria-label={label} data-cf-filter={filter.type}>
							<div class="cf-inspector__filter-head">
								<span class="cf-inspector__filter-name" aria-hidden="true">{label}</span>
								<button type="button" class="cf-inspector__icon-button" aria-label={formatMessage(m.moveFilterUp, { filter: label })} disabled={locked || index === 0} onclick={() => moveFilter(index, -1)}>↑</button>
								<button
									type="button"
									class="cf-inspector__icon-button"
									aria-label={formatMessage(m.moveFilterDown, { filter: label })}
									disabled={locked || index === filters.length - 1}
									onclick={() => moveFilter(index, 1)}>↓</button
								>
								<button type="button" class="cf-inspector__icon-button" aria-label={formatMessage(m.removeFilter, { filter: label })} disabled={locked}
									onclick={(event) => {
										matrixInvalid = null;
										filtersEpoch++;
										withFilter((id) => editor.commands.removeFilter(id, index));
										void keepFocus(event, () => root?.querySelector<HTMLElement>('[data-cf-new-filter]'));
									}}>✕</button
								>
							</div>
							<div class="cf-inspector__grid">
								{#if filter.type === 'blur'}
									{@const keyframed = isAnimated(filter.strength)}
									<div class="cf-inspector__animatable">
<NumberField
										label={m.fieldBlurStrength}
										value={Math.round(sampleNumber(filter.strength, sampleMs) * 10_000) / 10_000}
										min={0}
										max={MAX_FILTER_BLUR}
										disabled={locked}
										mixedText={m.mixed}
										invalidText={invalidText(m.fieldBlurStrength)}
										{keyframed}
										keyframedLabel={formatMessage(m.keyframedField, { label: m.fieldBlurStrength })}
										describedby={keyframed ? `${uid}-keyframed` : undefined}
										oncommit={(value) => setBlur(index, filter, value)}
									/>
									{@render keyNav([single.id], `filters.${index}.strength`, m.fieldBlurStrength, keyframed, locked)}
</div>
								{:else if filter.type === 'color_matrix'}
									<div class="cf-inspector__field cf-inspector__field--wide">
										<label class="cf-inspector__label" for="{uid}-matrix-{index}">{m.fieldMatrix}</label>
										<textarea
											id="{uid}-matrix-{index}"
											class="cf-inspector__text cf-inspector__matrix"
											rows="4"
											disabled={locked}
											aria-invalid={matrixInvalid === index ? 'true' : undefined}
											aria-errormessage={matrixInvalid === index ? `${uid}-matrix-error-${index}` : undefined}
											value={filter.matrix.join(' ')}
											onchange={(event) => setMatrix(index, (event.currentTarget as HTMLTextAreaElement).value)}
										></textarea>
										{#if matrixInvalid === index}<span id="{uid}-matrix-error-{index}" class="cf-inspector__error">{formatMessage(m.invalidMatrix, { label: m.fieldMatrix })}</span>{/if}
									</div>
								{:else}
									{#if filter.type === 'drop_shadow' || filter.type === 'chroma_key'}
										{@const colorLabel = filter.type === 'drop_shadow' ? m.fieldShadowColor : m.fieldKeyColor}
										<ColorField label={colorLabel} value={filter.color} mixedLabel={colorLabel} disabled={locked} onchange={(color) => updateFilter(index, { color })} />
									{/if}
									{#each filterNumbersOf(filter) as spec (spec.key)}
										<NumberField
											label={spec.label}
											value={((filter as unknown as Record<string, number | undefined>)[spec.key]) ?? spec.fallback}
											min={spec.min}
											max={spec.max}
											step={spec.step}
											display={spec.display ?? 1}
											disabled={locked}
											mixedText={m.mixed}
											invalidText={invalidText(spec.label)}
											oncommit={(value) => updateFilter(index, { [spec.key]: value })}
										/>
									{/each}
								{/if}
							</div>
						</li>
					{/each}
				</ol>
				<div class="cf-inspector__actions">
					<label class="cf-inspector__field">
						<span class="cf-inspector__label">{m.fieldFilterType}</span>
						<select class="cf-inspector__select" bind:value={newFilter} disabled={locked || filters.length >= MAX_FILTERS} data-cf-new-filter="">
							{#each FILTER_TYPES as type (type)}<option value={type}>{m.filterNames[type]}</option>{/each}
						</select>
					</label>
					<button
						type="button"
						class="cf-inspector__button"
						disabled={locked || filters.length >= MAX_FILTERS}
						aria-describedby={filters.length >= MAX_FILTERS ? `${uid}-filters-full` : undefined}
						onclick={() => withFilter((id) => editor.commands.addFilter(id, defaultFilter(newFilter)))}>{m.addFilter}</button
					>
				</div>
				{#if filters.length >= MAX_FILTERS}<p id="{uid}-filters-full" class="cf-inspector__note">{formatMessage(m.filtersFull, { count: MAX_FILTERS })}</p>{/if}
			{/if}
		</section>

		<section class="cf-inspector__section" aria-labelledby="{uid}-effects" data-cf-section="effects">
			{@render section(m.effectsSection, 'effects')}
			{#if !single}
				<p class="cf-inspector__note">{m.effectsOneOnly}</p>
			{:else}
				{@const effects = single.effects ?? []}
				{@const locked = playing || isLocked(single.id)}
				{@const isText = single.type === 'text'}
				{#if effects.length === 0}<p class="cf-inspector__note">{m.noEffects}</p>{/if}
				<ol class="cf-inspector__filters">
					{#each effects as effect, index (`${effectsEpoch}:${effects.length}:${index}`)}
						{@const label = effectLabel(effect, index)}
						{@const range = EFFECT_AMOUNT_RANGES[effect.preset]}
						{@const amount = amountSpec(effect.preset)}
						{@const durationLabel = effect.phase === 'loop' ? m.fieldEffectPeriod : m.fieldEffectDuration}
						<li class="cf-inspector__filter" aria-label={label} data-cf-effect={`${effect.phase}:${effect.preset}`}>
							<div class="cf-inspector__filter-head">
								<span class="cf-inspector__filter-name" aria-hidden="true">{label}</span>
								<button type="button" class="cf-inspector__icon-button" aria-label={formatMessage(m.moveEffectUp, { effect: label })} disabled={locked || index === 0} onclick={() => moveEffect(effects, index, -1)}>↑</button>
								<button
									type="button"
									class="cf-inspector__icon-button"
									aria-label={formatMessage(m.moveEffectDown, { effect: label })}
									disabled={locked || index === effects.length - 1}
									onclick={() => moveEffect(effects, index, 1)}>↓</button
								>
								<button
									type="button"
									class="cf-inspector__icon-button"
									aria-label={formatMessage(m.removeEffect, { effect: label })}
									disabled={locked}
									onclick={(event) => {
										effectsEpoch++;
										withEffects((id) => editor.commands.removeEffect(id, index));
										void keepFocus(event, () => root?.querySelector<HTMLElement>('[data-cf-new-effect-phase]'));
									}}>✕</button
								>
							</div>
							<div class="cf-inspector__grid">
								{@render select(
									m.fieldEffectPhase,
									effect.phase,
									(['in', 'loop', 'out'] as const).map((phase) => ({ value: phase, label: m.effectPhases[phase] })),
									locked,
									(phase) => setEffectPhase(effect, index, phase)
								)}
								{@render select(
									m.fieldEffectPreset,
									effect.preset,
									EFFECT_PHASE_PRESETS[effect.phase].map((preset) => ({ value: preset, label: m.effectPresets[preset] })),
									locked,
									(preset) => updateEffect(index, { preset, amount: undefined })
								)}
								<NumberField
									label={durationLabel}
									value={effectDuration(effect)}
									min={0}
									max={MAX_EFFECT_MS}
									step={100}
									integer
									disabled={locked}
									mixedText={m.mixed}
									invalidText={invalidText(durationLabel)}
									oncommit={(durationMs) => updateEffect(index, { durationMs })}
								/>
								<NumberField
									label={m.fieldEffectDelay}
									value={effect.delayMs ?? 0}
									min={0}
									max={MAX_EFFECT_MS}
									step={100}
									integer
									disabled={locked}
									mixedText={m.mixed}
									invalidText={invalidText(m.fieldEffectDelay)}
									oncommit={(delayMs) => updateEffect(index, { delayMs: delayMs === 0 ? undefined : delayMs })}
								/>
								{#if range}
									<NumberField
										label={m.fieldEffectAmount}
										value={effectAmount(effect)}
										min={range[0]}
										max={range[1]}
										step={amount.step}
										display={amount.display}
										disabled={locked}
										mixedText={m.mixed}
										invalidText={invalidText(m.fieldEffectAmount)}
										oncommit={(value) => updateEffect(index, { amount: value })}
									/>
								{/if}
								{#if effect.preset === 'typewriter' && !isText}<p class="cf-inspector__note cf-inspector__field--wide">{m.typewriterTextOnly}</p>{/if}
							</div>
						</li>
					{/each}
				</ol>
				<div class="cf-inspector__actions">
					<div class="cf-inspector__field">
						<label class="cf-inspector__label" for="{uid}-new-effect-phase">{m.fieldEffectPhase}</label>
						<select
							id="{uid}-new-effect-phase"
							class="cf-inspector__select"
							value={newEffectPhase}
							disabled={locked || effects.length >= MAX_EFFECTS}
							data-cf-new-effect-phase=""
							onchange={(event) => setNewEffectPhase((event.currentTarget as HTMLSelectElement).value as EffectRef['phase'])}
						>
							{#each ['in', 'loop', 'out'] as const as phase (phase)}<option value={phase}>{m.effectPhases[phase]}</option>{/each}
						</select>
					</div>
					<div class="cf-inspector__field">
						<label class="cf-inspector__label" for="{uid}-new-effect-preset">{m.fieldEffectPreset}</label>
						<select id="{uid}-new-effect-preset" class="cf-inspector__select" bind:value={newEffectPreset} disabled={locked || effects.length >= MAX_EFFECTS} data-cf-new-effect-preset="">
							{#each newEffectPresets as preset (preset)}<option value={preset}>{m.effectPresets[preset]}</option>{/each}
						</select>
					</div>
					<button
						type="button"
						class="cf-inspector__button"
						disabled={locked || effects.length >= MAX_EFFECTS}
						aria-describedby={effects.length >= MAX_EFFECTS ? `${uid}-effects-full` : undefined}
						data-cf-add-effect=""
						onclick={addEffect}>{m.addEffect}</button
					>
				</div>
				{#if effects.length >= MAX_EFFECTS}<p id="{uid}-effects-full" class="cf-inspector__note">{formatMessage(m.effectsFull, { count: MAX_EFFECTS })}</p>{/if}
			{/if}
		</section>

		<section class="cf-inspector__section" aria-labelledby="{uid}-mask" data-cf-section="mask">
			{@render section(m.maskSection, 'mask')}
			{#if single}
				{@const masks = nodesMaskedBy(document, single.id).length}
				{#if single.mask}<p class="cf-inspector__note">{formatMessage(m.maskedBy, { name: nameById(single.mask.nodeId) })}</p>
				{:else if masks > 0}<p class="cf-inspector__note">{formatMessage(m.masksOthers, { count: masks })}</p>
				{:else}<p class="cf-inspector__note">{m.maskNone}</p>{/if}
			{:else if sharedMask}
				<p class="cf-inspector__note">{formatMessage(m.maskedBy, { name: nameById(sharedMask.nodeId) })}</p>
			{/if}
			<div class="cf-inspector__grid">
				{#if maskedNodes.length > 0}
					{@render checkbox(m.fieldInverseMask, inverse, playing || allLocked, setInverse)}
				{/if}
				<div class="cf-inspector__actions cf-inspector__field--wide">
					<button type="button" class="cf-inspector__button" disabled={playing || !canMaskWithTop} data-cf-mask-top="" onclick={() => run(() => editor.commands.useAsMask(selection))}>{m.maskWithTop}</button>
					<button
						type="button"
						class="cf-inspector__button"
						disabled={playing || !canReleaseMask}
						onclick={(event) => {
							run(() => editor.commands.releaseMask(selection));
							void keepFocus(event, () => root?.querySelector<HTMLElement>('[data-cf-mask-top]'));
						}}>{m.maskRemove}</button
					>
				</div>
			</div>
		</section>
		{#if aiProvenance}
			<section class="cf-inspector__section" aria-labelledby="{uid}-ai-provenance" data-cf-section="ai-provenance">
				{@render section(m.aiProvenanceTitle, 'ai-provenance')}
				<dl class="cf-inspector__provenance">
					{#if aiProvenance.model}
						<dt>{m.aiProvenanceModel}</dt>
						<dd>{aiProvenance.model}</dd>
					{/if}
					{#if aiProvenance.resolution}
						<dt>{m.aiProvenanceResolution}</dt>
						<dd>{aiProvenance.resolution}</dd>
					{/if}
					{#if aiProvenance.prompt}
						<dt>{m.aiProvenancePrompt}</dt>
						<dd>{aiProvenance.prompt}</dd>
					{/if}
				</dl>
			</section>
		{/if}
		{/if}
	{/if}
	{/key}
	{#if extra}
		{@render extra()}
	{/if}
	<p class="cf-inspector__status" role="status">{status}</p>
</section>

<style>
	.cf-inspector {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
		color: var(--cf-ink, #1b1d22);
	}

	.cf-inspector__title {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: var(--cf-muted, #575d6b);
	}

	.cf-inspector__section {
		display: grid;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid var(--cf-border, #c9cdd6);
	}

	.cf-inspector__provenance {
		margin: 0;
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 4px 8px;
		font-size: 0.75rem;
	}

	.cf-inspector__provenance dt {
		color: var(--cf-muted, #575d6b);
		font-weight: 600;
	}

	.cf-inspector__provenance dd {
		margin: 0;
		word-break: break-word;
	}

	.cf-inspector__section-title {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
	}

	.cf-inspector__grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 6px 8px;
		align-items: end;
	}

	.cf-inspector__field {
		display: grid;
		gap: 2px;
		min-width: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-inspector__field--wide {
		grid-column: 1 / -1;
	}

	.cf-inspector__label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cf-inspector__text,
	.cf-inspector__select {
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

	.cf-inspector__matrix {
		font-family: ui-monospace, monospace;
		resize: vertical;
	}

	.cf-inspector__text[aria-invalid='true'] {
		border-color: var(--cf-danger, #b3261e);
		box-shadow: inset 0 0 0 1px var(--cf-danger, #b3261e);
	}

	.cf-inspector__check {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		font-size: 0.8125rem;
	}

	.cf-inspector__error {
		color: var(--cf-danger, #b3261e);
		font-size: 0.75rem;
	}

	.cf-inspector__hint,
	.cf-inspector__note,
	.cf-inspector__status {
		margin: 0;
		color: var(--cf-muted, #575d6b);
		font-size: 0.75rem;
	}

	.cf-inspector__actions {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 6px;
	}

	.cf-inspector__button,
	.cf-inspector__icon-button {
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

	.cf-inspector__animatable {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.cf-inspector__keynav {
		display: flex;
		gap: 2px;
		justify-self: start;
	}

	.cf-inspector__keynav-button {
		min-width: 24px;
		min-height: 24px;
		padding: 0 4px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
		color: var(--cf-muted, #575d6b);
		font: inherit;
		font-size: 0.6875rem;
		cursor: pointer;
	}

	.cf-inspector__keynav-button[aria-pressed='true'] {
		border-color: var(--cf-accent, #3446c7);
		color: var(--cf-accent, #3446c7);
	}

	.cf-inspector__keynav-button:disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}

	.cf-inspector__keynav-button:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-inspector__icon-button {
		min-width: 28px;
		padding: 2px 6px;
	}

	.cf-inspector__button:disabled,
	.cf-inspector__icon-button:disabled,
	.cf-inspector__select:disabled,
	.cf-inspector__text:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.cf-inspector__button:focus-visible,
	.cf-inspector__icon-button:focus-visible,
	.cf-inspector__select:focus-visible,
	.cf-inspector__text:focus-visible,
	.cf-inspector__check input:focus-visible {
		outline: 2px solid var(--cf-focus, #1a5fd1);
		outline-offset: 1px;
	}

	.cf-inspector__filters {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.cf-inspector__filter {
		display: grid;
		gap: 4px;
		padding: 6px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 6px;
	}

	.cf-inspector__filter-head {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.cf-inspector__filter-name {
		flex: 1 1 auto;
		min-width: 0;
		font-size: 0.8125rem;
		font-weight: 600;
	}

	.cf-inspector :global(.cf-inspector__swatches) {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}

	.cf-inspector :global(.cf-inspector__swatch) {
		width: 32px;
		height: 28px;
		padding: 1px;
		border: 1px solid var(--cf-border, #c9cdd6);
		border-radius: 4px;
		background: var(--cf-panel, #ffffff);
	}

	.cf-inspector__hidden {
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
