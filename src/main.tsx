import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

// Guard against browser extension injection failures (MetaMask, Ethereum wallets, etc.)
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = typeof reason === 'string' ? reason : reason?.message || '';
    if (
      msg.includes('MetaMask') ||
      msg.includes('ethereum') ||
      msg.includes('wallet') ||
      msg.includes('Failed to connect')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });

  window.addEventListener('error', (event) => {
    const msg = event.message || '';
    const filename = event.filename || '';
    if (
      msg.includes('MetaMask') ||
      msg.includes('ethereum') ||
      filename.includes('extension') ||
      filename.includes('inpage.js')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });
}

// 「我的歌曲主页」hum2.cn/u/<短码>：只加载这一页的代码（多数人在微信里打开，要快），不加载整个工作台。
const root = createRoot(document.getElementById('root')!);
const homepage = typeof window !== 'undefined' ? window.location.pathname.match(/^\/u\/([0-9A-Za-z]{10})\/?$/) : null;
if (homepage) {
  void import('./home/SongHome').then(({ SongHome }) => root.render(
    <StrictMode>
      <SongHome code={homepage[1]} />
    </StrictMode>,
  ));
} else {
  void import('./App.tsx').then(({ default: App }) => root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  ));
}
