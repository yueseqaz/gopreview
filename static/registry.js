// 格式到引擎的映射。引擎按需加载；新增格式只需在这里注册。
const engines = new Map();

export function register(extensions, load) {
  for (const ext of extensions.split(' ')) engines.set(ext, load);
}

register('pdf', () => import('./engines/pdf.js'));
register('rtf', () => import('./engines/rtf.js'));
register('ofd', () => import('./engines/ofd.js'));
register('docx doc odt pptx ppt odp', () => import('./engines/office.js'));
register('xlsx xlsm xls ods csv tsv', () => import('./engines/sheet.js'));
register('zip jar rar 7z tar gz tgz bz2 xz', () => import('./engines/archive.js'));

// 未注册的扩展名交给基础引擎（图片、音视频、文本）。
export const engineFor = async (ext) => (await (engines.get(ext) ?? (() => import('./engines/basic.js')))()).default;

// 同类格式归并到主渲染器；wps/et/dps 是 WPS 文字、表格、演示。
const aliases = {
  docm: 'docx', dotx: 'docx', dotm: 'docx', dot: 'doc', wps: 'doc',
  xltx: 'xlsx', xltm: 'xlsx', xlt: 'xls', et: 'xls',
  pptm: 'pptx', ppsx: 'pptx', potx: 'pptx', pps: 'ppt', pot: 'ppt', dps: 'ppt',
};

// 扩展名和实际内容不符很常见（如 docx 被改名成 doc），按文件头纠正。
export function detect(name, data) {
  const ext = name.split('.').pop().toLowerCase();
  const kind = aliases[ext] || ext;
  const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  const ole = head[0] === 0xd0 && head[1] === 0xcf;
  // 很多系统导出的“.doc”实际是 RTF。
  if (head[0] === 0x7b && head[1] === 0x5c && head[2] === 0x72 && ['doc', 'docx', 'rtf'].includes(kind)) return 'rtf';
  if (zip && ['doc', 'xls', 'ppt'].includes(kind)) return kind + 'x';
  if (ole && ['docx', 'xlsx', 'pptx'].includes(kind)) return kind.slice(0, -1);
  return kind;
}

