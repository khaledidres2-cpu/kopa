import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// IBM Plex Sans Arabic is bundled with the app (no download from the internet at runtime).
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './style.css';
import './design/tokens.css';
import './design/ui.css';
import './design/shell.css';
import './design/legacy.css';
import './design/patient.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
