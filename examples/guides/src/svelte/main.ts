// #region svelte-mount
import { mount } from 'svelte';
import { createDocument } from '../document.ts';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')!, props: { initial: createDocument() } });
// #endregion svelte-mount
