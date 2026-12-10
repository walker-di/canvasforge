/**
 * Serializable multi-turn {@link AiSessionState} helpers (create, append, branch, reset)
 * and {@link StylePreset} registry / lookup helpers.
 *
 * Pure immutable data functions — safe to serialize directly into `CFDocument.meta`.
 */

import type { GeminiImageResolution } from './models.js';
import type { AiOperationKind, AiSessionState, AiSessionTurn, Nb3AspectRatio, StylePreset } from './types.js';

/** Options for {@link createAiSession}. */
export interface CreateAiSessionOptions {
	/** Unique session identifier. */
	readonly id: string;
	/** Provider identifier. Default `'nano-banana-3'`. */
	readonly provider?: string | undefined;
	/** Model identifier. Default `'gemini-nano-banana-3'`. */
	readonly model?: string | undefined;
	/** Optional active {@link StylePreset.id}. */
	readonly stylePresetId?: string | undefined;
}

/** Create an empty serializable {@link AiSessionState}. */
export function createAiSession(options: CreateAiSessionOptions): AiSessionState {
	return {
		id: options.id,
		provider: options.provider ?? 'nano-banana-3',
		model: options.model ?? 'gemini-nano-banana-3',
		turns: [],
		...(options.stylePresetId !== undefined ? { stylePresetId: options.stylePresetId } : {})
	};
}

/** Input for appending a completed turn via {@link appendAiSessionTurn}. */
export interface AppendAiSessionTurnInput {
	/** Unique turn identifier. */
	readonly id: string;
	/** Optional explicit parent turn ID (defaults to `session.activeTurnId`). */
	readonly parentId?: string | undefined;
	/** Interactions API interaction ID returned by the model. */
	readonly interactionId?: string | undefined;
	/** `generateContent` thought signature returned by the model. */
	readonly thoughtSignature?: string | undefined;
	/** Operation executed on this turn. */
	readonly operation: AiOperationKind;
	/** Prompt text sent on this turn. */
	readonly prompt?: string | undefined;
	/** Resolution tier used on this turn. */
	readonly resolution?: GeminiImageResolution | undefined;
	/** Aspect ratio used on this turn. */
	readonly aspectRatio?: Nb3AspectRatio | undefined;
	/** ISO-8601 UTC timestamp for this turn. */
	readonly createdAt: string;
	/** Number of assets returned by this turn. */
	readonly assetCount: number;
	/** Optional model text summary. */
	readonly textSummary?: string | undefined;
}

/**
 * Append a new turn to an {@link AiSessionState} and advance `activeTurnId` to it.
 * Returns a new immutable session object without mutating the input.
 */
export function appendAiSessionTurn(session: AiSessionState, input: AppendAiSessionTurnInput): AiSessionState {
	const parentId = input.parentId ?? session.activeTurnId;
	const turn: AiSessionTurn = {
		id: input.id,
		...(parentId !== undefined ? { parentId } : {}),
		...(input.interactionId !== undefined ? { interactionId: input.interactionId } : {}),
		...(input.thoughtSignature !== undefined ? { thoughtSignature: input.thoughtSignature } : {}),
		operation: input.operation,
		...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
		...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
		...(input.aspectRatio !== undefined ? { aspectRatio: input.aspectRatio } : {}),
		createdAt: input.createdAt,
		assetCount: input.assetCount,
		...(input.textSummary !== undefined ? { textSummary: input.textSummary } : {})
	};

	return {
		...session,
		activeTurnId: turn.id,
		turns: [...session.turns, turn]
	};
}

/**
 * Branch an {@link AiSessionState} from an earlier turn ID, setting `activeTurnId` to
 * `fromTurnId` while retaining all existing turns so history remains inspectable.
 * Returns the original session unchanged if `fromTurnId` is not found.
 */
export function branchAiSession(session: AiSessionState, fromTurnId: string): AiSessionState {
	const target = session.turns.find((t) => t.id === fromTurnId);
	if (!target) return session;
	return {
		...session,
		activeTurnId: target.id
	};
}

/**
 * Reset an {@link AiSessionState}, clearing all turns and `activeTurnId` while
 * preserving `id`, `provider`, `model` and `stylePresetId`.
 */
export function resetAiSession(session: AiSessionState): AiSessionState {
	return {
		id: session.id,
		provider: session.provider,
		model: session.model,
		turns: [],
		...(session.stylePresetId !== undefined ? { stylePresetId: session.stylePresetId } : {})
	};
}

/** Return the currently active {@link AiSessionTurn}, or `undefined` if the session has no active turn. */
export function getActiveAiSessionTurn(session: AiSessionState | undefined): AiSessionTurn | undefined {
	if (!session?.activeTurnId) return undefined;
	return session.turns.find((t) => t.id === session.activeTurnId);
}

/**
 * Return the ordered lineage of turns from the root turn to `activeTurnId` (or `turnId`).
 */
export function getAiSessionLineage(session: AiSessionState, turnId?: string): readonly AiSessionTurn[] {
	const targetId = turnId ?? session.activeTurnId;
	if (!targetId) return [];
	const byId = new Map<string, AiSessionTurn>();
	for (const turn of session.turns) {
		byId.set(turn.id, turn);
	}
	const chain: AiSessionTurn[] = [];
	const seen = new Set<string>();
	let cur = byId.get(targetId);
	while (cur && !seen.has(cur.id)) {
		seen.add(cur.id);
		chain.push(cur);
		cur = cur.parentId ? byId.get(cur.parentId) : undefined;
	}
	chain.reverse();
	return chain;
}

/**
 * Create a validated {@link StylePreset} with normalized `@handle` (stripped of leading `@`).
 */
export function createStylePreset(preset: StylePreset): StylePreset {
	const normalizedHandle = preset.handle?.trim().replace(/^@+/, '');
	return {
		...preset,
		...(normalizedHandle ? { handle: normalizedHandle } : {})
	};
}

/**
 * Resolve a `@stylename` mention from a prompt string against a list of {@link StylePreset}s.
 * Returns the matched preset and the prompt with the `@handle` token stripped, or `undefined`
 * if no handle matches.
 */
export function resolveStylePresetMention(
	prompt: string,
	presets: readonly StylePreset[]
): { readonly preset: StylePreset; readonly cleanedPrompt: string } | undefined {
	const match = /(?:^|\s)@([a-zA-Z0-9_-]+)/.exec(prompt);
	if (!match?.[1]) return undefined;
	const handle = match[1].toLowerCase();
	const preset = presets.find(
		(p) => p.handle?.toLowerCase() === handle || p.id.toLowerCase() === handle
	);
	if (!preset) return undefined;
	const cleanedPrompt = prompt.replace(match[0], ' ').replace(/\s+/g, ' ').trim();
	return { preset, cleanedPrompt };
}
