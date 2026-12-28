// Word / PowerPoint：新旧格式和 OpenDocument 走同一套渲染器，打不开的旧版文件再换备用库。
import { el, lib, cssZoom } from '../core.js';
import { officeOptions, controls, pageWidth } from './office-common.js';
import { renderDocCompat } from './doc-compat.js';
import { bitmapImage, domCursor, sheetPages } from '../pages.js';

async function primary({ ext, root, data }) {
  const kind = ['docx', 'doc', 'odt'].includes(ext) ? 'docx' : 'pptx';
  const module = await import(lib(`ooxml/${kind}.mjs`));
  // 幻灯片限制宽度，并保证一页能在窗口高度内看全（按 16:9 估算）。
  const sizing = kind === 'docx' ? {} : {
    width: Math.min(pageWidth(root, 960), Math.max(480, Math.round((root.clientHeight - 48) * 16 / 9))),
    refitOnResize: false,
  };
  const options = { ...officeOptions(), enableTextSelection: true, ...(kind === 'docx' ? { progressiveLayout: true } : {}), ...sizing };
  if (ext === 'doc') options.legacyDoc = (await import(lib('legacy/doc.mjs'))).legacyDoc;
  if (ext === 'ppt') options.legacyPpt = (await import(lib('legacy/ppt.mjs'))).legacyPpt;
  if (ext === 'odt') options.odt = (await import(lib('odf/odt.mjs'))).odt;
  if (ext === 'odp') options.odp = (await import(lib('odf/odp.mjs'))).odp;
  const viewer = new module[kind === 'docx' ? 'DocxScrollViewer' : 'PptxScrollViewer'](root, options);
  try {
    await viewer.load(data.slice(0));
  } catch (e) {
    viewer.destroy();
    throw e;
  }
  // 文档默认按实际大小（A4 约 794px 宽）显示；窗口放不下时保持适应宽度。
  if (kind === 'docx' && viewer.getScale() > 1) await viewer.setScale(1);
  return { ...controls(viewer, viewer.getScale()), pages: kind === 'docx' ? wordPages(viewer) : slidePages(viewer) };
}

// 翻页、缩略图和打印直接复用查看器里已经解析好的文档，不重复解析。
function wordPages(viewer) {
  const doc = () => viewer._doc;
  return {
    count: () => viewer.pageCount,
    current: () => viewer.topVisiblePage,
    go: (i) => viewer.scrollToPage(i),
    ready: () => viewer.waitUntilLayoutComplete(),
    size: (i) => { const s = doc().pageSize(i); return { w: s.widthPt, h: s.heightPt }; },
    render: async (i, px) => bitmapImage(await doc().renderPageToBitmap(i, { width: px, dpr: 1 })),
  };
}

function slidePages(viewer) {
  const deck = () => viewer._pres;
  return {
    count: () => viewer.slideCount,
    current: () => viewer.topVisibleSlide,
    go: (i) => viewer.scrollToSlide(i),
    ready: () => viewer.waitUntilLayoutComplete(),
    size: () => ({ w: deck().slideWidth / 12700, h: deck().slideHeight / 12700 }), // EMU 转 pt
    render: async (i, px) => bitmapImage(await deck().renderSlideToBitmap(i, { width: px, dpr: 1 })),
  };
}

// 兼容模式的幻灯片是一组 <img>。draw 用于补画尚未滚动到的页。
function imagePages(root, size, draw = () => {}) {
  const nodes = () => [...root.querySelectorAll('img.slide')];
  const copy = (i) => {
    const source = nodes()[i];
    draw(source, i);
    const img = el('img');
    img.src = source.src;
    img.dataset.keep = '1'; // 与页面共用地址，打印结束时不能释放
    return img;
  };
  return {
    ...domCursor(root, nodes),
    size,
    render: async (i) => copy(i),
  };
}

// 旧版格式：主渲染器不支持某些文件结构时，换用专门的解析库。
async function legacyFallback(ext, data, root) {
  if (ext === 'doc') {
    await renderDocCompat(data, root);
    return { ...cssZoom(root), pages: sheetPages(root), destroy() {} };
  }
  try {
    return await pptSlides(data.slice(0), root);
  } catch {
    // 个别结构异常的文件上面的库读不了，最后用容错更高的库尽量取出内容。
    root.replaceChildren();
    return pptSimple(data, root);
  }
}

