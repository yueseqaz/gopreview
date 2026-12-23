// 所有解析和渲染都在浏览器内完成，渲染库位于 vendor/，按需加载。
const view = document.getElementById('view');
const notice = document.getElementById('notice');
// 上限来自 config.json，调大后浏览器内存占用会随之增加。
const config = fetch(new URL('./config.json', import.meta.url))
  .then((r) => (r.ok ? r.json() : {}))
  .catch(() => ({}))
  .then((c) => ({ maxFileMB: 200, maxRows: 500000, maxCells: 4000000, ...c }));
let limits;
const GiB = 1024 ** 3;
const officeOptions = () => ({
  resourceLimits: { maxArchiveEntryBytes: GiB, maxTotalInflatedBytes: 2 * GiB },
});
const sheetOptions = () => ({
  ...officeOptions(),
  xlsxWorksheetLimits: {
    maxRows: limits.maxRows,
    maxCells: limits.maxCells,
    maxOwnedUtf8Bytes: GiB / 2,
    maxJsonBytes: GiB,
  },
});

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};
const warn = (msg) => { notice.textContent = msg; notice.hidden = !msg; };
const lib = (p) => new URL('./vendor/' + p, import.meta.url).href;

async function pdf(data, root) {
  const pdfjs = await import(lib('pdfjs/pdf.min.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = lib('pdfjs/pdf.worker.min.mjs');
  const task = pdfjs.getDocument({
    data, cMapUrl: lib('pdfjs/cmaps/'), cMapPacked: true,
    standardFontDataUrl: lib('pdfjs/standard_fonts/'), wasmUrl: lib('pdfjs/wasm/'), iccUrl: lib('pdfjs/iccs/'),
  });
  const doc = await task.promise;
  const first = (await doc.getPage(1)).getViewport({ scale: 1.35 });
  // 只渲染滚动到附近的页面。
  const io = new IntersectionObserver((entries) => entries.forEach(async ({ target, isIntersecting }) => {
    if (!isIntersecting) return;
    io.unobserve(target);
    const page = await doc.getPage(Number(target.dataset.page));
    const vp = page.getViewport({ scale: 1.35 });
    target.style.width = vp.width + 'px';
    target.style.aspectRatio = `${vp.width}/${vp.height}`;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const canvas = el('canvas');
    canvas.width = vp.width * ratio;
    canvas.height = vp.height * ratio;
    target.append(canvas);
    await page.render({ canvas, viewport: vp, transform: [ratio, 0, 0, ratio, 0, 0] }).promise;
  }), { root, rootMargin: '800px' });
  for (let i = 1; i <= doc.numPages; i++) {
    const box = el('div', 'page');
    box.dataset.page = i;
    box.style.width = first.width + 'px';
    box.style.aspectRatio = `${first.width}/${first.height}`;
    root.append(box);
    io.observe(box);
  }
  return () => { io.disconnect(); task.destroy(); };
}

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
      const r = await fetch(new URL('./' + path, import.meta.url));
      if (!r.ok) throw new Error('字体加载失败');
      return { data: new Uint8Array(await r.arrayBuffer()) };
    }))
    .catch((e) => { ofdFonts = undefined; throw e; });
  return ofdFonts;
}

