import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import './index.css';
import './documentTitle';

declare global {
  interface Window {
    __PF_APP_MOUNTED__?: boolean;
    __PF_MARK_MOUNTED__?: () => void;
  }
}

if (typeof window.__PF_MARK_MOUNTED__ === 'function') {
  window.__PF_MARK_MOUNTED__();
} else {
  window.__PF_APP_MOUNTED__ = true;
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
