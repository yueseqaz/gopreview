// 在页面绘制前应用主题，避免闪烁。
(() => {
  let saved;
  try { saved = localStorage.getItem('preview-theme'); } catch { /* 忽略 */ }
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
// 首帧画出来后立刻告诉嵌入方，让它撤掉自己的占位界面。
if (parent !== window) requestAnimationFrame(() => parent.postMessage({ type: 'preview:shell' }, '*'));
