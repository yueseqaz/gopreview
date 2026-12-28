// “分页文档”的通用接口，翻页、缩略图和打印都基于它：
//   { count(), current(), go(i), size(i) -> {w,h}（单位 pt）, render(i, 像素宽) -> Promise<Node>, ready?() }
import { el } from './core.js';

export function canvasImage(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    canvas.width = canvas.height = 0; // 尽早释放位图内存
    if (!blob) return reject(new Error('页面过大，无法生成图像'));
    const img = el('img');
    img.src = URL.createObjectURL(blob);
    img.decode().then(() => resolve(img), reject);
  }, type, quality));
}

export function bitmapImage(bitmap) {
  const canvas = el('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvasImage(canvas);
}

// 以页面里的一组元素作为“页”，scroller 是它们所在的滚动容器。
export function domCursor(scroller, nodes) {
  return {
    count: () => nodes().length,
    current() {
      const list = nodes();
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      // 二分查找最后一个顶部在参考线以上的页，页数很多时滚动也不卡。
      let lo = 0, hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid].getBoundingClientRect().top <= line) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    go: (i) => nodes()[i]?.scrollIntoView({ block: 'start' }),
  };
}

// .doc 兼容模式和 RTF 的纸张页面。
export function sheetPages(root) {
  const nodes = () => [...root.querySelectorAll('.doc-sheet')];
  const size = (i) => {
    const style = nodes()[i].style;
    return { w: parseFloat(style.width) || 595, h: parseFloat(style.minHeight) || 842 };
  };
  return {
    ...domCursor(root, nodes),
    size,
    async render(i, px) {
      const copy = nodes()[i].cloneNode(true);
      const scale = px / (size(i).w * 4 / 3);
      copy.style.zoom = scale;
      copy.style.margin = '0';
      return copy;
    },
    print(i) {
      const copy = nodes()[i].cloneNode(true);
      Object.assign(copy.style, { zoom: 1, margin: '0', boxShadow: 'none' });
      return copy;
    },
  };
}

// 解析 "1-3,8" 这样的页码范围，返回从 0 开始的页号。
export function parseRange(text, count) {
  const picked = new Set();
  for (const part of text.split(/[,，、\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-~–—]\s*(\d+))?$/.exec(part);
    if (!m) throw new Error(`看不懂“${part}”`);
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to > count || from > to) throw new Error(`页码应在 1 到 ${count} 之间`);
    for (let n = from; n <= to; n++) picked.add(n - 1);
  }
  if (!picked.size) throw new Error('请输入页码');
  return [...picked].sort((a, b) => a - b);
}
