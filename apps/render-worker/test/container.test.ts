import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, test } from 'vitest';
import { RENDER_SERVER_PORT, cloudflareContainer, makeContainer, setRenderJobHooks } from '../src/container.js';

/** A stand-in for `ctx.container` that records what the adapter passes to Cloudflare. */
function recordingContainer(images?: Record<string, string>) {
	const calls = { start: [] as unknown[], ports: [] as number[], urls: [] as string[], destroyed: 0, inactivity: [] as number[] };
	const container = {
		running: false,
		...(images ? { images } : {}),
		start(options: unknown) {
			calls.start.push(options);
			this.running = true;
		},
		getTcpPort(port: number) {
			calls.ports.push(port);
			return {
				fetch: async (url: string, init?: RequestInit) => {
					calls.urls.push(`${init?.method ?? 'GET'} ${url}`);
					return new Response('ok');
				}
			};
		},
		async destroy() {
			calls.destroyed++;
			this.running = false;
		},
		async setInactivityTimeout(ms: number) {
			calls.inactivity.push(ms);
		}
	};
	return { container: container as unknown as Container, calls };
}

afterEach(() => setRenderJobHooks({}));

describe('cloudflareContainer (the ctx.container adapter)', () => {
	test('start: no internet (D14), the base image, the instance type and the token', async () => {
		const { container, calls } = recordingContainer({ base: 'registry.example/canvasforge-render:abc' });
		const adapter = cloudflareContainer(container);
		expect(adapter.running).toBe(false);
		adapter.start({ env: { TOKEN: 'job-token' }, instance: 'standard-4' });
		expect(calls.start).toEqual([{ enableInternet: false, env: { TOKEN: 'job-token' }, instance: 'standard-4', image: 'registry.example/canvasforge-render:abc' }]);
		expect(adapter.running).toBe(true);
		await adapter.setInactivityTimeout?.(1234);
		expect(calls.inactivity).toEqual([1234]);
		await adapter.destroy();
		expect(calls.destroyed).toBe(1);
	});

	test('start without images or an instance passes neither (the application defaults apply)', () => {
		const { container, calls } = recordingContainer();
		cloudflareContainer(container).start({ env: { TOKEN: 't' } });
		expect(calls.start).toEqual([{ enableInternet: false, env: { TOKEN: 't' } }]);
	});

	test('requests go to the render-server port 8080', async () => {
		const { container, calls } = recordingContainer();
		const adapter = cloudflareContainer(container);
		expect(RENDER_SERVER_PORT).toBe(8080);
		expect(await (await adapter.fetch('/render/abc', { method: 'GET' })).text()).toBe('ok');
		await adapter.fetch('/render', { method: 'POST' });
		expect(calls.ports).toEqual([8080, 8080]);
		expect(calls.urls).toEqual(['GET http://container/render/abc', 'POST http://container/render']);
	});

	test('without hooks a Durable Object uses ctx.container through the adapter, or none', () => {
		setRenderJobHooks({});
		const { container, calls } = recordingContainer({ base: 'img' });
		const made = makeContainer({ container } as unknown as DurableObjectState, env);
		made!.start({ env: { TOKEN: 'x' }, instance: 'standard-4' });
		expect(calls.start).toEqual([{ enableInternet: false, env: { TOKEN: 'x' }, instance: 'standard-4', image: 'img' }]);
		expect(makeContainer({} as DurableObjectState, env)).toBe(null);
	});
});
