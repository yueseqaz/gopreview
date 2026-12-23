// previewd 是独立运行的预览服务，供非 Go 项目通过 iframe 调用。
package main

import (
	"flag"
	"log"
	"net/http"
	"strings"
	"time"

	preview "github.com/yueseqaz/gopreview"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "监听地址")
	dir := flag.String("dir", "", "可预览的文件目录（留空则只能选本地文件）")
	frame := flag.String("frame", "", "额外允许嵌入的来源，逗号分隔")
	maxMB := flag.Int("max-mb", 0, "单个文件上限 MB（默认 200）")
	maxRows := flag.Int("max-rows", 0, "每个工作表最大行数（默认 500000）")
	maxCells := flag.Int("max-cells", 0, "每个工作表最大单元格数（默认 4000000）")
	flag.Parse()

	o := preview.Options{MaxFileMB: *maxMB, MaxRows: *maxRows, MaxCells: *maxCells}
	if *dir != "" {
		o.Source = preview.Dir(*dir)
	}
	if *frame != "" {
		o.FrameAncestors = append([]string{"'self'"}, strings.Split(*frame, ",")...)
	}
	srv := &http.Server{Addr: *addr, Handler: preview.Handler(o), ReadHeaderTimeout: 5 * time.Second}
	log.Printf("预览服务: http://%s/", *addr)
	log.Fatal(srv.ListenAndServe())
}
