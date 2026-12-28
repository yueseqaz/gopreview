# 第三方组件声明

本项目的二进制和源码包内含以下第三方组件。各组件按自己的许可证授权，许可证全文在表中给出的位置；
这些文件会随程序一起嵌入，部署后可通过 `<挂载路径>/licenses/...`、`<挂载路径>/vendor/...` 访问。

| 组件 | 版本 | 许可证 | 全文位置（static/ 下） |
|---|---|---|---|
| @silurus/ooxml | 0.91.2 | MIT（另含其自带的第三方声明） | vendor/ooxml/ |
| @silurus/ooxml-legacy-office | 0.91.2 | MIT | vendor/legacy/ |
| @silurus/ooxml-opendocument | 0.91.2 | MIT | vendor/odf/ |
| 上述 WebAssembly 中的 Rust 依赖 | 见清单 | MIT / Apache-2.0 等 | licenses/rust-crates.txt |
| PDF.js (pdfjs-dist) | 6.5.438 | Apache-2.0 | vendor/pdfjs/ |
| PDF.js 附带的解码器（JBIG2、OpenJPEG、QCMS、QuickJS） | 随 PDF.js | BSD / MIT / Apache-2.0 | vendor/pdfjs/wasm/ |
| Adobe CMap、ICC 配置 | 随 PDF.js | BSD 类 / CC0 | vendor/pdfjs/cmaps/、iccs/ |
| Foxit 标准字体 | 随 PDF.js | BSD | vendor/pdfjs/standard_fonts/ |
| **Liberation 字体** | 随 PDF.js | **GPLv2 + 字体嵌入例外**（见下文） | vendor/pdfjs/standard_fonts/ |
| Droid Sans Fallback 字体 | | Apache-2.0 | fonts/ |
| @file-viewer/doc | 3.4.2 | MIT | vendor/msdoc/ |
| @file-viewer/ppt | 1.0.2 | Apache-2.0（开发仓库未公开，只发布编译产物） | vendor/pptjs/ |
| @web-ppt/core | 0.8.0 | MIT | vendor/webppt/ |
| fflate | | MIT | vendor/fflate/ |
| DOMPurify | 3.5.2 | Apache-2.0 / MPL-2.0 双许可，本项目按 Apache-2.0 使用 | vendor/dompurify/ |
| SheetJS | 0.20.3 | Apache-2.0 | vendor/sheetjs/ |
| @ofdrw/ofdrw-viewer-engine | 0.3.2 | MIT | vendor/ofd/ |
| libarchive.js | 2.0.2 | MIT | vendor/libarchive/ |
| ├ libarchive（编译进 wasm） | 3.7.2 | BSD 2-Clause 等 | licenses/libarchive.txt |
| ├ zlib | | zlib | licenses/zlib.txt |
| ├ bzip2 | 1.0.6 | bzip2 (BSD 类) | licenses/bzip2.txt |
| ├ XZ / liblzma | | 0BSD / 公有领域 | licenses/xz-liblzma.txt |
| └ OpenSSL (libcrypto) | | Apache-2.0（3.x） | licenses/openssl.txt |

libarchive.js 内部 C 库是根据 wasm 里的字符串识别的；zlib、XZ、OpenSSL 的确切版本上游没有标注，附的是各项目当前的许可证文本。
正式发布前建议对照 libarchive.js 2.0.2 的构建脚本核实。

## 本项目修改过的第三方文件

改动过的文件第一行带有 `Modified by gopreview` 标记，改动内容由 `update-vendor.sh` 自动完成：

- `vendor/pptjs/ppt/drawing.js`：背景图形不再继承绘图默认填充色。
- `vendor/ooxml/` 中的排版文件：行宽判断增加 0.02pt 容差，修复中文提前换行。
- `vendor/legacy/`、`vendor/odf/`、`vendor/webppt/`、`vendor/msdoc/` 中的部分文件：把包名导入改成相对路径。

## Liberation 字体

PDF.js 用它代替 PDF 里没有嵌入的常用西文字体。它是独立的字体数据文件，按 GPLv2（带例外条款）分发，
不影响本项目代码的 Apache-2.0 授权。若你的组织不允许分发 GPL 组件，可以删除
`static/vendor/pdfjs/standard_fonts/Liberation*`，代价是部分未嵌入字体的 PDF 显示效果变差。
