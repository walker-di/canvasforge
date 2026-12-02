// Sample of docs/guides/getting-started.md and framework-bindings.md (React 18 / 19). Type-checked by `bun run check:docs`.
// #region react-stage
import { useState } from 'react';
import { CanvasForgeStage, downloadBlob, useEditor, useExport, useSelection, useTimeline, type CFDocument } from '@canvasforge/react';

function Toolbar() {
	const editor = useEditor(); // null while the editor module loads
	const { ids } = useSelection();
	const { playing, togglePlay } = useTimeline();
	const exporter = useExport();
	return (
		<div role="toolbar" aria-label="Editor">
			<button disabled={!editor} onClick={() => editor?.insertElement('text')}>Add text</button>
			<button disabled={!editor} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
			<button
				disabled={!editor || exporter.running !== null}
				onClick={async () => downloadBlob(await exporter.png(), 'scene.png')}
			>
				Export PNG
			</button>
			<span role="status">{ids.length} selected</span>
		</div>
	);
}

/** A controlled stage: `onChange` reports a new frozen document per committed edit. */
export function App({ initial }: { initial: CFDocument }) {
	const [document, setDocument] = useState(initial);
	return (
		<CanvasForgeStage document={document} onChange={setDocument} style={{ height: '100vh' }}>
			<Toolbar />
		</CanvasForgeStage>
	);
}
// #endregion react-stage
