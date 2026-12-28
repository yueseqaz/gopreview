import { el, decodeText, cssZoom } from '../core.js';

const images = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', bmp: 'bmp', svg: 'svg+xml', ico: 'x-icon', avif: 'avif' };
const media = {
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
const textual = (data) =>
  data.byteLength < 2 * 1024 * 1024 && !new Uint8Array(data, 0, Math.min(8000, data.byteLength)).includes(0);

export default async function basic({ ext, root, data }) {
  if (images[ext] || media[ext]) {
    const type = images[ext] ? 'image/' + images[ext] : media[ext];
    const node = el(images[ext] ? 'img' : type.split('/')[0], 'page');
    node.controls = true;
    const url = URL.createObjectURL(new Blob([data], { type }));
    await new Promise((resolve, reject) => {
      node.onload = node.onloadedmetadata = resolve;
      node.onerror = () => reject(new Error('浏览器无法解码该文件'));
      node.src = url;
      root.append(node);
    });
    const picture = images[ext] && {
      count: () => 1, current: () => 0, go: () => {},
      // 按图片比例套到 A4 上，横图用横向纸张。
      size: () => (node.naturalWidth > node.naturalHeight ? { w: 842, h: 595 } : { w: 595, h: 842 }),
      async render() {
        const img = el('img');
        img.src = node.src;
        img.dataset.keep = '1';
        return img;
      },
    };
    return { ...(images[ext] ? cssZoom(root) : {}), ...(picture ? { pages: picture } : {}), destroy: () => URL.revokeObjectURL(url) };
  }
  if (!textual(data)) throw new Error('暂不支持预览 .' + ext);
  const paper = el('div', 'paper', decodeText(data));
  root.append(paper);
  return { ...cssZoom(root), flow: async () => paper.cloneNode(true), destroy() {} };
}
