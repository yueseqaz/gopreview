import { el, lib, decodeText } from '../core.js';
import { sheetOptions, controls } from './office-common.js';
import { openArchive } from '../archive.js';
import { sheetPrinter, textTable } from '../sheet-print.js';

// 程序导出的表格常常只有公式、没有结果，需要明确告诉用户，避免把空白当成没有数据。
async function uncachedFormulas(data) {
  let count = 0;
  try {
    const pack = await openArchive('book.zip', data.slice(0));
    for (const entry of pack.entries) {
      if (!/^xl\/worksheets\/[^/]+\.xml$/.test(entry.name) || entry.size > 30 * 1024 * 1024) continue;
      const xml = new TextDecoder().decode(await entry.read());
      // 公式单元格里没有 <v>，或 <v> 为空。文本结果（t="str"）允许是空串。
      for (const [, attrs, body] of xml.matchAll(/<c\b([^>]*?)(?<!\/)>([\s\S]*?)<\/c>/g)) {
        if (/<f[\s>/]/.test(body) && !/<v>[^<]+<\/v>/.test(body) && !/t="str"/.test(attrs)) count++;
      }
    }
    pack.close();
  } catch (e) {
    console.warn('公式检查失败', e);
  }
  return count;
}

function convertXls(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../xls-worker.js', import.meta.url), { type: 'module' });
    const done = (fn, value) => { clearTimeout(timer); worker.terminate(); fn(value); };
    const timer = setTimeout(() => done(reject, new Error('解析超时')), 60000);
    worker.onmessage = ({ data: r }) => (r.error ? done(reject, new Error(r.error)) : done(resolve, r.out));
    worker.onerror = () => done(reject, new Error('解析失败'));
    worker.postMessage(data);
  });
}

export default async function sheet({ ext, root, data, limits, warn }) {
  const { XlsxViewer, XlsxSheetViewer } = await import(lib('ooxml/xlsx.mjs'));
  if (ext === 'csv' || ext === 'tsv') {
    // 先统一成 UTF-8，兼容中文 Excel 常见的 GBK CSV。
    const bytes = new TextEncoder().encode(decodeText(data));
    const canvas = el('canvas', 'full');
    root.append(canvas);
    const viewer = new XlsxSheetViewer(canvas, sheetOptions(limits));
    await viewer.load(bytes.buffer.slice(0), { format: ext });
    return { ...controls(viewer), flow: async () => textTable(new TextDecoder().decode(bytes), ext === 'tsv' ? '\t' : ',') };
  }
  const options = { ...sheetOptions(limits), showZoomSlider: false };
  if (ext === 'xls') options.legacyXls = (await import(lib('legacy/xls.mjs'))).legacyXls;
  if (ext === 'ods') options.ods = (await import(lib('odf/ods.mjs'))).ods;
  let viewer = new XlsxViewer(root, options);
  try {
    await viewer.load(data.slice(0));
  } catch (e) {
    if (ext !== 'xls') throw e;
    viewer.destroy();
    root.replaceChildren();
    const converted = await convertXls(data.slice(0));
    viewer = new XlsxViewer(root, { ...sheetOptions(limits), showZoomSlider: false });
    await viewer.load(converted);
    warn('此 .xls 文件使用兼容模式显示：保留数据和合并单元格，颜色、边框、图表等可能丢失');
    return { ...controls(viewer), printSheets: sheetPrinter(converted, sheetOptions(limits), () => viewer.sheetIndex) };
  }
  if (ext === 'xlsx' || ext === 'xlsm') {
    // 检查放在后台，不拖慢表格显示。
    uncachedFormulas(data).then((missing) => {
      if (missing && root.isConnected) warn(`有 ${missing} 个公式单元格在文件里没有保存计算结果，会显示为空（预览不计算公式）。用 Excel 或 WPS 打开保存一次即可`);
    });
  }
  if (ext === 'xls') warn('旧版 .xls 格式为实验性支持，个别版式可能与原文件有出入');
  return { ...controls(viewer), printSheets: sheetPrinter(data, options, () => viewer.sheetIndex) };
}
