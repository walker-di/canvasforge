import { useState } from 'react';
import { CanvasForgeStage, downloadBlob, useEditor, useExport, useSelection, type CFDocument } from '@canvasforge/react';

const initial: CFDocument = {
	schemaVersion: '1.0', id: 'react-minimal', title: 'React minimal', width: 1280, height: 720, fps: 30,
	background: '#f6f1e7', fonts: [], assets: {}, variables: {}, audioTracks: [],
	scenes: [{ id: 'scene-1', name: 'Scene 1', durationMs: 2000, layers: [{ id: 'layer-1', name: 'Content', visible: true, locked: false, opacity: 1, children: [] }] }]
};

function Toolbar() {
	const editor = useEditor();
	const selection = useSelection();
	const exporter = useExport();
	const [message, setMessage] = useState('');
	const busy = !editor || exporter.running !== null;
	const run = (task: () => Promise<unknown>) => void task().catch((error: unknown) => setMessage(String(error)));
	const save = (name: string) => (blob: Blob | null) => blob && (downloadBlob(blob, name), setMessage(`Saved ${name}`));
	return (
		<div role="toolbar" aria-label="Editor" style={{ display: 'flex', gap: 8, padding: 8, alignItems: 'center', flexWrap: 'wrap' }}>
			<button disabled={!editor} onClick={() => editor?.insertElement('text')}>Add text</button>
			<label>
				Add image{' '}
				<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={!editor}
					onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file && editor) run(() => editor.insertImage(file)); }} />
			</label>
			<button disabled={selection.ids.length === 0} onClick={() => editor?.commands.removeNodes(selection.ids)}>Delete selected</button>
			<button disabled={busy} onClick={() => run(() => exporter.png().then(save('react-minimal.png')))}>Export PNG</button>
			<button disabled={busy} onClick={() => run(() => exporter.video({ format: 'mp4' }).then(save('react-minimal.mp4')))}>Export MP4</button>
			{exporter.running === 'video' && <button onClick={exporter.abort}>Cancel</button>}
			<span role="status">
				{exporter.running === 'video' ? `Exporting ${Math.round((exporter.progress ?? 0) * 100)} %` : message || `${selection.ids.length} selected`}
			</span>
		</div>
	);
}

export function App() {
	const [document, setDocument] = useState(initial);
	return (
		<CanvasForgeStage document={document} onChange={setDocument} style={{ height: '100vh' }}>
			<Toolbar />
		</CanvasForgeStage>
	);
}
