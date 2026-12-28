// 各引擎共用的小工具。
export const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};
export const lib = (p) => new URL('./vendor/' + p, import.meta.url).href;
export const asset = (p) => new URL('./' + p, import.meta.url).href;

export function decodeText(data) {
  const b = new Uint8Array(data);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder('gb18030').decode(b); }
}


// 适用于普通 DOM 内容的缩放。
export function cssZoom(root) {
  let z = 1;
  const set = (v) => {
    z = Math.min(4, Math.max(0.25, v));
    root.classList.toggle('zoomed', z !== 1);
    root.style.setProperty('--zoom', z);
  };
  return { zoomIn: () => set(z * 1.2), zoomOut: () => set(z / 1.2), fit: () => set(1) };
}
