// 旧版 .doc 兼容模式：正文由 @file-viewer/doc 解析，
// 这里补上它没有提供的三样：列表编号、页眉页脚、分页。
import { el, lib } from '../core.js';

const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const utf16 = new TextDecoder('utf-16le');

// ---------- 列表编号（[MS-DOC] PlfLst / PlfLfo） ----------

export function readLists(table, pairs) {
  const { fcPlfLst: at, lcbPlfLst: size, fcPlfLfo: lfoAt, lcbPlfLfo: lfoSize } = pairs;
  if (!size || !lfoSize) return [];
  const v = view(table);
  const count = v.getInt16(at, true);
  const lists = [];
  for (let i = 0; i < count; i++) {
    const p = at + 2 + i * 28;
    lists.push({ id: v.getInt32(p, true), levels: v.getUint8(p + 26) & 1 ? 1 : 9 });
  }
  let p = at + size;
  const byId = new Map();
  for (const list of lists) {
    const levels = [];
    for (let i = 0; i < list.levels; i++) {
      const start = v.getInt32(p, true);
      const format = v.getUint8(p + 4);
      const follow = v.getUint8(p + 15);
      const chpx = v.getUint8(p + 24);
      const papx = v.getUint8(p + 25);
      let q = p + 28;
      const level = { start, format, follow };
      // 段落属性里只取缩进。
      for (let r = q; r + 2 <= q + papx;) {
        const code = v.getUint16(r, true);
        const length = [1, 1, 2, 4, 2, 2, -1, 3][code >>> 13];
        r += 2;
        if (length < 0) { r += 1 + v.getUint8(r); continue; }
        if (code === 0x840f || code === 0x845e) level.left = v.getInt16(r, true) / 20;
        if (code === 0x8411 || code === 0x8460) level.first = v.getInt16(r, true) / 20;
        r += length;
      }
      q += papx + chpx;
      const chars = v.getUint16(q, true);
      level.text = utf16.decode(table.subarray(q + 2, q + 2 + chars * 2));
      p = q + 2 + chars * 2;
      levels.push(level);
    }
    byId.set(list.id, levels);
  }
  const lfoCount = v.getInt32(lfoAt, true);
  const result = [null]; // 段落里的编号从 1 开始
  for (let i = 0; i < lfoCount; i++) {
    const id = v.getInt32(lfoAt + 4 + i * 16, true);
    result.push(byId.has(id) ? { id, levels: byId.get(id) } : null);
  }
  return result;
}

