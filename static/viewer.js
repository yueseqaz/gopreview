// 预览框架：文件生命周期、统一工具栏和错误兜底。具体格式见 engines/。
import { el, lib, asset } from './core.js';
import { engineFor, detect } from './registry.js';
import { printDocument, clearPrint } from './print.js';
import { thumbnails } from './thumbs.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
const notice = $('notice');
const warn = (msg) => { $('noticeText').textContent = msg; notice.hidden = !msg; };
$('noticeClose').onclick = () => warn('');
const thumbs = thumbnails($('thumbs'), () => active.pages);

const params = new URLSearchParams(location.search);
// 按钮开关：服务端配置决定上限，页面地址或 postMessage 只能进一步关闭。
const options = { download: params.get('download') !== '0', print: params.get('print') !== '0' };
if (params.get('toolbar') === '0') document.documentElement.classList.add('bare');
if (['dark', 'light'].includes(params.get('theme'))) document.documentElement.dataset.theme = params.get('theme');
// 通知嵌入方当前状态。内容只有状态和文件名。
const tell = (type, detail) => { if (parent !== window) parent.postMessage({ type: 'preview:' + type, ...detail }, '*'); };

// 上限来自 config.json，调大后浏览器内存占用会随之增加。
// 按页面地址请求（不带版本号前缀），并带上文件名供服务端按权限返回。
const config = fetch('config.json' + location.search)
  .then((r) => (r.ok ? r.json() : {}))
  .catch(() => ({}))
  .then((c) => ({ download: true, print: true, maxFileMB: 200, maxRows: 500000, maxCells: 4000000, ...c }));
const allowed = (limits, key) => Boolean(limits?.[key] && options[key]);

let current = 0;
let active = {};
let downloadURL;

// 打开过程中的占位界面：纸张骨架、阶段文字和进度条。index.html 里有一份同样的静态版本。
function loadingView() {
  const box = el('div', 'loading');
  box.setAttribute('role', 'status');
  const paper = el('div', 'skeleton');
  for (let i = 0; i < 9; i++) paper.append(el('i'));
  const bar = el('div', 'progress');
  bar.append(el('b'));
  const label = el('p', '', '正在打开…');
  box.append(paper, bar, label);
  box.say = (value, done) => {
    label.textContent = value;
    bar.classList.toggle('known', done !== undefined);
    if (done !== undefined) bar.firstChild.style.width = Math.round(done * 100) + '%';
  };
  return box;
}

// 引擎返回时画面可能还是空白（渲染在 Worker 里进行），等首屏真正出现再撤掉占位界面。
function painted(root, timeout = 8000) {
  const ready = () => [...root.querySelectorAll('canvas, img, svg, video, audio, .paper, .entry, table')].some((node) => {
    if (node.tagName === 'IMG') return node.complete;
    if (node.tagName !== 'CANVAS') return true;
    if (!node.width || !node.height) return false;
    // 缩小到几个像素检查是否已经画了内容。
    const probe = el('canvas');
    probe.width = probe.height = 8;
    const context = probe.getContext('2d', { willReadFrequently: true });
    context.drawImage(node, 0, 0, 8, 8);
    return context.getImageData(0, 0, 8, 8).data.some((v, i) => i % 4 === 3 && v > 0);
  });
  return new Promise((resolve) => {
    const start = performance.now();
    const check = () => {
      let done = false;
      try { done = ready(); } catch { done = true; }
      if (done || performance.now() - start > timeout) resolve();
      else setTimeout(check, 30);
    };
    check();
  });
}

// 下载文件的同时预取渲染库，两者并行。
const HEAVY = {
  docx: ['ooxml/docx.mjs', 'ooxml/docx_parser_bg.wasm'],
  pptx: ['ooxml/pptx.mjs', 'ooxml/pptx_parser_bg.wasm'],
  xlsx: ['ooxml/xlsx.mjs', 'ooxml/xlsx_parser_bg.wasm'],
  pdf: ['pdfjs/pdf.min.mjs', 'pdfjs/pdf.worker.min.mjs'],
};
function warm(ext) {
  engineFor(ext).catch(() => {});
  for (const path of HEAVY[ext] ?? []) fetch(lib(path)).then((r) => r.arrayBuffer()).catch(() => {});
}

// 读取响应并报告进度。
async function download(response, progress) {
  // 压缩传输时 Content-Length 是压缩后的大小，要用原始大小。
  const total = Number(response.headers.get('X-File-Size') || response.headers.get('Content-Length'));
  if (!total || !response.body) return response.arrayBuffer();
  const data = new Uint8Array(total);
  let got = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > total) throw new Error('文件大小与服务端声明不一致');
    data.set(value, got);
    got += value.length;
    progress(got / total);
  }
  return got === total ? data.buffer : data.buffer.slice(0, got);
}

