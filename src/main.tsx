import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './documentTitle';

createRoot(document.getElementById('root')!).render(<App />);
