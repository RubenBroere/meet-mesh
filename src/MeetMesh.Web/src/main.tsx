import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/700.css';
import { queryClient } from './api/queryClient';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { applyAccentTheme, loadCachedAccentTheme } from './utils/accentTheme';
import './index.css';

if (window.location.pathname.toLowerCase().startsWith('/app')) {
  applyAccentTheme(loadCachedAccentTheme());
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </QueryClientProvider>
  </StrictMode>,
);
