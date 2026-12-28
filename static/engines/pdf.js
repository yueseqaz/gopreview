import { el, lib, cssZoom } from '../core.js';
import { pageWidth } from './office-common.js';
import { canvasImage, domCursor } from '../pages.js';
import { pdfSearch } from './pdf-search.js';

// 来自服务端的 PDF 按 Range 分块读取，只下载看到的部分。
export default async function pdf({ root, url, data }) {
  const pdfjs = await import(lib('pdfjs/pdf.min.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = lib('pdfjs/pdf.worker.min.mjs');
  const task = pdfjs.getDocument({
    ...(url ? { url, rangeChunkSize: 64 * 1024, disableAutoFetch: true, disableStream: true } : { data: data.slice(0) }),
    cMapUrl: lib('pdfjs/cmaps/'), cMapPacked: true,
    standardFontDataUrl: lib('pdfjs/standard_fonts/'), wasmUrl: lib('pdfjs/wasm/'), iccUrl: lib('pdfjs/iccs/'),
  });
  const doc = await task.promise.catch((e) => {
    // 服务端拒绝时给出明确原因，并且不再提供下载链接。
    if (e.status) throw Object.assign(new Error(`无法读取文件（HTTP ${e.status}）`), { unreadable: true });
    throw e;
  });
  const firstPage = await doc.getPage(1);
  const natural = firstPage.getViewport({ scale: 1 });
  // 默认约 820px 宽；横向页面还要保证一页能在窗口高度内看全。
  const fitted = natural.width > natural.height
    ? Math.min(pageWidth(root, 960), Math.max(480, (root.clientHeight - 40) * natural.width / natural.height))
    : pageWidth(root, 820);
  const scale = fitted / natural.width;
  const first = firstPage.getViewport({ scale });
  // 只渲染滚动到附近的页面。
  const io = new IntersectionObserver((entries) => entries.forEach(async ({ target, isIntersecting }) => {
    if (!isIntersecting) return;
    io.unobserve(target);
    const page = await doc.getPage(Number(target.dataset.page));
    const vp = page.getViewport({ scale });
    target.style.width = vp.width + 'px';
    target.style.aspectRatio = `${vp.width}/${vp.height}`;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const canvas = el('canvas');
    canvas.width = vp.width * ratio;
    canvas.height = vp.height * ratio;
    target.append(canvas);
    await page.render({ canvas, viewport: vp, transform: [ratio, 0, 0, ratio, 0, 0] }).promise;
    // 画面之上叠一层透明文字，用于选择、复制和查找高亮。
    const layer = el('div', 'textLayer');
    // 窄屏上页面会被缩小，文字层按实际宽度换算才能对齐。
    const shown = target.clientWidth / vp.width || 1;
    layer.style.setProperty('--total-scale-factor', scale * shown);
    target.append(layer);
    await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport: page.getViewport({ scale: scale * shown }) }).render();
    search.paint(Number(target.dataset.page) - 1);
  }), { root, rootMargin: '800px' });
  // 页面尺寸在用到时才读取，避免为此提前下载整个文件。
  const sizes = new Map([[0, { w: natural.width, h: natural.height }]]);
  const measure = async (i) => {
    const page = await doc.getPage(i + 1);
    const v = page.getViewport({ scale: 1 });
    sizes.set(i, { w: v.width, h: v.height });
    return page;
  };
  const boxes = [];
  const pages = {
    ...domCursor(root, () => boxes),
    size: (i) => sizes.get(i) ?? sizes.get(0),
    async render(i, px) {
      const page = await measure(i);
      const viewport = page.getViewport({ scale: px / sizes.get(i).w });
      const canvas = el('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport, intent: px > 1000 ? 'print' : 'display' }).promise;
      return canvasImage(canvas);
    },
  };
  const search = pdfSearch(doc, boxes);
  for (let i = 1; i <= doc.numPages; i++) {
    const box = el('div', 'page');
    box.dataset.page = i;
    box.style.width = first.width + 'px';
    box.style.aspectRatio = `${first.width}/${first.height}`;
    boxes.push(box);
    root.append(box);
    io.observe(box);
  }
  return { ...cssZoom(root), pages, find: search.find, findNext: search.findNext, findPrev: search.findPrev, destroy: () => { search.clear(); io.disconnect(); task.destroy(); } };
}

