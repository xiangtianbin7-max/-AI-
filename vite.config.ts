import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

// 后端（server.js）默认跑在 8787；前端把 /api 与 /audio 转发过去，
// 这样浏览器里所有请求都是同源，不用配 CORS，也不用把后端地址写进前端。
const BACKEND = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8787';
const proxy = {
  '/api': {target: BACKEND, changeOrigin: true},
  '/audio': {target: BACKEND, changeOrigin: true},
};

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    // S2 · 三端分离：两份 HTML = 两个独立入口，各自产出自己的 bundle。
    //   index.html → 用户端（网页版 H5 / 小程序 webview 基座）
    //   admin.html → 运维后台（独立桌面控制台）
    // 共用 chunk（React 等）会自动提取，不会重复打包。
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          admin: path.resolve(__dirname, 'admin.html'),
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy,
    },
    // vite preview 也要能转发，否则预览时接口全 404、只能走降级模拟
    preview: {
      port: 4173,
      proxy,
    },
  };
});

