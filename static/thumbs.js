// 缩略图侧栏：打开时才生成，滚动到哪画到哪，一次只画一张，不和正文抢资源。
import { el } from './core.js';

export function thumbnails(panel, source) {
  let observer;
  let items = [];
  let queue = Promise.resolve();
  let version = 0;
  let marked = -1;

  const clear = () => {
    version++;
    observer?.disconnect();
    panel.querySelectorAll('img').forEach((img) => img.dataset.keep !== '1' && URL.revokeObjectURL(img.src));
    panel.replaceChildren();
    panel.hidden = true;
    items = [];
    marked = -1;
  };

  const build = (count) => {
    const pages = source();
    const mine = version;
    observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        queue = queue.then(async () => {
          if (mine !== version) return;
          const node = await pages.render(Number(target.dataset.index), Math.round(132 * Math.min(devicePixelRatio || 1, 2)));
          if (mine !== version) return;
          if (!node.matches('img')) {
            // 纸张页面是 DOM，按缩略图宽度整体缩小。
            const w = pages.size(Number(target.dataset.index)).w * 4 / 3;
            node.style.zoom = 132 / w;
          }
          target.firstChild.replaceChildren(node);
        }).catch((e) => console.warn('缩略图生成失败', e));
      }
    }, { root: panel, rootMargin: '200px' });
    for (let i = items.length; i < count; i++) {
      const item = el('button', 'thumb');
      item.dataset.index = i;
      item.setAttribute('aria-label', `第 ${i + 1} 页`);
      const frame = el('span', 'frame');
      const { w, h } = pages.size(i);
      frame.style.aspectRatio = `${w} / ${h}`;
      item.append(frame, el('small', '', i + 1));
      item.onclick = () => pages.go(i);
      panel.append(item);
      items.push(item);
    }
    items.forEach((item) => item.firstChild.childElementCount || observer.observe(item));
  };

  return {
    clear,
    toggle() {
      panel.hidden = !panel.hidden;
      marked = -1;
    },
    mark(at, count) {
      if (panel.hidden) return;
      if (items.length < count) { observer?.disconnect(); build(count); }
      if (at === marked || !items[at]) return;
      items[marked]?.classList.remove('on');
      items[at].classList.add('on');
      items[at].scrollIntoView({ block: 'nearest' });
      marked = at;
    },
  };
}