async function ofd(data, root) {
  const { OFDDocument } = await loadOfd();
  const doc = await OFDDocument.open({
    source: { kind: 'arraybuffer', data },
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
  return () => { io.disconnect(); doc.close(); };
}

// Word / PowerPoint：docx、pptx 及旧版 doc、ppt 走同一套渲染器。
async function scrolling(kind, data, root, ext) {
  const Name = kind === 'docx' ? 'DocxScrollViewer' : 'PptxScrollViewer';
  const module = await import(lib(`ooxml/${kind}.mjs`));
  const options = officeOptions();
  if (ext === 'doc') options.legacyDoc = (await import(lib('legacy/doc.mjs'))).legacyDoc;
  if (ext === 'ppt') options.legacyPpt = (await import(lib('legacy/ppt.mjs'))).legacyPpt;
  if (ext === 'odt') options.odt = (await import(lib('odf/odt.mjs'))).odt;
  if (ext === 'odp') options.odp = (await import(lib('odf/odp.mjs'))).odp;
  const viewer = new module[Name](root, options);
  await viewer.load(data);
  return () => viewer.destroy();
}

function decodeText(data) {
  const b = new Uint8Array(data);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder('gb18030').decode(b); }
}

async function spreadsheet(data, root, ext) {
  const { XlsxViewer, XlsxSheetViewer } = await import(lib('ooxml/xlsx.mjs'));
  if (ext === 'csv' || ext === 'tsv') {
    // 先统一成 UTF-8，兼容中文 Excel 常见的 GBK CSV。
    const bytes = new TextEncoder().encode(decodeText(data));
    const canvas = el('canvas', 'full');
    root.append(canvas);
    const sheet = new XlsxSheetViewer(canvas, sheetOptions());
    await sheet.load(bytes.buffer, { format: ext });
    return () => sheet.destroy();
  }
  const options = sheetOptions();
  if (ext === 'xls') options.legacyXls = (await import(lib('legacy/xls.mjs'))).legacyXls;
  if (ext === 'ods') options.ods = (await import(lib('odf/ods.mjs'))).ods;
  const viewer = new XlsxViewer(root, options);
  await viewer.load(data);
  return () => viewer.destroy();
}

// 旧版格式：主渲染器不支持某些文件结构时，换用专门的解析库。
async function legacyFallback(ext, data, root) {
  if (ext === 'doc') {
    const { parseMsDocToHtml, mountMsDoc } = await import(lib('msdoc/index.js'));
    const rendered = await parseMsDocToHtml(data);
    const paper = el('div', 'paper legacy-doc');
    root.append(paper);
    mountMsDoc(paper, rendered);
    for (const a of paper.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return () => {};
  }
  const { parse, slideToSvgFile } = await import(lib('webppt/core.js'));
  const deck = await parse(data);
  const urls = [];
  // 以 <img> 显示 SVG：其中的任何脚本都不会执行。
  for (const slide of deck.slides) {
    const svg = await slideToSvgFile(deck, slide);
    const img = el('img', 'page slide');
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    urls.push(img.src);
    root.append(img);
  }
  return () => urls.forEach((u) => URL.revokeObjectURL(u));
}

const images = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', bmp: 'bmp', svg: 'svg+xml', ico: 'x-icon', avif: 'avif' };
const media = {
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
const archives = ['zip', 'jar', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'];
// 同类格式归并到主渲染器；wps/et/dps 是 WPS 文字、表格、演示。
const aliases = {
  docm: 'docx', dotx: 'docx', dotm: 'docx', dot: 'doc', wps: 'doc',
  xltx: 'xlsx', xltm: 'xlsx', xlt: 'xls', et: 'xls',
  pptm: 'pptx', ppsx: 'pptx', potx: 'pptx', pps: 'ppt', pot: 'ppt', dps: 'ppt',
};

// 扩展名和实际内容不符很常见（如 docx 被改名成 doc），按文件头纠正。
function detect(name, data) {
  const ext = name.split('.').pop().toLowerCase();
  const kind = aliases[ext] || ext;
  const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  const ole = head[0] === 0xd0 && head[1] === 0xcf;
  if (zip && ['doc', 'xls', 'ppt'].includes(kind)) return kind + 'x';
  if (ole && ['docx', 'xlsx', 'pptx'].includes(kind)) return kind.slice(0, -1);
  return kind;
}

function looksLikeText(data) {
  return data.byteLength < 2 * 1024 * 1024 && !new Uint8Array(data, 0, Math.min(8000, data.byteLength)).includes(0);
}

const humanSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

async function archive(name, data, root, back) {
  const { openArchive } = await import('./archive.js');
  const pack = await openArchive(name, data);
  const box = el('div', 'paper files');
  box.append(el('p', 'count', `共 ${pack.entries.length} 个文件，点击预览`));
  for (const entry of pack.entries) {
    const row = el('button', 'entry');
    row.append(el('span', '', entry.name), el('small', '', humanSize(entry.size)));
    row.onclick = async () => {
      row.disabled = true;
      try {
        const inner = await entry.read();
        preview(entry.name.split('/').pop(), inner, () => preview(name, data, back));
      } catch (e) {
        warn(`无法解压 ${entry.name}：${e.message}。可返回后下载整个压缩包。`);
        showDownload(name, data);
      }
    };
    box.append(row);
  }
  root.append(box);
  return () => pack.close();
}

async function render(ext, data, root, name, back) {
  if (ext === 'pdf') return pdf(data, root);
  if (ext === 'ofd') return ofd(data, root);
  if (['docx', 'doc', 'odt'].includes(ext)) return scrolling('docx', data, root, ext);
  if (['pptx', 'ppt', 'odp'].includes(ext)) return scrolling('pptx', data, root, ext);
  if (['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'].includes(ext)) return spreadsheet(data, root, ext);
  if (archives.includes(ext)) return archive(name, data, root, back);
  if (images[ext] || media[ext]) {
    const type = images[ext] ? 'image/' + images[ext] : media[ext];
    const node = el(images[ext] ? 'img' : type.split('/')[0], 'page');
    node.controls = true;
    const url = URL.createObjectURL(new Blob([data], { type }));
    await new Promise((resolve, reject) => {
      node.onload = node.onloadedmetadata = resolve;
      node.onerror = () => reject(new Error('浏览器无法解码该文件'));
      node.src = url;
      root.append(node);
    });
    return () => URL.revokeObjectURL(url);
  }
  if (looksLikeText(data)) root.append(el('div', 'paper', decodeText(data)));
  else throw new Error('暂不支持预览 .' + ext);
}

// 打不开时的兜底：下载原文件。
function showDownload(name, data) {
  const a = el('a', 'download', '下载原文件');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
  a.download = name;
  notice.append(' ', a);
  return a;
}

let current = 0;
let dispose;

export async function preview(name, data, back) {
  const id = ++current;
  dispose?.();
  dispose = undefined;
  document.getElementById('title').textContent = name;
  document.title = name;
  warn('');
  const backButton = document.getElementById('back');
  backButton.hidden = !back;
  backButton.onclick = back || null;
  delete view.dataset.state;
  const root = el('div', 'full');
  root.style.overflow = 'auto';
  view.replaceChildren(root);
  const ext = detect(name, data);
  try {
    limits = await config;
    if (data.byteLength > limits.maxFileMB * 1024 * 1024) throw new Error(`文件超过 ${limits.maxFileMB}MB`);
    let cleanup, fallback = false;
    try {
      // 渲染器会接管缓冲区，这里传副本，保留原数据给后备解析器。
      cleanup = await render(ext, data.slice(0), root, name, back);
    } catch (e) {
      if (ext !== 'doc' && ext !== 'ppt') throw e;
      if (id !== current) return;
      root.replaceChildren();
      cleanup = await legacyFallback(ext, data, root);
      fallback = true;
    }
    if (id !== current) return cleanup?.();
    dispose = cleanup;
    if (fallback) warn(`此 .${ext} 文件使用兼容模式显示，版式可能与原文件有出入`);
    else if (['doc', 'ppt', 'xls'].includes(ext)) warn(`旧版 .${ext} 格式为实验性支持，个别版式可能与原文件有出入`);
    view.dataset.state = 'ok';
  } catch (e) {
    if (id !== current) return;
    console.error(e);
    view.dataset.state = 'error';
    const box = el('div', 'hint');
    // 渲染库的报错是英文技术信息，只记到控制台。
    const reason = /[\u4e00-\u9fa5]/.test(e.message) ? e.message : '文件可能已损坏、加密，或包含暂不支持的内容';
    box.append(el('p', '', '无法预览：' + reason));
    view.replaceChildren(box);
    box.append(showDownload(name, data));
  }
}

document.getElementById('file').onchange = async (e) => {
  const f = e.target.files[0];
  if (f) preview(f.name, await f.arrayBuffer());
};

// 同源父页面可直接传入内存中的文件。
addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'preview') return;
  if (typeof e.data.name === 'string' && e.data.data instanceof ArrayBuffer) preview(e.data.name, e.data.data);
});

const file = new URLSearchParams(location.search).get('file');
if (file) {
  document.getElementById('pick').hidden = true;
  view.replaceChildren(el('p', 'hint', '加载中…'));
  fetch('raw?file=' + encodeURIComponent(file))
    .then(async (r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      await preview(file.split('/').pop(), await r.arrayBuffer());
    })
    .catch((e) => view.replaceChildren(el('p', 'hint', '无法读取文件：' + e.message)));
}
