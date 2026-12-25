/**
 * 运营后台 · 独立入口（admin.html）
 *
 * 与用户端（src/main.tsx → App.tsx）彻底分离：
 *   - 不加载微信模拟器外壳、不加载首页/录制/分享等用户端页面；
 *   - 只加载后台自己的 5 个数据页；
 *   - 用户端也从主包里摘掉了后台代码（App.tsx 不再渲染 AdminApp）。
 *
 * 两套入口共用同一个后端 /api/v1/*，也共用 src/services 下的类型与工具，
 * 但**不共用任何页面组件** —— 这是「独立入口 + 独立显示界面」的硬边界。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminApp } from './AdminApp';
// 后台的排版/配色依赖 index.css 里的 Tailwind 与字体变量，保留引入
import '../index.css';
import './admin.css';

const el = document.getElementById('root');
if (!el) throw new Error('#root 未找到：admin.html 结构被改动了');

createRoot(el).render(
  <StrictMode>
    <AdminApp />
  </StrictMode>,
);
