// RTF 预览：自带解析器。支持字体/字号/颜色、段落、表格（含合并单元格）、
// 图片（PNG/JPEG）、页眉页脚和分页。文本只经 textContent 写入页面，不解析任何 HTML。
import { sheetPages } from '../pages.js';
import { el, cssZoom } from '../core.js';
import { paginate } from './doc-compat.js';

const CHARSETS = { 77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250' };
const CODEPAGES = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 65001: 'utf-8' };
const SYMBOLS = { tab: '\t', emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: '\u2003', enspace: '\u2002', '~': '\u00a0', _: '\u2011' };
// 整组都不显示的内容。
const SKIP = new Set('stylesheet info revtbl rsidtbl generator listtable listoverridetable themedata datastore latentstyles xmlnstbl filetbl nonshppict sp objdata bkmkstart bkmkend ftnsep ftnsepc aftnsep pgdsctbl'.split(' '));
const ALIGN = { ql: 'left', qc: 'center', qr: 'right', qj: 'justify', qd: 'justify' };

export function parseRtf(data) {
  const src = new TextDecoder('latin1').decode(data); // 一个字节对应一个字符
  const fonts = new Map();
  const colors = [];
  const page = { paperw: 11906, paperh: 16838, margl: 1800, margr: 1800, margt: 1440, margb: 1440 };
  const fixed = new Set();
  let codepage = 'windows-1252';
  let defaultFont = 0;

  const flow = () => ({ blocks: [], runs: [], cell: [], cells: [], table: null });
  const body = flow();
  const header = flow();
  const footer = flow();

  let state = { flow: body, dest: '', skip: false, uc: 1, chp: {}, pap: {} };
  const stack = [];
  let bytes = [];
  let toSkip = 0; // \u 之后要忽略的替代字符数
  let row = { defs: [], current: {}, left: 0 };
  let font = null;
  let color = {};
  let picture = null;

  const decoder = () => {
    const f = fonts.get(state.chp.f ?? defaultFont);
    try { return new TextDecoder(CHARSETS[f?.charset] ?? codepage); }
    catch { return new TextDecoder('windows-1252'); }
  };
  const flushBytes = () => {
    if (!bytes.length) return;
    const text = decoder().decode(new Uint8Array(bytes));
    bytes = [];
    put(text);
  };
  const put = (text) => {
    if (state.skip || !text) return;
    if (state.dest === 'fonttbl') { if (font) font.name += text; return; }
    if (state.dest === 'colortbl') {
      for (const ch of text) if (ch === ';') { colors.push('r' in color ? `rgb(${color.r},${color.g},${color.b})` : ''); color = {}; }
      return;
    }
    if (state.dest === 'fldinst') { state.field.code += text; return; }
    if (state.dest === 'pict') { picture.hex.push(text); return; }
    if (state.chp.v) return; // 隐藏文字
    const style = JSON.stringify(state.chp);
    const last = state.flow.runs.at(-1);
    if (last && last.style === style && last.text !== undefined) last.text += text;
    else state.flow.runs.push({ text, style });
  };

  const span = (run) => {
    if (run.node) return run.node;
    const c = JSON.parse(run.style);
    const node = el('span', '', run.text);
    const s = node.style;
    const names = [c.f ?? defaultFont, c.ea].map((i) => fonts.get(i)?.name.replace(/;.*$/, '').replace(/"/g, '').trim()).filter(Boolean);
    if (names.length) s.fontFamily = [...names.map((n) => `"${n}"`), 'serif'].join(', ');
    s.fontSize = `${(c.fs ?? 24) / 2}pt`;
    if (c.b) s.fontWeight = 'bold';
    if (c.i) s.fontStyle = 'italic';
    const lines = [c.ul && 'underline', c.strike && 'line-through'].filter(Boolean);
    if (lines.length) s.textDecoration = lines.join(' ');
    if (c.cf && colors[c.cf]) s.color = colors[c.cf];
    if (c.highlight && colors[c.highlight]) s.background = colors[c.highlight];
    if (c.vert) { s.verticalAlign = c.vert; s.fontSize = `${(c.fs ?? 24) / 3}pt`; }
    return node;
  };

  const paragraph = () => {
    const p = state.pap;
    const node = el('p', 'rtf-p');
    const s = node.style;
    s.textAlign = p.align ?? 'left';
    if (p.li) s.marginLeft = `${p.li / 20}pt`;
    if (p.ri) s.marginRight = `${p.ri / 20}pt`;
    if (p.fi) s.textIndent = `${p.fi / 20}pt`;
    if (p.sb) s.marginTop = `${p.sb / 20}pt`;
    if (p.sa) s.marginBottom = `${p.sa / 20}pt`;
    // \slmult1 时 240 表示单倍行距；否则是固定值（缇）。
    if (p.sl) s.lineHeight = p.slmult ? String(Math.abs(p.sl) / 240 * 1.15) : `${Math.abs(p.sl) / 20}pt`;
    if (p.keepn) s.breakAfter = 'avoid';
    if (p.pagebb) node.dataset.breakBefore = '1';
    const runs = state.flow.runs;
    state.flow.runs = [];
    if (runs.length) node.append(...runs.map(span));
    else { node.append(el('br')); s.fontSize = `${(state.chp.fs ?? 24) / 2}pt`; }
    return node;
  };

  const closeTable = (f) => {
    if (f.table) f.blocks.push(f.table.node);
    f.table = null;
  };
  const endParagraph = () => {
    const f = state.flow;
    const node = paragraph();
    if (state.pap.intbl) f.cell.push(node);
    else { closeTable(f); f.blocks.push(node); }
  };
  const endCell = () => {
    state.flow.cell.push(paragraph());
    state.flow.cells.push(state.flow.cell);
    state.flow.cell = [];
  };
  const endRow = () => {
    const f = state.flow;
    const defs = row.defs;
    const edges = defs.map((d) => d.x);
    const key = `${row.left}:${edges}`;
    if (f.table?.key !== key) {
      closeTable(f);
      const node = el('table', 'rtf-table');
      const cols = node.appendChild(el('colgroup'));
      let previous = row.left;
      for (const x of edges) { const col = cols.appendChild(el('col')); col.style.width = `${Math.max(0, x - previous) / 20}pt`; previous = x; }
      node.style.width = `${((edges.at(-1) ?? row.left) - row.left) / 20}pt`;
      if (row.left > 0) node.style.marginLeft = `${row.left / 20}pt`;
      f.table = { key, node, body: node.appendChild(el('tbody')), open: [] };
    }
    const tr = f.table.body.appendChild(el('tr'));
    let merged = null;
    f.cells.forEach((content, i) => {
      const def = defs[i] ?? {};
      if (def.hmerge && merged) { merged.colSpan += 1; return; }
      if (def.vmerge && f.table.open[i]) { f.table.open[i].rowSpan += 1; return; }
      const td = tr.appendChild(el('td'));
      td.append(...content);
      if (def.border) td.style.border = '1px solid #444';
      if (def.shade && colors[def.shade]) td.style.background = colors[def.shade];
      if (def.valign) td.style.verticalAlign = def.valign;
      merged = def.hfirst ? td : null;
      f.table.open[i] = def.vfirst ? td : null;
    });
    f.cells = [];
    f.cell = [];
  };

  const image = () => {
    const hex = picture.hex.join('').replace(/[^0-9a-fA-F]/g, '');
    const flowRuns = state.flow.runs;
    if (!picture.type) { flowRuns.push({ node: el('span', 'rtf-missing', '［图片格式不支持］') }); return; }
    let binary = picture.binary ?? '';
    for (let i = 0; i + 1 < hex.length; i += 2) binary += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
    const img = el('img', 'rtf-image');
    img.src = `data:image/${picture.type};base64,${btoa(binary)}`;
    if (picture.w) img.style.width = `${picture.w * (picture.sx ?? 100) / 2000}pt`;
    flowRuns.push({ node: img });
  };

  // 控制字处理。
  const control = (word, n) => {
    if (SKIP.has(word)) { state.skip = true; return; }
    if (state.dest === 'fonttbl') {
      if (word === 'f') { font = { name: '', charset: 0 }; fonts.set(n, font); }
      else if (word === 'fcharset' && font) font.charset = n;
      return;
    }
    if (state.dest === 'colortbl') {
      if (word === 'red') color.r = n; else if (word === 'green') color.g = n; else if (word === 'blue') color.b = n;
      return;
    }
    if (state.dest === 'pict') {
      if (word === 'pngblip') picture.type = 'png';
      else if (word === 'jpegblip') picture.type = 'jpeg';
      else if (word === 'picwgoal') picture.w = n;
      else if (word === 'picscalex') picture.sx = n;
      return;
    }
    const c = state.chp;
    const p = state.pap;
    const on = n !== 0;
    if (word in SYMBOLS) return put(SYMBOLS[word]);
    if (word in ALIGN) { p.align = ALIGN[word]; return; }
    if (word in page) { page[word] = n; return; }
    // 节级页面设置优先于全局设置。
    const section = { pgwsxn: 'paperw', pghsxn: 'paperh', marglsxn: 'margl', margrsxn: 'margr', margtsxn: 'margt', margbsxn: 'margb' }[word];
    if (section) { if (!fixed.has(section)) { page[section] = n; fixed.add(section); } return; }
    switch (word) {
      case 'ansicpg': codepage = CODEPAGES[n] ?? `windows-${n}`; break;
      case 'deff': defaultFont = n; break;
      case 'fonttbl': case 'colortbl': state.dest = word; break;
      case 'header': case 'headerr': if (header.blocks.length) { state.skip = true; break; } state.flow = header; state.pap = {}; break;
      case 'footer': case 'footerr': if (footer.blocks.length) { state.skip = true; break; } state.flow = footer; state.pap = {}; break;
      case 'headerl': case 'headerf': case 'footerl': case 'footerf': state.skip = true; break;
      case 'fldinst': state.dest = 'fldinst'; break;
      case 'field': state.field = { code: '' }; break;
      case 'fldrslt': {
        const code = state.field?.code ?? '';
        const kind = /^\s*NUMPAGES/i.test(code) ? 'doc-pages' : /^\s*PAGE\b/i.test(code) ? 'doc-page' : '';
        if (kind) { const node = span({ text: '1', style: JSON.stringify(c) }); node.className = kind; state.flow.runs.push({ node }); state.skip = true; }
        break;
      }
      case 'pict': state.dest = 'pict'; picture = { hex: [], owner: stack.length }; break;
      case 'uc': state.uc = n; break;
      case 'u': put(String.fromCharCode(n < 0 ? n + 65536 : n)); toSkip = state.uc; break;
      case 'plain': state.chp = {}; break;
      case 'f': c.f = n; break;
      // 中文等东亚文字的字体、字号、加粗写在 \dbch 之后的 \af、\afs、\ab 里。
      case 'dbch': c.dbch = true; break;
      case 'loch': case 'hich': case 'ltrch': case 'rtlch': c.dbch = false; break;
      case 'af': if (c.dbch) c.ea = n; break;
      case 'afs': if (c.dbch) c.fs = n; break;
      case 'ab': if (c.dbch) c.b = on; break;
      case 'fs': c.fs = n; break;
      case 'b': c.b = on; break;
      case 'i': c.i = on; break;
      case 'ul': c.ul = on; break;
      case 'ulnone': c.ul = false; break;
      case 'strike': c.strike = on; break;
      case 'v': c.v = on; break;
      case 'cf': c.cf = n; break;
      case 'highlight': case 'chcbpat': c.highlight = n; break;
      case 'super': c.vert = 'super'; break;
      case 'sub': c.vert = 'sub'; break;
      case 'nosupersub': delete c.vert; break;
      case 'pard': state.pap = {}; break;
      case 'li': case 'ri': case 'fi': case 'sb': case 'sa': case 'sl': p[word] = n; break;
      case 'slmult': p.slmult = on; break;
      case 'keepn': case 'pagebb': case 'intbl': p[word] = true; break;
      case 'par': case 'nestcell': endParagraph(); break;
      case 'line': put('\n'); break;
      case 'page': case 'sect': {
        if (state.flow.runs.length) endParagraph();
        closeTable(state.flow);
        const last = state.flow.blocks.at(-1);
        if (last) last.dataset.breakAfter = '1';
        break;
      }
      case 'trowd': row = { defs: [], current: {}, left: 0 }; break;
      case 'trleft': row.left = n; break;
      case 'clmgf': row.current.hfirst = true; break;
      case 'clmrg': row.current.hmerge = true; break;
      case 'clvmgf': row.current.vfirst = true; break;
      case 'clvmrg': row.current.vmerge = true; break;
      case 'brdrs': case 'brdrth': case 'brdrdb': row.current.border = true; break;
      case 'clcbpat': row.current.shade = n; break;
      case 'clvertalc': row.current.valign = 'middle'; break;
      case 'clvertalb': row.current.valign = 'bottom'; break;
      case 'cellx': row.defs.push({ ...row.current, x: n }); row.current = {}; break;
      case 'cell': endCell(); break;
      case 'row': endRow(); break;
    }
  };

  const token = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|([\r\n]+)|([^\\{}\r\n]+)/g;
  let starred = false;
  for (let m; (m = token.exec(src));) {
    const [, word, num, hex, symbol, brace, newline, text] = m;
    if (newline) continue;
    if (hex) {
      if (toSkip) toSkip--; else if (!state.skip) bytes.push(parseInt(hex, 16));
      continue;
    }
    if (text) {
      let start = Math.min(toSkip, text.length);
      toSkip -= start;
      if (state.dest === 'pict' || state.dest === 'colortbl') { flushBytes(); put(text.slice(start)); }
      else if (!state.skip) for (; start < text.length; start++) bytes.push(text.charCodeAt(start) & 0xff);
      continue;
    }
    flushBytes();
    if (brace === '{') {
      if (stack.length > 200) throw new Error('RTF 嵌套层级过深');
      stack.push(state);
      state = { ...state, chp: { ...state.chp }, pap: { ...state.pap } };
      toSkip = 0;
    } else if (brace === '}') {
      if (picture && state.dest === 'pict' && stack.at(-1)?.dest !== 'pict') {
        const done = picture;
        state = stack.pop();
        picture = done;
        if (!state.skip) image();
        picture = null;
      } else {
        // 页眉页脚组结束时，收尾最后一段。
        const closing = state.flow;
        if (closing !== body && stack.at(-1)?.flow === body) { if (closing.runs.length) endParagraph(); closeTable(closing); }
        state = stack.pop() ?? state;
      }
      toSkip = 0;
    } else if (symbol) {
      if (symbol === '*') starred = true;
      else if (symbol === '\n' || symbol === '\r') control('par');
      else if (symbol in SYMBOLS) put(SYMBOLS[symbol]);
      else if ('\\{}'.includes(symbol)) { if (toSkip) toSkip--; else put(symbol); }
    } else {
      const n = num === undefined ? undefined : Number(num);
      if (word === 'bin') { // 后面是 n 个原始字节
        if (picture && !state.skip) picture.binary = src.substr(token.lastIndex, n);
        token.lastIndex += Math.max(0, n || 0);
      } else if (starred && !['shppict', 'fldinst', 'shpinst', 'nesttableprops'].includes(word)) state.skip = true;
      else if (!state.skip) control(word, n);
      starred = false;
    }
  }
  flushBytes();
  state = { flow: body, chp: state.chp, pap: state.pap, skip: false };
  if (body.runs.length) endParagraph();
  closeTable(body);
  return { blocks: body.blocks, header: header.blocks, footer: footer.blocks, page };
}

export default async function rtf({ data, root }) {
  const doc = parseRtf(data);
  const pt = (twips) => twips / 20;
  const geometry = {
    width: pt(doc.page.paperw), height: pt(doc.page.paperh),
    left: pt(doc.page.margl), right: pt(doc.page.margr), top: pt(doc.page.margt), bottom: pt(doc.page.margb),
  };
  const header = el('div', 'doc-header');
  header.append(...doc.header);
  const footer = el('div', 'doc-footer');
  footer.append(...doc.footer);
  paginate(root, doc.blocks, geometry, header, footer);
  return { ...cssZoom(root), pages: sheetPages(root), destroy() {} };
}
