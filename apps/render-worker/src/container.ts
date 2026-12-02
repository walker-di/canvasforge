/**
 * The container as the RenderJob sees it: start, HTTP to the render-server
 * on port 8080, destroy. {@link cloudflareContainer} wraps `ctx.container`;
 * tests install a fake through {@link setRenderJobHooks} (no Docker, no
 * Cloudflare account).
 */
import type { Env } from './env.js';

/** Port `packages/render-server` listens on in its image (`PORT`, default 8080). */
export const RENDER_SERVER_PORT = 8080;

/** Options of {@link RenderContainer.start}. */
export interface RenderContainerStart {
	/** Environment of the render-server process: `TOKEN` (the per-job bearer token). */
	env: Record<string, string>;
	/** Instance type (`standard-4`); `undefined` keeps the application's `instance_type`. */
	instance?: string;
}

/** What the RenderJob needs from a container. */
export interface RenderContainer {
	/** Whether the container is running. */
	readonly running: boolean;
	/** Start the container (no outbound network: `enableInternet: false`, D14). */
	start(options: RenderContainerStart): void;
	/** HTTP request to the render-server (`path` like `/render/abc`). */
	fetch(path: string, init?: RequestInit): Promise<Response>;
	/** Stop and remove the container. */
	destroy(): Promise<void>;
	/** Keep the container while the Durable Object is idle for up to `ms`. */
	setInactivityTimeout?(ms: number): Promise<void>;
}

/** Wrap `ctx.container` (Cloudflare Containers, `scheduling_policy: "durable_object"`). */
export function cloudflareContainer(container: Container): RenderContainer {
	return {
		get running() {
			return container.running;
		},
		start(options) {
			// The image named `base` in wrangler.jsonc `containers[].images` (new-style config).
			const image = container.images?.base;
			const instance = options.instance as ContainerStartupOptions['instance'];
			container.start({
				enableInternet: false,
				env: options.env,
				...(instance !== undefined ? { instance } : {}),
				...(image !== undefined ? { image } : {})
			} as ContainerStartupOptions);
		},
		fetch(path, init) {
			return container.getTcpPort(RENDER_SERVER_PORT).fetch(`http://container${path}`, init);
		},
		destroy() {
			return container.destroy();
		},
		setInactivityTimeout(ms) {
			return container.setInactivityTimeout(ms);
		}
	};
}

/** Test seams of the RenderJob. */
export interface RenderJobHooks {
	/** Make the container of one Durable Object (default: {@link cloudflareContainer} of `ctx.container`, or `null` without one). */
	container?: (ctx: DurableObjectState, env: Env) => RenderContainer | null;
	/** The clock in ms (default `Date.now`). */
	now?: () => number;
}

let hooks: RenderJobHooks = {};

/** Replace the hooks (tests only; `{}` restores the defaults). */
export function setRenderJobHooks(next: RenderJobHooks): void {
	hooks = next;
}

/** The container for a Durable Object, through the hooks. */
export function makeContainer(ctx: DurableObjectState, env: Env): RenderContainer | null {
	if (hooks.container) return hooks.container(ctx, env);
	return ctx.container ? cloudflareContainer(ctx.container) : null;
}

/** The current time in ms, through the hooks. */
export function now(): number {
	return hooks.now ? hooks.now() : Date.now();
}
