# gopreview：Go 文件在线预览组件

[English](README.en.md) · [使用文档](使用文档.md) · [嵌入文档](嵌入文档.md)

服务端只原样传输文件，解析和渲染都在浏览器里完成。不做格式转换，不需要 LibreOffice / Office，
Go 代码零第三方依赖，前端资源已打包进二进制，内网可用。

## 支持范围

| 类型 | 格式 |
|---|---|
| Word | docx docm dotx dotm doc dot odt wps rtf |
| 表格 | xlsx xlsm xltx xltm xls xlt ods et csv tsv |
| 演示 | pptx pptm ppsx potx ppt pps pot odp dps |
| PDF / 版式 | pdf ofd |
| 压缩包 | zip jar rar 7z tar gz tgz bz2 xz（列出文件，点击预览） |
| 图片 | png jpg jpeg gif webp bmp svg ico avif |
| 音视频 | mp3 wav ogg m4a aac flac mp4 webm mov（取决于浏览器解码能力） |
| 文本和代码 | 小于 2MB 的任意文本文件 |

wps/et/dps 是 WPS 私有格式，按旧版 Office 尝试打开，不保证成功。
打不开的文件显示“下载原文件”按钮。压缩包内单个文件解压上限 200MB，最多列出 5000 个；不支持加密压缩包。

还原度说明：浏览器渲染不等于 Office 本身。访问者电脑缺少原文档字体时，换行和分页会变化。
旧版格式的实测还原度见《使用文档》“预览还原度”一节。兼容模式可能丢失页眉页脚、编号，内嵌 OLE 对象（如图表）上可能带提示文字。

## 在 Go 项目里引用

需要 Go 1.24+。在你的工程中运行 `go get github.com/yueseqaz/gopreview@latest`，
然后导入 `preview "github.com/yueseqaz/gopreview"`。本地开发时也可以用 `replace`，详见[使用文档](使用文档.md#2-接入-go-项目)。

```go
mux.Handle("/preview/", http.StripPrefix("/preview", preview.Handler(preview.Options{
    Source: preview.Dir("./uploads"),
    Authorize: func(r *http.Request, name string) error {
        return checkUser(r, name) // 换成你的登录/权限校验
    },
})))
```

访问 `/preview/?file=报告.docx`（路径含中文或特殊字符时需 URL 编码）。

文件在数据库或对象存储时，实现 `preview.SourceFunc`，返回 `io.ReadSeeker` 即可。

**默认拒绝访问**：`Authorize`、`Secret`、`Public` 至少设置一个，详见使用文档第 7 节。

## 其他语言 / 任意网页引用

```sh
go run ./cmd/previewd -dir ./files -frame https://oa.example.com
```

```html
<iframe src="https://preview.example.com/?file=a.xlsx" style="width:100%;height:80vh"></iframe>
```

`previewd` 默认只监听 127.0.0.1；对外开放需设置 `PREVIEW_SECRET`，或放在带鉴权的网关后面并加 `-public`。

同源页面还可以直接传内存中的文件：

```js
iframe.contentWindow.postMessage({type: 'preview', name: 'a.pdf', data: arrayBuffer}, location.origin);
```

## 许可证

本项目代码使用 [Apache-2.0](LICENSE)。内置的第三方组件各有许可证，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
参与贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题见 [SECURITY.md](SECURITY.md)。

## 升级渲染库

渲染库已放在 `static/vendor/`，各目录内附许可证。升级时修改版本号后运行 `./update-vendor.sh`（需要 npm）。
这些库较新、迭代快，建议固定版本，升级后用自己的文件回归测试。
