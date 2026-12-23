import { createRoot } from 'react-dom/client';
import { dispatchQuotaExceeded } from './lib/quota';
import App from './App.tsx';
import './index.css';

// Tier 1 Google Maps Platform quota/auth failure listeners (Demo Key protection)
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  dispatchQuotaExceeded();
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError')
  ) {
    dispatchQuotaExceeded();
  }
};

createRoot(document.getElementById('root')!).render(<App />);
