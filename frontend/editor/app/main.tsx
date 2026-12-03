import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from '../../deployment/gui/kit/ui/ErrorBoundary';
import '../../deployment/gui/kit/index.css';
import { startEditorScheme } from '../document/store/editorScheme';
import { flushPanels } from '../document/store/flushPanels';
import { useGraphStore } from '../document/store/graphStore';

// The colours are on the page before it is drawn, so it never shows in Night first.
startEditorScheme();

// The browser's own "leave site?" prompt: the graph lives only in memory until it
// is written to a file. Asked here and not by the page, which the boundary below
// takes away when it breaks -- the prompt went with it, and Reload lost the work.
window.addEventListener('beforeunload', (event) => {
  flushPanels();
  if (!useGraphStore.getState().isDirty()) return;
  event.preventDefault();
  event.returnValue = '';
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
