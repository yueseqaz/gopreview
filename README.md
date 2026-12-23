# gopreview

**轻量级、可离线部署的文件在线预览组件。**

[![Go](https://img.shields.io/badge/Go-1.24%2B-00ADD8?logo=go&logoColor=white)](https://go.dev/) [![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.x-6DB33F?logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)

在浏览器中直接打开 Office、PDF、OFD、压缩包、图片等文件。服务端只提供原始文件，解析与渲染在浏览器中完成，无需安装 Office 或 LibreOffice，也无需文档转换服务。

[完整使用文档](使用文档.md) · [接入示例](examples/README.md)

## 核心特性

- **轻量部署**：Go 服务端仅使用标准库，前端资源通过 `go:embed` 打入二进制。
- **离线预览**：渲染库、WASM 和字体随项目分发，不依赖外部 CDN；本地文件无需上传。
- **多种接入方式**：Go `http.Handler`、Spring Boot Starter、独立 HTTP 服务或静态资源。
- **按需取文件**：支持本地目录、自定义文件源，可对接数据库和对象存储。
- **灵活嵌入**：支持弹窗、iframe、同源 `postMessage` 传入内存文件。
- **安全边界**：提供文件级鉴权回调、目录访问限制及 CSP 响应头。

## 快速开始

需要 Go 1.24 或更高版本。无需 Node.js 或 npm。

```bash
git clone https://github.com/yueseqaz/gopreview.git
cd gopreview
go run ./examples/go
```

打开 <http://127.0.0.1:8080>，点击示例文档按钮体验 Word、Excel、PowerPoint 预览，也可以选取本地文件。

## 支持的格式

| 类型 | 扩展名 |
| --- | --- |
| Word | DOCX、DOCM、DOTX、DOTM、DOC、DOT、ODT |
| Excel / 表格 | XLSX、XLSM、XLTX、XLTM、XLS、XLT、ODS、CSV、TSV |
| PowerPoint | PPTX、PPTM、PPSX、POTX、PPT、PPS、POT、ODP |
| WPS | WPS、ET、DPS（兼容性尝试） |
| 版式文件 | PDF、OFD |
| 压缩包 | ZIP、JAR、RAR、7Z、TAR、GZ、TGZ、BZ2、XZ |
| 图片 | PNG、JPG、JPEG、GIF、WEBP、BMP、SVG、ICO、AVIF |
| 音视频 | MP3、WAV、OGG、M4A、AAC、FLAC、MP4、WEBM、MOV |
| 文本 / 代码 | 小于 2 MB 的文本文件 |

浏览器渲染并非 Office 原生渲染。字体缺失、复杂版式、旧 Office 格式可能影响还原度；WPS 私有格式不保证可打开。音视频取决于浏览器解码能力。压缩包支持目录浏览及内部文件预览，不支持加密；无法预览时提供原文件下载。

## 接入 Go 项目

```bash
go get github.com/yueseqaz/gopreview@latest
```

私有仓库需先配置 GitHub Git 凭据，并将 `github.com/yueseqaz/gopreview` 加入 Go 的 `GOPRIVATE`。

```go
import (
    "net/http"
    preview "github.com/yueseqaz/gopreview"
)

mux := http.NewServeMux()
mux.Handle("/preview/", http.StripPrefix("/preview", preview.Handler(preview.Options{
    Source: preview.Dir("./uploads"),
    Authorize: checkUser, // 实现 func(*http.Request, string) error
})))
```

其中 `checkUser` 是业务方的文件权限校验函数。非本地文件源可实现 `preview.SourceFunc`，返回 `io.ReadSeeker`。

前端弹窗：

```html
<script src="/preview/embed.js"></script>
<button onclick="openPreview('报告.docx')">预览文件</button>
```

也可以通过 iframe 嵌入，文件名需 URL 编码：

```js
iframe.src = '/preview/?file=' + encodeURIComponent('报告.docx');
```

## 接入 Spring Boot 3

需要 JDK 17+ 和 Maven。Starter 与 Go 服务复用同一套前端资源。

```bash
mvn -f spring-boot-starter/pom.xml install
cd examples/springboot-demo
mvn spring-boot:run
```

当前环境访问 Maven Central 返回 HTTP 403，Spring Boot 构建及运行尚未验证。

在自己的项目中添加依赖 `io.preview:preview-spring-boot-starter:1.0.0`，实现 `PreviewSource` Bean，提供文件并校验权限。详细步骤见 [Spring Boot 接入指南](使用文档.md#3-接入-spring-boot-项目)。

## 独立服务 / 其他语言接入

```bash
go build -o previewd ./cmd/previewd
./previewd -dir ./examples/files
```

访问 <http://127.0.0.1:8080/> 预览本地文件，或使用 `?file=文件名` 预览指定目录中的文件。

Python、Node.js、PHP、.NET 等服务可使用反向代理，将 `previewd` 挂载到业务域名的 `/preview/` 下，并在网关完成鉴权；亦可直接部署 `static/` 并自行提供 `raw?file=名称` 接口。

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `-addr` | `127.0.0.1:8080` | 监听地址 |
| `-dir` | 空 | 文件目录；为空时仅支持本地文件和内存文件预览 |
| `-frame` | 空 | 额外允许 iframe 嵌入的来源，逗号分隔 |
| `-max-mb` | 200 | 浏览器预览文件大小上限（MB） |
| `-max-rows` | 500000 | 每个工作表行数上限 |
| `-max-cells` | 4000000 | 每个工作表单元格数上限 |

## 工作原理

```mermaid
flowchart LR
    A[业务页面] --> B[预览 iframe / 弹窗]
    B -->|请求原始文件| C[Go / Spring Boot / 自定义服务]
    C -->|鉴权后读取| D[磁盘 / 数据库 / 对象存储]
    C -->|原始文件| B
    B --> E[浏览器 JS / WASM 解析与渲染]
    F[本地文件] --> E
```

服务端无需执行文档解析或格式转换，但浏览器会承担解析所需的 CPU 和内存开销。大型文件应根据实际设备能力调整上限。

## 安全与生产部署

- Go `Authorize` 未设置时，访问者可以读取文件源中的所有文件；`previewd` 没有内置用户鉴权。
- 优先同源部署；跨域 iframe 需配置允许的来源，并保留 CSP 等安全响应头。
- 预览需要读取原文档，因此不提供防下载、防复制或水印能力。
- OFD 预览不验证电子签章；压缩包内单文件解压上限 200 MB，最多列出 5000 项。

详见 [权限与安全](使用文档.md#8-权限与安全)。

## 项目结构

```text
gopreview/
├── preview.go             # Go SDK：HTTP 入口、文件源、鉴权
├── preview_test.go        # HTTP 与文件访问边界测试
├── cmd/previewd/          # 独立预览服务
├── static/                # 预览页面、渲染库、WASM 和字体
├── spring-boot-starter/   # Spring Boot 自动配置与文件接口
├── examples/              # Go / Spring Boot 示例与示例文件
└── update-vendor.sh       # 前端渲染库更新脚本
```

## 开发与测试

```bash
go test ./...
go vet ./...
go build ./cmd/previewd
```

前端渲染库已收录在 `static/vendor/`。仅升级依赖时需使用 npm，修改版本号后运行 `./update-vendor.sh`，并用业务文档回归测试。

## 许可证

第三方库和字体的许可证保留在 `static/vendor/` 和 `static/fonts/` 对应目录。项目自身尚未声明开源许可证；请勿将第三方许可证视为对整个项目的授权。
