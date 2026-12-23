#!/bin/sh
# 仅升级前端渲染库时需要（需要 npm）；使用 SDK 的人不需要运行。
set -e
cd "$(dirname "$0")"
V=0.91.2
tmp=$(mktemp -d)
(cd "$tmp" && npm init -y >/dev/null && npm i --ignore-scripts @silurus/ooxml@$V @silurus/ooxml-legacy-office@$V pdfjs-dist@6.5.438 @file-viewer/doc@3.4.2 @web-ppt/core@0.8.0 dompurify@3.5.2 @silurus/ooxml-opendocument@$V libarchive.js@2.0.2 @ofdrw/ofdrw-viewer-engine@0.3.2 >/dev/null)
n="$tmp/node_modules"
rm -rf static/vendor
mkdir -p static/vendor/ooxml static/vendor/legacy static/vendor/pdfjs
cp -r "$n"/@silurus/ooxml/dist/. static/vendor/ooxml/
cp -r "$n"/@silurus/ooxml-legacy-office/dist/. static/vendor/legacy/
rm -rf static/vendor/ooxml/types static/vendor/legacy/types static/vendor/ooxml/node.mjs
P="$n/pdfjs-dist"
cp "$P"/legacy/build/pdf.min.mjs "$P"/legacy/build/pdf.worker.min.mjs static/vendor/pdfjs/
cp -r "$P"/cmaps "$P"/standard_fonts "$P"/wasm "$P"/iccs static/vendor/pdfjs/
cp "$n"/@silurus/ooxml/LICENSE* static/vendor/ooxml/
cp "$n"/@silurus/ooxml/THIRD* static/vendor/ooxml/ 2>/dev/null || true
cp "$n"/@silurus/ooxml-legacy-office/LICENSE* static/vendor/legacy/
cp "$P"/LICENSE static/vendor/pdfjs/
mkdir -p static/vendor/msdoc static/vendor/webppt static/vendor/fflate static/vendor/dompurify
cp -r "$n"/@file-viewer/doc/dist/. static/vendor/msdoc/
cp -r "$n"/@web-ppt/core/dist/. static/vendor/webppt/
cp "$n"/fflate/esm/browser.js "$n"/fflate/LICENSE static/vendor/fflate/
cp "$n"/dompurify/dist/purify.es.mjs "$n"/dompurify/LICENSE static/vendor/dompurify/
cp "$n"/@file-viewer/doc/LICENSE static/vendor/msdoc/
cp "$n"/@web-ppt/core/LICENSE static/vendor/webppt/
find static/vendor/webppt -name "*.js" | while read -r f; do
  rel=$(python3 -c "import os,sys;print(os.path.relpath('static/vendor/fflate/browser.js',os.path.dirname(sys.argv[1])))" "$f")
  sed -i.bak "s#\([\"']\)fflate\([\"']\)#\1$rel\2#g; s#\([\"']\)@web-ppt/core/zip\([\"']\)#\1./zip.js\2#g; s#\([\"']\)@web-ppt/core\([\"']\)#\1./core.js\2#g" "$f"
done
sed -i.bak "s#from 'dompurify'#from '../dompurify/purify.es.mjs'#" static/vendor/msdoc/viewer.js
find static/vendor -name "*.bak" -delete -o -name "*.d.ts" -delete
mkdir -p static/vendor/odf static/vendor/libarchive
cp -r "$n"/@silurus/ooxml-opendocument/dist/. static/vendor/odf/
rm -rf static/vendor/odf/types
cp "$n"/@silurus/ooxml-opendocument/LICENSE* static/vendor/odf/
cp "$n"/libarchive.js/dist/libarchive.js "$n"/libarchive.js/dist/worker-bundle.js "$n"/libarchive.js/dist/libarchive.wasm "$n"/libarchive.js/LICENSE static/vendor/libarchive/
# 浏览器无法解析包名，改成相对路径（页面 CSP 不允许内联 import map）。
grep -rl "@silurus/ooxml/internal/companion" static/vendor/legacy static/vendor/odf | xargs sed -i.bak "s#@silurus/ooxml/internal/companion#../ooxml/internal-companion.mjs#g"
find static/vendor -name "*.bak" -delete
mkdir -p static/vendor/ofd
cp "$n"/@ofdrw/ofdrw-viewer-engine/dist/ofdrw-viewer-engine.min.js "$n"/@ofdrw/ofdrw-viewer-engine/LICENSE static/vendor/ofd/
rm -rf "$tmp"
