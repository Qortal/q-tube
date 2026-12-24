import { createRoot } from 'react-dom/client';
import { App } from './qt/App';
import { isGo } from './qt/lib/core';
import { watchHostBars } from './qt/lib/hostBars';
import './qt/styles/fonts.css';
import './qt/styles/tokens.css';
import './qt/styles/themes.css';
import './qt/styles/base.css';
import './qt/styles/layout.css';
import './qt/styles/components.css';
import './qt/styles/pages.css';
import './qt/styles/qtube.css';
import './qt/styles/app.css';
import './qt/styles/loading.css';
import './qt/styles/publish.css';
import './qt/styles/rev.css';
import './qt/styles/lite.css';
import './qt/styles/player-touch.css';
import './qt/styles/host-bars.css';

// Outside Hub/GO (plain browser) a read-only stand-in; Hub's qortalRequest is a global binding, not on window.
if (import.meta.env.DEV && typeof qortalRequest !== 'function') await import('./qt/dev/shim');

// GO's top bar may cover the top of the app: keep clear of it from the first paint.
watchHostBars(isGo());

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
