// 主渲染器打不开的 .xls：在独立线程里转成 xlsx 数据，仅在内存中使用。
import * as XLSX from './vendor/sheetjs/xlsx.mjs';
import * as codepages from './vendor/sheetjs/cpexcel.full.mjs';

XLSX.set_cptable(codepages); // 旧版中文 xls 需要代码页

onmessage = ({ data }) => {
  try {
    const book = XLSX.read(new Uint8Array(data), { type: 'array', cellNF: true, cellStyles: true });
    const out = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    postMessage({ out }, [out]);
  } catch (e) {
    postMessage({ error: e.message });
  }
};