// source 为 { data } 或 { url }（服务端文件，需要时才下载）。
async function show(name, source, back) {
  const id = ++current;
  clearPrint();
  thumbs.clear();
  active.destroy?.();
  active = {};
  if (downloadURL?.startsWith('blob:')) URL.revokeObjectURL(downloadURL);
  downloadURL = undefined;
  $('title').textContent = name;
  document.title = name;
  describe(name, source.data);
  warn('');
  $('back').hidden = !back;
  $('back').onclick = back || null;
  toolbar();
  delete view.dataset.state;
  const root = el('div', 'full');
  root.style.overflow = 'auto';
  const loading = loadingView();
  view.replaceChildren(root, loading);
  let limits;
  // 文件请求和配置请求同时发出，少等一个来回。
  const named = name.split('.').pop().toLowerCase();
  const request = !source.data && named !== 'pdf' ? fetch(source.url) : undefined;
  request?.catch(() => {});
  if (request) warm(named);
  try {
    limits = await config;
    let { data, url } = source;
    const tooBig = () => new Error(`文件超过 ${limits.maxFileMB}MB`);
    let ext = data ? detect(name, data) : name.split('.').pop().toLowerCase();
    // 只有 PDF 能按需分块读取，其余格式需要完整内容。
    if (!request) warm(ext);
    if (!data && ext !== 'pdf') {
      const r = await (request ?? fetch(url));
      if (!r.ok) throw new Error('无法读取文件（HTTP ' + r.status + '）');
      data = await download(r, (done) => id === current && loading.say(`正在下载 ${Math.floor(done * 100)}%`, done));
      describe(name, data);
      loading.say('正在解析…');
      ext = detect(name, data);
    }
    if (id !== current) return;
    downloadURL = url ?? URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
    if (data && data.byteLength > limits.maxFileMB * 1024 * 1024) throw tooBig();
    const engine = await engineFor(ext);
    const result = await engine({
      name, ext, root, data, url: data ? undefined : url, limits, warn,
      open: (n, d) => show(n, { data: d }, () => show(name, data ? { data } : { url }, back)),
    });
    if (id !== current) return result.destroy?.();
    active = result;
    loading.say('正在渲染…');
    await painted(root);
    if (id !== current) return;
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 200);
    toolbar(limits);
    view.dataset.state = 'ok';
    tell('ready', { name });
    // 大文档分批排版，全部排完后刷新总页数。
    if (ext.startsWith('doc') && result.pages?.ready) {
      // 排版完成前页数不全，打印按钮先置灰。
      $('print').disabled = true;
      result.pages.ready().catch(() => {}).then(() => {
        if (id !== current) return;
        $('print').disabled = false;
        refreshPager();
      });
    }
  } catch (e) {
    if (id !== current) return;
    console.error(e);
    view.dataset.state = 'error';
    tell('error', { name });
    const box = el('div', 'hint');
    // 渲染库的报错是英文技术信息，只记到控制台。
    const reason = /[\u4e00-\u9fa5]/.test(e.message) ? e.message : '文件可能已损坏、加密，或包含暂不支持的内容';
    box.append(el('p', '', '无法预览：' + reason));
    if (e.unreadable) downloadURL = undefined;
    if (downloadURL && allowed(limits, 'download')) {
      const a = el('a', 'download', '下载原文件');
      a.href = downloadURL;
      a.download = name;
      box.append(a);
    }
    view.replaceChildren(box);
  }
}

const COLORS = {
  word: 'doc docx docm dot dotx dotm odt rtf wps', sheet: 'xls xlsx xlsm xlt xltx xltm ods csv tsv et',
  slide: 'ppt pptx pptm pps ppsx pot potx odp dps', pdf: 'pdf ofd', image: 'png jpg jpeg gif webp bmp svg ico avif',
  media: 'mp3 wav ogg m4a aac flac mp4 webm mov', pack: 'zip jar rar 7z tar gz tgz bz2 xz',
};

// 标题栏的类型角标和文件大小。
function describe(name, data) {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const badge = $('badge');
  badge.hidden = !ext;
  badge.textContent = ext.slice(0, 4).toUpperCase();
  badge.dataset.kind = Object.keys(COLORS).find((k) => COLORS[k].split(' ').includes(ext)) ?? 'other';
  const n = data?.byteLength;
  $('meta').textContent = n === undefined ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
}

function refreshPager() {
  const pages = active.pages;
  const count = pages?.count() ?? 0;
  $('pager').hidden = $('side').hidden = count < 2;
  if (count < 2) return;
  const at = pages.current();
  $('total').textContent = '/ ' + count;
  if (document.activeElement !== $('page')) $('page').value = at + 1;
  $('prev').disabled = at <= 0;
  $('next').disabled = at >= count - 1;
  thumbs.mark(at, count);
}

let scrollFrame = 0;
view.addEventListener('scroll', () => {
  scrollFrame ||= requestAnimationFrame(() => { scrollFrame = 0; refreshPager(); });
}, true);

