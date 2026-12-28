// 表格打印：用渲染库按屏幕上的样式逐块绘制，再按纸张分页。
import { el, lib } from './core.js';
import { canvasImage } from './pages.js';

// 纸张可打印区域（pt）和页边距。
const MARGIN = 28;
const PAPER = { portrait: [595, 842], landscape: [842, 595] };

// 渲染库画出的行号列宽和列标行高（像素），打印时裁掉。
const HEAD = { width: 50, height: 22 };
const EMU = 9525; // 每像素

// 换算规则与屏幕显示一致：默认列宽 8.43 个字符是 64 像素。
function widthOf(ws, col) {
  if (ws.colHidden?.[col]) return 0;
  const custom = ws.colWidths[col] ?? ws.colWidthRanges?.find((r) => r.min <= col && col <= r.max)?.width;
  return custom === undefined ? Math.round(ws.defaultColWidth * 7) + 5 : Math.round(custom * 7);
}
const heightOf = (ws, rows, row) => {
  const info = rows.get(row);
  if (info?.hidden) return 0;
  return Math.round((ws.rowHeights[row] ?? info?.height ?? ws.defaultRowHeight) * 4 / 3);
};

function usedRange(ws, rows) {
  let row = 0, col = 0;
  const reach = (r, c) => { if (r > row) row = r; if (c > col) col = c; };
  for (const r of ws.rows) for (const cell of r.cells) if (cell.value && cell.value.type !== 'empty') reach(r.index, cell.col);
  for (const m of ws.mergeCells) reach(m.bottom, m.right);
  // 图片和图表的锚点从 0 开始计数，结束位置是“某格左上角再偏移若干距离”，偏移可能跨多格。
  const end = (index, offset, size) => {
    let i = index, rest = offset / EMU;
    while (rest > 0 && i < 20000) rest -= size(++i) || 1;
    return i;
  };
  for (const a of [...ws.images, ...ws.charts, ...(ws.shapeGroups ?? [])]) {
    reach(end(a.toRow, a.toRowOff, (r) => heightOf(ws, rows, r)), end(a.toCol, a.toColOff, (c) => widthOf(ws, c)));
  }
  return { row, col };
}

// 去掉行号和列标，只保留表格内容。
function crop(bitmap, width, height, ratio) {
  const canvas = el('canvas');
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.getContext('2d').drawImage(bitmap, Math.round(HEAD.width * ratio), Math.round(HEAD.height * ratio), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasImage(canvas);
}

// 把连续的行或列按可用长度切成段。
function chunks(total, size, limit) {
  const out = [];
  let from = 1, used = 0;
  for (let i = 1; i <= total; i++) {
    const s = size(i);
    if (used + s > limit && i > from) {
      out.push({ from, count: i - from, length: used });
      from = i;
      used = 0;
    }
    used += s;
  }
  if (used) out.push({ from, count: total - from + 1, length: used });
  return out;
}

export function sheetPrinter(data, options, currentIndex) {
  return async (scope, add, progress, signal, maxPages) => {
    progress('正在读取工作表…');
    const { XlsxWorkbook } = await import(lib('ooxml/xlsx.mjs'));
    const book = await XlsxWorkbook.load(data.slice(0), options);
    try {
      const wanted = scope === 'all'
        ? [...Array(book.sheetCount).keys()].filter((i) => !book.isHidden(i))
        : [currentIndex()];
      let printed = 0;
      for (const index of wanted) {
        const ws = await book.getWorksheet(index);
        const rows = new Map(ws.rows.map((r) => [r.index, r]));
        const used = usedRange(ws, rows);
        if (!used.row || !used.col) continue;
        let total = 0;
        for (let c = 1; c <= used.col; c++) total += widthOf(ws, c);
        const px = (pt) => (pt - 2 * MARGIN) * 4 / 3;
        const [pw, ph] = total > px(PAPER.portrait[0]) ? PAPER.landscape : PAPER.portrait;
        // 略宽于纸张时整体缩小到一页宽（最多缩到 60%），再宽才按列分页。
        const scale = Math.max(0.6, Math.min(1, px(pw) / total));
        const across = chunks(used.col, (c) => widthOf(ws, c), px(pw) / scale);
        const down = chunks(used.row, (r) => heightOf(ws, rows, r), px(ph) / scale);
        if (printed + across.length * down.length > maxPages) throw new Error(`表格超过 ${maxPages} 页，请下载后打印需要的部分`);
        for (const r of down) {
          for (const c of across) {
            progress(`正在生成第 ${++printed} 页`);
            signal.throwIfAborted();
            const range = { row: r.from, col: c.from, rows: r.count, cols: c.count };
            const size = { width: c.length + HEAD.width, height: r.length + HEAD.height, dpr: 2 * scale };
            const img = await crop(await book.renderViewportToBitmap(index, range, size), c.length, r.length, 2 * scale);
            Object.assign(img.style, { width: `${c.length * scale * 0.75}pt`, height: `${r.length * scale * 0.75}pt` });
            const holder = el('div', 'print-grid');
            holder.append(img);
            add(holder, pw, ph, MARGIN);
          }
        }
      }
      if (!printed) throw new Error('没有可打印的内容');
    } finally {
      book.destroy();
    }
  };
}

// CSV / TSV 按纯数据表格打印，由浏览器自动分页。
export function textTable(text, separator, maxRows = 20000) {
  const table = el('table', 'print-table');
  let row = [], field = '', quoted = false, rows = 0;
  const endField = () => { row.push(field); field = ''; };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0]) {
      if (++rows > maxRows) throw new Error(`超过 ${maxRows} 行，请下载后打印需要的部分`);
      const tr = table.insertRow();
      for (const value of row) tr.insertCell().textContent = value;
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !field) quoted = true;
    else if (ch === separator) endField();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') field += ch;
  }
  if (field || row.length) endRow();
  return table;
}
