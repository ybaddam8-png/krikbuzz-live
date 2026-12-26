import '@fontsource-variable/figtree/wght.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { Guard } from './Guard.js';
import './styles.css';
import './stadium.css'; // the look, on top of the structure in styles.css

// Only in a build: in development it would serve old files.
if (import.meta.env.PROD) {
  navigator.serviceWorker?.register('/sw.js').catch((err) => console.error('offline mode is off:', err));
}

createRoot(document.getElementById('root')!).render(<StrictMode><Guard><App /></Guard></StrictMode>);