function go(index) {
  const count = active.pages?.count() ?? 0;
  if (!count) return;
  active.pages.go(Math.min(count - 1, Math.max(0, index)));
  requestAnimationFrame(refreshPager);
}

// 只显示当前引擎支持的按钮。
let limitsNow;
function toolbar(limits) {
  limitsNow = limits;
  $('zoom').hidden = !active.zoomIn;
  $('search').hidden = !active.find;
  $('print').disabled = false;
  $('print').hidden = !(allowed(limits, 'print') && (active.pages || active.printSheets || active.flow));
  $('query').value = '';
  $('count').textContent = '';
  searched = undefined;
  const a = $('save');
  a.hidden = !(allowed(limits, 'download') && downloadURL);
  if (!a.hidden) Object.assign(a, { href: downloadURL, download: $('title').textContent });
  refreshPager();
}

async function print() {
  if ($('print').hidden || $('print').disabled) return;
  try {
    await printDocument(active);
  } catch (e) {
    console.error(e);
    warn('打印失败：' + (/[\u4e00-\u9fa5]/.test(e.message) ? e.message : '生成打印页面时出错'));
  }
}

$('print').onclick = print;
$('prev').onclick = () => go(active.pages.current() - 1);
$('next').onclick = () => go(active.pages.current() + 1);
$('page').onfocus = (e) => e.target.select();
$('page').onkeydown = (e) => {
  if (e.key !== 'Enter') return;
  const n = parseInt(e.target.value, 10);
  e.target.blur();
  if (n) go(n - 1);
};
$('page').onblur = () => refreshPager();
$('side').onclick = () => { thumbs.toggle(); refreshPager(); };
$('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('preview-theme', theme); } catch { /* 隐私模式下忽略 */ }
};
$('zoomIn').onclick = () => active.zoomIn?.();
$('zoomOut').onclick = () => active.zoomOut?.();
$('fit').onclick = () => active.fit?.();
$('full').hidden = !document.fullscreenEnabled;
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

let searched;
$('query').onkeydown = async (e) => {
  if (e.key !== 'Enter' || !active.find) return;
  const q = e.target.value.trim();
  if (q && q === searched) return void (e.shiftKey ? active.findPrev() : active.findNext());
  searched = q;
  if (!q) return;
  const n = await active.find(q);
  $('count').textContent = n ? `${n} 处` : '无结果';
};
addEventListener('keydown', (e) => {
  const command = e.ctrlKey || e.metaKey;
  if (command && e.key.toLowerCase() === 'f' && active.find) {
    e.preventDefault();
    $('query').focus();
  } else if (command && e.key.toLowerCase() === 'p' && !$('print').hidden) {
    e.preventDefault();
    print();
  } else if (!command && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !$('pager').hidden
      && !e.target.closest?.('input, dialog, video, audio')) {
    go(active.pages.current() + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});

export const preview = (name, data) => show(name, { data });

async function openLocal(f) {
  if (f) preview(f.name, await f.arrayBuffer());
}
$('file').onchange = (e) => { openLocal(e.target.files[0]); e.target.value = ''; };

// 拖放本地文件到页面上。
addEventListener('dragover', (e) => {
  if ($('pick').hidden || !e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  view.classList.add('dropping');
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) view.classList.remove('dropping'); });
addEventListener('drop', (e) => {
  view.classList.remove('dropping');
  if ($('pick').hidden || !e.dataTransfer.files.length) return;
  e.preventDefault();
  openLocal(e.dataTransfer.files[0]);
});

// 同源父页面可直接传入内存中的文件。
addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'preview') return;
  if (e.data.download === false) options.download = false;
  if (e.data.print === false) options.print = false;
  if (typeof e.data.name === 'string' && e.data.data instanceof ArrayBuffer) preview(e.data.name, e.data.data);
});

// file 以及临时签名参数原样转给 raw 接口。
const file = params.get('file');
// ?warm=docx,pdf：只把渲染库下载进缓存，供嵌入方在空闲时预热。
for (const ext of (params.get('warm') ?? '').split(',').filter(Boolean).slice(0, 8)) warm(ext);
function welcome() {
  const box = el('div', 'welcome');
  const card = el('label', 'drop');
  card.htmlFor = 'file';
  card.append(el('strong', '', '把文件拖到这里，或点击选择'), el('span', '', '文件只在浏览器内读取，不会上传'));
  const kinds = el('div', 'kinds');
  for (const [kind, text] of [['word', 'Word'], ['sheet', '表格'], ['slide', '幻灯片'], ['pdf', 'PDF / OFD'], ['image', '图片'], ['media', '音视频'], ['pack', '压缩包']]) {
    const chip = el('span', 'badge', text);
    chip.dataset.kind = kind;
    kinds.append(chip);
  }
  card.append(kinds);
  box.append(card);
  view.replaceChildren(box);
}
if (!file) welcome();
if (file) {
  $('pick').hidden = true;
  show(file.split('/').pop(), { url: 'raw?' + params });
}