async function pptSimple(data, root) {
  const { parse, slideToSvgFile } = await import(lib('webppt/core.js'));
  const deck = await parse(data);
  const urls = [];
  for (const slide of deck.slides) {
    const svg = await slideToSvgFile(deck, slide);
    const img = el('img', 'page slide');
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    urls.push(img.src);
    root.append(img);
  }
  const size = () => ({ w: deck.size?.width > 100000 ? deck.size.width / 12700 : 720, h: deck.size?.width > 100000 ? deck.size.height / 12700 : 720 * (deck.size?.height / deck.size?.width || 0.5625) });
  return { ...cssZoom(root), pages: imagePages(root, size), destroy: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

// Wingdings 符号在多数系统上没有对应字体，换成形状相近的通用字符。
const WINGDINGS = { l: '●', n: '■', '§': '▪', u: '◆', v: '❖', q: '❑', 'Ø': '➢', 'ü': '✓' };

// 不换行的文本框：替代字体往往更宽。先量出实际宽度，超出页面时按比例缩小字号，避免文字被截掉。
function fitLines(shape, pageWidth) {
  const { text, bounds } = shape;
  const pen = document.createElement('canvas').getContext('2d');
  for (const paragraph of text.paragraphs) {
    const align = paragraph.style?.alignment || 'left';
    let width = 0;
    for (const { text: value, style } of paragraph.runs) {
      pen.font = `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}${style.fontSize}px "${style.fontFamily}", sans-serif`;
      width += pen.measureText(value).width;
    }
    const inner = bounds.width - text.margins.left - text.margins.right;
    // 文字可以向对齐方向之外延伸到页面边缘。
    const room = align === 'right' ? bounds.x + inner
      : align === 'center' ? inner + 2 * Math.max(0, Math.min(bounds.x, pageWidth - bounds.x - bounds.width))
      : pageWidth - bounds.x - text.margins.left - text.margins.right;
    if (width > room && room > 0) for (const { style } of paragraph.runs) style.fontSize *= (room / width) * 0.98;
    if (align === 'left' && width > inner) bounds.width = Math.max(bounds.width, pageWidth - bounds.x);
  }
}

function adjustForBrowser(deck) {
  for (const slide of [...deck.masters, ...deck.slides]) {
    for (const shape of slide.shapes) {
      const text = shape.text;
      if (!text) continue;
      for (const { style } of text.paragraphs) {
        const bullet = style?.bullet;
        if (!bullet?.text || !/wingdings/i.test(bullet.fontFamily || '')) continue;
        const code = bullet.text.charCodeAt(0);
        const key = code >= 0xf000 ? String.fromCharCode(code - 0xf000) : bullet.text;
        bullet.text = WINGDINGS[key] || '•';
        bullet.fontFamily = 'sans-serif';
      }
      if (text.wrap === false && !shape.rotation) fitLines(shape, deck.size.width);
    }
  }
  return deck;
}

// 兼容模式的 PPT：每页生成一张 SVG，全部纵向排列；滚动到附近时才渲染。
async function pptSlides(data, root) {
  const { parsePpt, renderSlideSvg } = await import(lib('pptjs/index.js'));
  const deck = adjustForBrowser(parsePpt(data));
  const urls = [];
  const draw = (img, index) => {
    // 以 <img> 显示 SVG：其中的任何脚本和外部链接都不会生效。
    const svg = renderSlideSvg(deck, index, { mediaControls: false });
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    urls.push(img.src);
  };
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      draw(target, Number(target.dataset.index));
    }
  }, { root: getComputedStyle(root).overflowY === 'auto' ? root : null, rootMargin: '1000px' });
  deck.slides.forEach((_, index) => {
    const img = el('img', 'page slide');
    img.alt = `第 ${index + 1} 页`;
    img.dataset.index = index;
    img.style.aspectRatio = `${deck.size.width} / ${deck.size.height}`;
    img.style.width = `min(960px, calc(100% - 24px), calc((100vh - 110px) * ${deck.size.width / deck.size.height}))`;
    root.append(img);
    if (index < 2) draw(img, index);
    else observer.observe(img);
  });
  const pages = imagePages(root, () => ({ w: deck.size.width * 0.75, h: deck.size.height * 0.75 }), (img, i) => { if (!img.src) draw(img, i); });
  return { ...cssZoom(root), pages, destroy() { observer.disconnect(); urls.forEach((u) => URL.revokeObjectURL(u)); } };
}

export default async function office(ctx) {
  const { ext, root, data, warn } = ctx;
  try {
    const result = await primary(ctx);
    if (ext === 'doc' || ext === 'ppt') warn(`旧版 .${ext} 格式为实验性支持，个别版式可能与原文件有出入`);
    return result;
  } catch (e) {
    if (ext !== 'doc' && ext !== 'ppt') throw e;
    root.replaceChildren();
    const result = await legacyFallback(ext, data.slice(0), root);
    warn(`此 .${ext} 文件使用兼容模式显示，${ext === 'doc' ? '分页为近似值，图形和复杂版式' : '版式和图形'}可能缺失或变形，重要内容请下载原文件核对`);
    return result;
  }
}
