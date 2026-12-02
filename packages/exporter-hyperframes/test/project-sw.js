/*
 * Test service worker (CF-401 browser tests): serves exported HyperFrames projects from memory at
 * `<this folder>/served/<projectId>/<path>`, so an iframe loads the real `index.html` with its
 * relative runtime, document and asset URLs. Into `index.html` it inserts the harness script the
 * test sends (a minimal stand-in for `window.__hyperframes.registerFrameSource`) as the first
 * element of `<head>`. Nothing is written to disk.
 */
const projects = new Map();

const TYPES = {
	html: 'text/html; charset=utf-8',
	js: 'text/javascript; charset=utf-8',
	json: 'application/json; charset=utf-8',
	woff2: 'font/woff2',
	woff: 'font/woff',
	ttf: 'font/ttf',
	png: 'image/png',
	svg: 'image/svg+xml',
	webm: 'video/webm',
	weba: 'audio/webm',
	wav: 'audio/wav',
	glb: 'model/gltf-binary'
};

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
	const { id, files, harness } = event.data;
	if (files === null) projects.delete(id);
	else projects.set(id, { files: new Map(files), harness });
	event.ports[0]?.postMessage('ok');
});

self.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);
	const match = /\/served\/([^/]+)\/(.*)$/u.exec(url.pathname);
	if (!match) return;
	const project = projects.get(match[1]);
	const path = decodeURIComponent(match[2] || 'index.html');
	const body = project?.files.get(path);
	if (body === undefined) {
		event.respondWith(new Response('not found', { status: 404 }));
		return;
	}
	const extension = path.slice(path.lastIndexOf('.') + 1);
	let content = body;
	if (path === 'index.html' && project.harness) content = body.replace('<head>', `<head>\n<script>${project.harness}</script>`);
	event.respondWith(new Response(content, { status: 200, headers: { 'content-type': TYPES[extension] ?? 'application/octet-stream', 'cache-control': 'no-store' } }));
});
