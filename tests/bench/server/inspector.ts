/**
 * The render server's JS heap after a forced GC (CF-505 server stress). The server runs with the Node
 * inspector bound to the loopback interface (`--inspect=127.0.0.1:...`): in the container only the
 * container's own loopback (the bench's `docker run` overrides the command and publishes no inspector
 * port; the image's default command has no inspector), locally an ephemeral loopback port. A small
 * Chrome DevTools Protocol client, run with `node -e` (through `docker exec` in the container), asks for
 * two full GCs (`HeapProfiler.collectGarbage`) and then reads `process.memoryUsage()` in the server.
 *
 * Raw RSS moves by tens of MB with V8's heap headroom and the allocator; the heap after a forced GC is
 * what a retained object grows.
 */

/** `process.memoryUsage()` of the server after the forced GCs (bytes). */
export interface HeapUsage {
	rss: number;
	heapTotal: number;
	heapUsed: number;
	external: number;
	arrayBuffers: number;
}

/** The inspector port of the container's server (`node --inspect=127.0.0.1:9229 dist/server.js`). */
export const CONTAINER_INSPECT_PORT = 9229;

/**
 * The CDP client, for `node -e` (Node 22 or later: global `fetch` and `WebSocket`). `CF_INSPECT_WS` is the
 * server's debugger WebSocket URL; without it the first target of `http://127.0.0.1:<CF_INSPECT_PORT or
 * 9229>/json/list` is used. Prints the server's `process.memoryUsage()` as JSON; exits 1 on any error or
 * after 30 s.
 */
export const GC_SCRIPT = `(async () => {
  setTimeout(() => { console.error('inspector: no answer in 30 s'); process.exit(1); }, 30000).unref();
  let url = process.env.CF_INSPECT_WS;
  if (!url) {
    const port = process.env.CF_INSPECT_PORT || '${CONTAINER_INSPECT_PORT}';
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    if (!targets[0]) throw new Error('no inspector target on port ' + port);
    url = targets[0].webSocketDebuggerUrl;
  }
  if (!/^ws:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\]):/.test(url)) throw new Error('not a loopback inspector: ' + url);
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('cannot connect to ' + url)); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, (message) => (message.error ? reject(new Error(method + ': ' + message.error.message)) : resolve(message.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('HeapProfiler.collectGarbage');
  await send('HeapProfiler.collectGarbage');
  const result = await send('Runtime.evaluate', { expression: 'JSON.stringify(process.memoryUsage())', returnByValue: true });
  if (result.exceptionDetails) throw new Error('memoryUsage() threw: ' + JSON.stringify(result.exceptionDetails));
  ws.close();
  process.stdout.write(result.result.value);
  process.exit(0);
})().catch((error) => { console.error(String(error && error.stack || error)); process.exit(1); });`;

/** The debugger WebSocket URL a Node process started with `--inspect` printed to stderr, or `null`. */
export function inspectorUrl(stderr: string): string | null {
	return /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[\w-]+)/u.exec(stderr)?.[1] ?? null;
}

/** Parse and check the client's output. */
export function parseHeapUsage(stdout: string): HeapUsage {
	const value = JSON.parse(stdout) as Partial<HeapUsage>;
	for (const key of ['rss', 'heapTotal', 'heapUsed', 'external', 'arrayBuffers'] as const) {
		if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) throw new Error(`inspector: memoryUsage() without ${key}: ${stdout}`);
	}
	return value as HeapUsage;
}
