// 给体积大的渲染库预先生成 brotli 版本（比 gzip 小约 20%）。升级渲染库后由 update-vendor.sh 调用。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(m?js|wasm)$/.test(entry.name)) {
      const body = fs.readFileSync(file);
      if (body.length < 100 * 1024) continue;
      fs.writeFileSync(file + '.br', zlib.brotliCompressSync(body, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length },
      }));
    }
  }
}
walk(path.join(__dirname, 'static/vendor'));