const roman = (n) => [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
  .reduce((out, [value, mark]) => { while (n >= value) { out += mark; n -= value; } return out; }, '');
const letter = (n) => String.fromCharCode(65 + (n - 1) % 26).repeat(Math.floor((n - 1) / 26) + 1);
const DIGITS = '零一二三四五六七八九';
function chinese(n) {
  if (n <= 0 || n >= 100) return String(n);
  if (n < 10) return DIGITS[n];
  return `${n < 20 ? '' : DIGITS[Math.floor(n / 10)]}十${n % 10 ? DIGITS[n % 10] : ''}`;
}

export function formatNumber(n, format) {
  if (format === 1) return roman(n);
  if (format === 2) return roman(n).toLowerCase();
  if (format === 3) return letter(n);
  if (format === 4) return letter(n).toLowerCase();
  if (format === 18) return n <= 20 ? String.fromCharCode(0x2460 + n - 1) : String(n);
  if (format === 22) return String(n).padStart(2, '0');
  if (format === 30) return '甲乙丙丁戊己庚辛壬癸'[n - 1] ?? String(n);
  if (format >= 37 && format <= 39) return chinese(n);
  return String(n);
}

// 按段落顺序推进计数器，返回该段的编号文字。
export function numberer(lists) {
  const counters = new Map();
  return (listId, depth) => {
    const list = lists[listId];
    const level = list?.levels[depth] ?? list?.levels[0];
    if (!level) return null;
    const counts = counters.get(list.id) ?? [];
    counters.set(list.id, counts);
    counts[depth] = counts[depth] === undefined ? level.start : counts[depth] + 1;
    counts.length = depth + 1; // 下级重新计数
    if (level.format === 255) return { level, label: '' };
    if (level.format === 23) {
      const code = level.text.charCodeAt(0);
      return { level, label: code >= 0xf000 ? (code === 0xf0a7 || code === 0xf06e ? '▪' : '•') : level.text };
    }
    const label = level.text.replace(/[\u0000-\u0008]/g, (mark) => {
      const i = mark.charCodeAt(0);
      return formatNumber(counts[i] ?? list.levels[i]?.start ?? 1, list.levels[i]?.format ?? 0);
    });
    return { level, label };
  };
}

// ---------- 页眉页脚（[MS-DOC] PlcfHdd） ----------

// 返回 [前面各 story 的长度之和, 页眉 story 内的区间]。
function headerStories(table, fib, text) {
  const { fcPlcfHdd: at, lcbPlcfHdd: size } = fib.fibRgFcLcb;
  if (!size || !fib.fibRgLw.ccpHdd) return {};
  const v = view(table);
  const cps = [];
  for (let i = 0; i < size / 4; i++) cps.push(v.getUint32(at + i * 4, true));
  const base = fib.fibRgLw.ccpText + fib.fibRgLw.ccpFtn;
  // 前 6 个是脚注分隔线；之后第一节依次为：偶数页眉、奇数页眉、偶数页脚、奇数页脚、首页页眉、首页页脚。
  const story = (i) => (cps[i + 1] > cps[i] ? { start: base + cps[i], text: text.slice(base + cps[i], base + cps[i + 1]) } : null);
  return { header: story(7), footer: story(9) };
}

function storyNode(story, alignmentAt, className) {
  const box = el('div', className);
  if (!story) return box;
  let cp = story.start;
  for (const line of story.text.split('\r')) {
    // 域：只保留显示结果；页码域换成占位元素，分页时填数字。
    const node = el('div');
    node.style.textAlign = ['left', 'center', 'right', 'justify'][alignmentAt(cp)] ?? 'left';
    cp += line.length + 1;
    const clean = line.replace(/\x13([^\x13\x14\x15]*)(?:\x14([^\x13\x15]*))?\x15/g, (_, code, shown = '') =>
      (/^\s*NUMPAGES/i.test(code) ? '\x01' : /^\s*PAGE\b/i.test(code) ? '\x02' : shown));
    for (const part of clean.split(/([\x01\x02])/)) {
      if (part === '\x01') node.append(el('span', 'doc-pages'));
      else if (part === '\x02') node.append(el('span', 'doc-page'));
      else node.append(part.replace(/[\x00-\x08\x0b-\x1f]/g, ''));
    }
    if (node.textContent.trim() || node.querySelector('span')) box.append(node);
  }
  return box;
}

// ---------- 分页 ----------

export function paginate(root, source, geometry, header, footer) {
  const pages = [];
  let body;
  let limit;
  const open = () => {
    const page = el('div', 'paper legacy-doc doc-sheet');
    Object.assign(page.style, {
      width: `${geometry.width}pt`, minHeight: `${geometry.height}pt`,
      padding: `${geometry.top}pt ${geometry.right}pt ${geometry.bottom}pt ${geometry.left}pt`,
    });
    const head = header.cloneNode(true);
    body = el('div', 'msdoc-root doc-body');
    const foot = footer.cloneNode(true);
    page.append(head, body, foot);
    root.append(page);
    pages.push(page);
    // 正文可用高度 = 页高 - 上下边距（96dpi 下 1pt = 4/3px）。
    limit = (geometry.height - geometry.top - geometry.bottom) * 4 / 3;
  };
  const overflow = () => body.getBoundingClientRect().height > limit + 1;
  open();
  for (const block of source) {
    if (block.dataset.breakBefore && body.childElementCount) open();
    body.append(block);
    if (!overflow()) {
      if (block.dataset.breakAfter) open();
      continue;
    }
    const rows = block.matches('table') ? [...block.rows] : [];
    if (rows.length > 1) {
      // 表格按行拆到后续页面。
      const shell = () => { const t = block.cloneNode(false); const group = t.appendChild(el('tbody')); return [t, group]; };
      let [table, group] = shell();
      block.replaceWith(table);
      for (const row of rows) {
        group.append(row);
        if (overflow() && (group.childElementCount > 1 || body.childElementCount > 1)) {
          row.remove();
          open();
          [table, group] = shell();
          body.append(table);
          group.append(row);
        }
      }
    } else if (body.childElementCount > 1) {
      // 标题等“与下段同页”的段落跟着一起换页。
      const moved = [block];
      for (let prev = block.previousElementSibling; prev && moved.length < 4 && /break-after:\s*avoid/.test(prev.getAttribute('style') || ''); prev = prev.previousElementSibling) moved.unshift(prev);
      if (moved.length === body.childElementCount) moved.splice(0, moved.length - 1);
      moved.forEach((node) => node.remove());
      open();
      body.append(...moved);
    }
    if (block.dataset.breakAfter) open();
  }
  if (pages.length > 1 && !body.childElementCount) pages.pop().remove();
  pages.forEach((page, i) => {
    for (const s of page.querySelectorAll('.doc-page')) s.textContent = i + 1;
    for (const s of page.querySelectorAll('.doc-pages')) s.textContent = pages.length;
  });
  // 窗口比纸张窄时（如手机）整页等比缩小，版式不变。
  const paper = geometry.width * 4 / 3;
  const room = root.clientWidth - 16;
  if (room > 0 && paper > room) root.style.setProperty('--fit', room / paper);
  return pages.length;
}

export async function renderDocCompat(data, root) {
  const base = 'msdoc/';
  const api = await import(lib(`${base}index.js`));
  const rendered = await api.parseMsDocToHtml(data.slice(0));
  const holder = el('div');
  api.mountMsDoc(holder, rendered);
  const style = holder.querySelector('style');
  const content = holder.querySelector('.msdoc-root');
  for (const a of content.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }

  let header = el('div', 'doc-header');
  let footer = el('div', 'doc-footer');
  // 默认 A4。
  const geometry = { width: 595.3, height: 841.9, top: 72, bottom: 72, left: 90, right: 90 };
  try {
    const [{ parseCFB }, { parseFib }, clxLib, { readPapxRuns }, { readTextboxSections }] = await Promise.all(
      ['core/cfb.js', 'msdoc/fib.js', 'msdoc/clx.js', 'msdoc/fkp.js', 'msdoc/sections.js'].map((f) => import(lib(base + f))));
    const cfb = parseCFB(new Uint8Array(data.slice(0)));
    const word = cfb.getStream('/WordDocument');
    const fib = parseFib(word);
    const table = cfb.getStream(fib.base.fWhichTblStm ? '/1Table' : '/0Table');
    const clx = clxLib.parseClx(table, fib.fibRgFcLcb);
    const text = clxLib.extractDocumentText(word, clx);

    const section = readTextboxSections(word, table, fib.fibRgFcLcb, [])[0];
    if (section?.pageWidthTwips && section.pageHeightTwips) {
      geometry.width = section.pageWidthTwips / 20;
      geometry.height = section.pageHeightTwips / 20;
      for (const side of ['top', 'bottom', 'left', 'right']) {
        const twips = section.marginsTwips[side];
        if (twips !== undefined) geometry[side] = Math.abs(twips > 32767 ? twips - 65536 : twips) / 20;
      }
    }

    number(content, api.parseMsDoc(data.slice(0)).blocks, readLists(table, fib.fibRgFcLcb));

    const papx = readPapxRuns(word, table, fib, clx, cfb.getStream('/Data') || new Uint8Array(0));
    const alignmentAt = (cp) => {
      const run = papx.find((r) => r.cpStart <= cp && cp < r.cpEnd);
      return run?.properties?.filter((p) => p.name === 'alignment').pop()?.value ?? 0;
    };
    const stories = headerStories(table, fib, text);
    header = storyNode(stories.header, alignmentAt, 'doc-header');
    footer = storyNode(stories.footer, alignmentAt, 'doc-footer');
  } catch (e) {
    // 补充信息读不出来时，仍然显示正文。
    console.warn('doc 页眉页脚或编号解析失败', e);
  }

  // 分页符拆成“本段之后换页”。
  for (const block of content.children) {
    if (/break-before:\s*page|page-break-before:\s*always/.test(block.getAttribute('style') || '')) block.dataset.breakBefore = '1';
    const mark = block.querySelector('.msdoc-page-break, [data-msdoc-page-break], br[style*="page"], [style*="break-after:page"]');
    if (mark) block.dataset.breakAfter = '1';
  }
  root.append(style);
  return paginate(root, [...content.children], geometry, header, footer);
}

// 把编号文字插到对应的段落前面。渲染结果里段落元素的顺序与解析出的段落一致。
function number(content, blocks, lists) {
  const next = numberer(lists);
  const paragraphs = [];
  const walk = (list) => {
    for (const block of list) {
      if (block.type === 'paragraph') paragraphs.push(block);
      else if (block.type === 'table') for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks?.length ? cell.blocks : cell.paragraphs ?? []);
    }
  };
  walk(blocks);
  const nodes = [...content.querySelectorAll('.msdoc-paragraph')];
  const plain = (value) => (value ?? '').replace(/\s+/g, '');
  let from = 0;
  for (const paragraph of paragraphs) {
    const state = paragraph.paraState ?? {};
    const wanted = plain(paragraph.text);
    if (!state.listId || !wanted) continue;
    // 按文字内容向后找对应的段落元素；找不到就不加编号，避免错位。
    const at = nodes.findIndex((n, i) => i >= from && plain(n.textContent) === wanted);
    const node = nodes[at];
    if (node) from = at + 1;
    const item = next(state.listId, state.listLevel || 0);
    if (!node || !item?.label) continue;
    const span = el('span', 'doc-number', item.label + (item.level.follow === 2 ? '' : '\u00a0'));
    if (item.level.follow === 0) span.style.marginRight = '1em';
    const font = node.querySelector('span');
    if (font) Object.assign(span.style, { fontSize: font.style.fontSize, fontFamily: font.style.fontFamily });
    node.prepend(span);
    if (!node.style.marginLeft && !node.style.paddingLeft && item.level.left) {
      node.style.marginLeft = `${item.level.left}pt`;
      node.style.textIndent = `${item.level.first ?? 0}pt`;
    }
  }
}
