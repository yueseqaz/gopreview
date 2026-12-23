// 压缩包读取。zip 自行解析以兼容 GBK 中文文件名；rar、7z、tar 等交给 libarchive。
const MAX_ENTRY = 200 * 1024 * 1024; // 单个条目解压上限，防止压缩炸弹
const MAX_LIST = 5000;
const tooBig = () => new Error('压缩包内该文件超过 200MB');

async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_ENTRY) { await reader.cancel(); throw tooBig(); }
    chunks.push(value);
  }
  return new Blob(chunks).arrayBuffer();
}

function decodeName(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

// 返回 null 表示不是这里能处理的 zip（如 zip64），改用 libarchive。
function readZip(data) {
  const v = new DataView(data);
  let end = -1;
  for (let i = data.byteLength - 22; i >= Math.max(0, data.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) return null;
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) return null;
  const entries = [];
  for (let i = 0; i < count && entries.length < MAX_LIST; i++) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) return null;
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true);
    const name = decodeName(new Uint8Array(data, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (name.endsWith('/')) continue;
    entries.push({
      name, size,
      async read() {
        if (flags & 1) throw new Error('该文件已加密');
        if (size > MAX_ENTRY) throw tooBig();
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        const body = data.slice(start, start + packed);
        if (method === 0) return body;
        if (method === 8) return inflate(body);
        throw new Error('不支持的压缩算法');
      },
    });
  }
  return { entries, close() {} };
}

async function readOther(name, data) {
  const { Archive } = await import('./vendor/libarchive/libarchive.js');
  Archive.init({ workerUrl: new URL('./vendor/libarchive/worker-bundle.js', import.meta.url).href });
  const archive = await Archive.open(new File([data], name));
  try {
    if (await archive.hasEncryptedData()) throw new Error('不支持预览加密压缩包');
    const list = await archive.getFilesArray();
    const entries = list.slice(0, MAX_LIST).map(({ file, path }) => ({
      name: path + file.name,
      size: file.size,
      async read() {
        if (file.size > MAX_ENTRY) throw tooBig();
        return (await file.extract()).arrayBuffer();
      },
    }));
    return { entries, close: () => archive.close() };
  } catch (e) {
    await archive.close();
    throw e;
  }
}

export async function openArchive(name, data) {
  return (/\.(zip|jar)$/i.test(name) && readZip(data)) || readOther(name, data);
}
