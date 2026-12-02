// #region react-mount
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createDocument } from '../document.ts';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App initial={createDocument()} />
	</StrictMode>
);
// #endregion react-mount
