// PDF 查找：按页提取文字统计匹配，高亮用 CSS Custom Highlight API 画在文字层上，不改动 DOM。
export function pdfSearch(doc, boxes) {
  const texts = [];
  let query = '';
  let hits = []; // { page, nth }
  let at = -1;

  const fold = (s) => s.toLowerCase();
  const pageText = (i) => (texts[i] ??= doc.getPage(i + 1)
    .then((page) => page.getTextContent())
    .then((content) => fold(content.items.map((item) => item.str ?? '').join(''))));

  // 在一页的文字层里找出所有匹配的 Range；一个词可能跨多个节点。
  function ranges(layer) {
    const nodes = [];
    let text = '';
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    const locate = (offset) => {
      let lo = 0, hi = nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (nodes[mid].start <= offset) lo = mid;
        else hi = mid - 1;
      }
      return [nodes[lo].node, offset - nodes[lo].start];
    };
    const found = [];
    const haystack = fold(text);
    for (let i = haystack.indexOf(query); query && i >= 0; i = haystack.indexOf(query, i + query.length)) {
      const range = new Range();
      range.setStart(...locate(i));
      const [node, offset] = locate(i + query.length - 1);
      range.setEnd(node, offset + 1);
      found.push(range);
    }
    return found;
  }

  const painted = new Map(); // 页号 -> Range[]
  function apply() {
    if (!globalThis.Highlight || !CSS.highlights) return;
    const current = hits[at];
    const all = new Highlight();
    const focus = new Highlight();
    for (const [page, list] of painted) {
      list.forEach((range, nth) => (current?.page === page && current.nth === nth ? focus : all).add(range));
    }
    CSS.highlights.set('find', all);
    CSS.highlights.set('find-current', focus);
  }
  function paint(page) {
    const layer = boxes[page]?.querySelector('.textLayer');
    if (!layer || !query) return;
    painted.set(page, ranges(layer));
    apply();
  }
  function clear() {
    query = '';
    hits = [];
    at = -1;
    painted.clear();
    CSS.highlights?.delete('find');
    CSS.highlights?.delete('find-current');
  }

  async function show() {
    const hit = hits[at];
    boxes[hit.page].scrollIntoView({ block: 'nearest' });
    // 目标页的文字层可能还在生成。
    for (let i = 0; i < 100 && !painted.get(hit.page)?.length; i++) {
      paint(hit.page);
      await new Promise((r) => setTimeout(r, 30));
    }
    painted.get(hit.page)?.[hit.nth]?.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
    apply();
  }

  const step = (delta) => {
    if (!hits.length) return;
    at = (at + delta + hits.length) % hits.length;
    return show();
  };

  // 返回匹配总数，并跳到第一处。
  async function find(input) {
    clear();
    const next = (query = fold(input.trim()));
    if (!next) return 0;
    for (let page = 0; page < doc.numPages; page++) {
      const text = await pageText(page);
      if (query !== next) return 0;
      for (let i = text.indexOf(next), nth = 0; i >= 0; i = text.indexOf(next, i + next.length), nth++) hits.push({ page, nth });
    }
    boxes.forEach((_, page) => paint(page));
    await step(1);
    return hits.length;
  }

  return { find, findNext: () => step(1), findPrev: () => step(-1), paint, clear };
}
