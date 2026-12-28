#!/bin/sh
# 给改动过的第三方文件加标记（Apache-2.0 第 4(b) 条要求）。由 update-vendor.sh 调用，可重复执行。
cd "$(dirname "$0")/static/vendor" || exit 1
{
  echo pptjs/ppt/drawing.js
  echo msdoc/viewer.js
  grep -rlE '\+\.02:(Infinity|1/0)' ooxml --include='*.js' --include='*.mjs'
  grep -rlF '../ooxml/internal-companion.mjs' legacy odf --include='*.js' --include='*.mjs'
  grep -rlE '(from|import)\s*\(?["'"'"'](\./(zip|core)\.js|(\.\./)+fflate/browser\.js|\./(\.\./)*fflate/browser\.js)' webppt
} | sort -u | while read -r f; do
  head -1 "$f" | grep -q 'Modified by gopreview' || sed -i.bak '1s#^#/* Modified by gopreview, see THIRD_PARTY_NOTICES.md */\n#' "$f"
  rm -f "$f.bak"
done
