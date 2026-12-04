import { createRoot } from 'react-dom/client';
import { App } from './App';
import './app.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing root element');

// No StrictMode: it would double-run the boot effects and open two vault handles in dev.
createRoot(container).render(<App />);
