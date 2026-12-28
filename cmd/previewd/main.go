// previewd 是独立运行的预览服务，供非 Go 项目通过 iframe 调用。
package main

import (
	"flag"
	"log"
	"net"
	"net/http"
	"os"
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
	public := flag.Bool("public", false, "监听非本机地址时，明确允许任何人读取目录内文件")
	noDownload := flag.Bool("no-download", false, "隐藏下载按钮（仅界面，不是安全措施）")
	noPrint := flag.Bool("no-print", false, "隐藏打印按钮（仅界面）")
	concurrency := flag.Int("max-concurrent", 0, "同时传输的文件数上限")
	flag.Parse()

	o := preview.Options{MaxFileMB: *maxMB, MaxRows: *maxRows, MaxCells: *maxCells}
	o.DisableDownload, o.DisablePrint, o.MaxConcurrent = *noDownload, *noPrint, *concurrency
	// 设置 PREVIEW_SECRET 后，访问文件必须带临时签名。
	o.Secret = []byte(os.Getenv("PREVIEW_SECRET"))
	o.OnAccess = func(r *http.Request, name string, status int) {
		log.Printf("%s %q %d", r.RemoteAddr, name, status)
	}
	// 只有监听本机回环地址时才默认放行。
	host, _, err := net.SplitHostPort(*addr)
	if err != nil {
		log.Fatal(err)
	}
	ip := net.ParseIP(host)
	o.Public = *public || (len(o.Secret) == 0 && (host == "localhost" || ip != nil && ip.IsLoopback()))
	if !o.Public && len(o.Secret) == 0 {
		log.Print("警告：未设置 PREVIEW_SECRET 或 -public，文件请求将返回 403")
	}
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
