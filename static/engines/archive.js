import { el } from '../core.js';
import { openArchive } from '../archive.js';

const humanSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

export default async function archive({ name, root, data, open, warn }) {
  const pack = await openArchive(name, data.slice(0));
  const box = el('div', 'paper files');
  box.append(el('p', 'count', `共 ${pack.entries.length} 个文件，点击预览`));
  for (const entry of pack.entries) {
    const row = el('button', 'entry');
    row.append(el('span', '', entry.name), el('small', '', humanSize(entry.size)));
    row.onclick = async () => {
      row.disabled = true;
      try {
        open(entry.name.split('/').pop(), await entry.read());
      } catch (e) {
        warn(`无法解压 ${entry.name}：${e.message}`);
      }
    };
    box.append(row);
  }
  root.append(box);
  return { destroy: () => pack.close() };
}
