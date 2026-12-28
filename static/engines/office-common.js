const GiB = 1024 ** 3;
export const officeOptions = () => ({
  mode: 'worker', // 解析和绘制放到后台线程，避免卡住页面
  resourceLimits: { maxArchiveEntryBytes: GiB, maxTotalInflatedBytes: 2 * GiB },
});
export const sheetOptions = (limits) => ({
  ...officeOptions(),
  xlsxWorksheetLimits: {
    maxRows: limits.maxRows,
    maxCells: limits.maxCells,
    maxOwnedUtf8Bytes: GiB / 2,
    maxJsonBytes: GiB,
  },
});

// 把渲染库的缩放和查找接到统一工具栏上。
// 默认按舒适的阅读宽度显示，而不是铺满整个窗口。
export const pageWidth = (root, preferred) => Math.max(240, Math.min(preferred, (root.clientWidth || preferred) - 48));

export const controls = (v, initial) => ({
  zoomIn: () => v.zoomIn(),
  zoomOut: () => v.zoomOut(),
  fit: () => (initial ? v.setScale(initial) : v.fitWidth()), // 回到默认大小
  find: async (query) => {
    await v.waitUntilLayoutComplete?.();
    const matches = await v.findText(query);
    if (matches.length) await v.findNext();
    return matches.length;
  },
  findNext: () => v.findNext(),
  findPrev: () => v.findPrev(),
  destroy: () => v.destroy(),
});
