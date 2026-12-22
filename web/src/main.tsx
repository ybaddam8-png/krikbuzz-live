import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-800.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';

// Only in a build: in development it would serve old files.
if (import.meta.env.PROD) {
  navigator.serviceWorker?.register('/sw.js').catch((err) => console.error('offline mode is off:', err));
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
