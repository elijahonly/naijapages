import { createRoot } from 'react-dom/client';
import Root from './Root';
import { AuthProvider } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import { applyTheme, readStoredTheme, systemPrefersDark } from './lib/theme';

// Apply the saved (or system) theme before the first paint, so dark-mode visitors never see a light flash.
applyTheme(readStoredTheme() ?? systemPrefersDark());

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </ErrorBoundary>
);
