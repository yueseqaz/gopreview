import { el, lib, asset, cssZoom } from '../core.js';
import { canvasImage, domCursor } from '../pages.js';

// OFD（电子发票、公文）。引擎是 UMD 脚本，加载后挂在 window.OFDRWViewer。
let ofdEngine;
function loadOfd() {
  ofdEngine ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = lib('ofd/ofdrw-viewer-engine.min.js');
    script.onload = () => resolve(window.OFDRWViewer);
    script.onerror = () => { ofdEngine = undefined; reject(new Error('OFD 组件加载失败')); };
    document.head.append(script);
  });
  return ofdEngine;
}

// 很多 OFD 不嵌入字体，而引擎本身不带任何字体，需要提供兜底。
let ofdFonts;
function loadOfdFonts() {
  ofdFonts ??= Promise.all(['vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf', 'fonts/DroidSansFallbackFull.ttf']
    .map(async (path) => {
      const r = await fetch(asset(path));
      if (!r.ok) throw new Error('字体加载失败');
      return { data: new Uint8Array(await r.arrayBuffer()) };
    }))
    .catch((e) => { ofdFonts = undefined; throw e; });
  return ofdFonts;
}

export default async function ofd({ root, data }) {
  const { OFDDocument } = await loadOfd();
  const doc = await OFDDocument.open({
    source: { kind: 'arraybuffer', data: data.slice(0) },
    defaultFonts: await loadOfdFonts(),
  });
  const count = doc.numPages ?? doc.pageCount;
  if (!count) throw new Error('OFD 文件中没有页面');
  const draw = async (index, box) => {
    const page = await doc.getPage(index);
    const viewport = page.getViewport({ dpi: 110 * Math.min(devicePixelRatio || 1, 2) });
    const canvas = el('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    box.style.width = page.getViewport({ dpi: 110 }).width + 'px';
    box.style.aspectRatio = `${canvas.width}/${canvas.height}`;
    box.replaceChildren(canvas);
  };
  const boxes = Array.from({ length: count }, () => el('div', 'page'));
  root.append(...boxes);
  // 第一页立即渲染以便尽早发现错误，其余滚动到附近再画。
  await draw(0, boxes[0]);
  for (const box of boxes.slice(1)) Object.assign(box.style, { width: boxes[0].style.width, aspectRatio: boxes[0].style.aspectRatio });
  const io = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
    if (!isIntersecting) return;
    io.unobserve(target);
    draw(boxes.indexOf(target), target).catch((e) => { console.error(e); target.textContent = '本页无法显示'; });
  }), { root, rootMargin: '800px' });
  boxes.slice(1).forEach((b) => io.observe(b));
  const sizes = new Map();
  const measure = async (i) => {
    const v = (await doc.getPage(i)).getViewport({ dpi: 72 });
    sizes.set(i, { w: v.width, h: v.height });
  };
  await measure(0);
  const pages = {
    ...domCursor(root, () => boxes),
    size: (i) => sizes.get(i) ?? sizes.get(0),
    async render(i, px) {
      await measure(i);
      const viewport = (await doc.getPage(i)).getViewport({ dpi: 72 * px / sizes.get(i).w });
      const canvas = el('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await (await doc.getPage(i)).render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      return canvasImage(canvas);
    },
  };
  return { ...cssZoom(root), pages, destroy: () => { io.disconnect(); doc.close(); } };
}

