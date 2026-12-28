// 打印：把要打印的页面完整生成到一个单独容器里，再调用浏览器打印。
// 界面上只渲染可见页，直接打印页面会缺页，所以必须走这里。
import { el } from './core.js';
import { parseRange } from './pages.js';

const MAX_PAGES = 500;
let box;
let sheetStyle;
let running;

export function clearPrint() {
  running?.abort();
  box?.querySelectorAll('img').forEach((img) => img.src.startsWith('blob:') && img.dataset.keep !== '1' && URL.revokeObjectURL(img.src));
  box?.remove();
  sheetStyle?.remove();
  box = sheetStyle = undefined;
}

function dialog(title, body, actions) {
  const d = el('dialog', 'modal');
  d.append(el('h2', '', title), ...body);
  const row = el('div', 'actions');
  row.append(...actions);
  d.append(row);
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal();
  return d;
}

const button = (text, className, onclick) => {
  const b = el('button', className, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
};

// 让用户选择范围。返回 null 表示取消。
function choose(options) {
  return new Promise((resolve) => {
    const radios = options.map(({ label, value, input }, i) => {
      const line = el('label', 'choice');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'scope';
      radio.checked = i === 0;
      line.append(radio, el('span', '', label));
      let field;
      if (input) {
        field = el('input', 'range');
        field.placeholder = input;
        field.setAttribute('aria-label', label);
        field.onfocus = () => { radio.checked = true; };
        line.append(field);
      }
      return { line, radio, field, value };
    });
    const error = el('p', 'error');
    let result = null;
    const ok = () => {
      const picked = radios.find((r) => r.radio.checked);
      try {
        result = picked.value(picked.field?.value);
        d.close();
      } catch (e) {
        error.textContent = e.message;
      }
    };
    const d = dialog('打印', [...radios.map((r) => r.line), error], [button('取消', '', () => d.close()), button('打印', 'primary', ok)]);
    d.addEventListener('close', () => resolve(result));
    d.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
  });
}

// 每种纸张尺寸生成一条命名 @page 规则，支持横竖混排。
function pageRules() {
  const names = new Map();
  sheetStyle = el('style');
  document.head.append(sheetStyle);
  return (w, h, margin = 0) => {
    const key = `${Math.round(w)}x${Math.round(h)}m${margin}`;
    if (!names.has(key)) {
      const name = 'p' + names.size;
      names.set(key, name);
      sheetStyle.sheet.insertRule(`@page ${name}{size:${w}pt ${h}pt;margin:${margin}pt}`, sheetStyle.sheet.cssRules.length);
      sheetStyle.sheet.insertRule(`.print-root .${name}{page:${name}}`, sheetStyle.sheet.cssRules.length);
    }
    return names.get(key);
  };
}

// doc 为当前引擎的返回值：{ pages } 分页文档、{ printSheets } 表格、{ flow } 连续内容。
export async function printDocument(doc) {
  if (document.querySelector('dialog[open]')) return;
  clearPrint();
  let job;
  if (doc.pages) {
    await doc.pages.ready?.();
    const count = doc.pages.count();
    const all = [...Array(count).keys()];
    const picked = count === 1 ? all : await choose([
      { label: `全部（共 ${count} 页）`, value: () => all },
      { label: `当前页（第 ${doc.pages.current() + 1} 页）`, value: () => [doc.pages.current()] },
      { label: '指定页', input: '例如 1-3,8', value: (text) => parseRange(text ?? '', count) },
    ]);
    if (!picked) return;
    if (picked.length > MAX_PAGES) throw new Error(`一次最多打印 ${MAX_PAGES} 页，请指定页码范围`);
    job = async (add, progress) => {
      for (const [done, i] of picked.entries()) {
        progress(`正在生成第 ${done + 1} / ${picked.length} 页`);
        const node = doc.pages.print ? doc.pages.print(i) : await doc.pages.render(i, Math.round(doc.pages.size(i).w / 72 * 150));
        // PDF 等各页尺寸可能不同，渲染过后再取这一页的实际尺寸。
        const { w, h } = doc.pages.size(i);
        add(node, w, h);
      }
    };
  } else if (doc.printSheets) {
    const scope = await choose([
      { label: '当前工作表', value: () => 'current' },
      { label: '全部工作表', value: () => 'all' },
    ]);
    if (!scope) return;
    job = (add, progress, signal) => doc.printSheets(scope, add, progress, signal, MAX_PAGES);
  } else if (doc.flow) {
    job = async (add) => add(await doc.flow());
  } else return;

  const controller = running = new AbortController();
  const status = el('p', '', '正在准备打印…');
  const d = dialog('打印', [el('div', 'spinner'), status], [button('取消', '', () => d.close())]);
  d.addEventListener('close', () => controller.abort());
  box = el('div', 'print-root');
  const rule = pageRules();
  const mine = box;
  // 纸张尺寸为 0 表示连续内容，按 A4 自动分页。
  const add = (node, w, h, margin) => {
    controller.signal.throwIfAborted();
    const wrap = el('div', w ? 'print-page ' : 'print-flow ');
    wrap.classList.add(w ? rule(w, h, margin) : rule(595, 842, 36));
    if (w) Object.assign(wrap.style, { width: `${w - 2 * (margin ?? 0)}pt`, height: `${h - 2 * (margin ?? 0) - 1}pt` });
    wrap.append(node);
    mine.append(wrap);
  };
  try {
    await job(add, (text) => { controller.signal.throwIfAborted(); status.textContent = text; }, controller.signal);
    document.body.append(mine);
    await Promise.all([...mine.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
    if (controller.signal.aborted) return;
    running = undefined;
    d.close();
    addEventListener('afterprint', () => { if (box === mine) clearPrint(); }, { once: true });
    window.print();
  } catch (e) {
    if (controller.signal.aborted) return;
    throw e;
  } finally {
    running = undefined;
    if (d.open) d.close();
  }
}
