# gopreview: embeddable file preview for Go (and any web system)

[中文](README.md)

The server only streams the original file; parsing and rendering happen in the browser. There is no format
conversion and no LibreOffice or Office dependency. The Go code uses the standard library only, and front-end
assets are embedded in the binary, so it works on an isolated network.

## Formats

| Type | Extensions |
|---|---|
| Word | docx docm dotx dotm doc dot odt rtf wps |
| Spreadsheets | xlsx xlsm xltx xltm xls xlt ods et csv tsv |
| Presentations | pptx pptm ppsx potx ppt pps pot odp dps |
| PDF / fixed layout | pdf ofd |
| Archives | zip jar rar 7z tar gz tgz bz2 xz |
| Media and text | common images, audio, video, and text files under 2 MB |

wps/et/dps are opened as legacy Office files on a best-effort basis. Legacy doc/ppt/xls may fall back to a
compatibility renderer with visible layout differences. Browser rendering is not pixel-identical to Office,
so test with your own documents. The user interface is currently in Chinese only.

## Quick start

```sh
go run ./examples/go    # then open http://127.0.0.1:8080
```

## Use in Go

```go
mux.Handle("/preview/", http.StripPrefix("/preview", preview.Handler(preview.Options{
    Source: preview.Dir("./uploads"),
    Authorize: func(r *http.Request, name string) error {
        return checkUser(r, name) // your permission check
    },
})))
```

File access is denied unless `Authorize`, `Secret` or `Public` is set.

## Use from any system

```sh
go build -o previewd ./cmd/previewd
./previewd -dir /data/files
```

```html
<script src="/preview/embed.js" data-warmup="docx,xlsx,pdf"></script>
<button onclick="openPreview('report.docx', { print: false })">Preview</button>
```

Reverse proxy, signed links and all options are described in the [embedding guide](嵌入文档.md) (Chinese).

Hiding the download or print button is a UI setting, not protection: anyone who can preview a file can get it.

## License

Project code: [Apache-2.0](LICENSE). Bundled components keep their own licenses, see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
