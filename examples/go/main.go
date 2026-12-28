// 运行：在仓库根目录执行 go run ./examples/go ，然后打开 http://127.0.0.1:8080
package main

import (
	"log"
	"net/http"

	preview "github.com/yueseqaz/gopreview"
)

func main() {
	mux := http.NewServeMux()
	// 接入只需要这一段。Public 仅用于演示：上线请改用 Authorize 或 Secret。
	mux.Handle("/preview/", http.StripPrefix("/preview", preview.Handler(preview.Options{
		Source: preview.Dir("examples/files"),
		Public: true,
	})))
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, "examples/go/index.html")
	})
	mux.HandleFunc("GET /demo.js", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, "examples/go/demo.js")
	})
	log.Println("打开 http://127.0.0.1:8080")
	log.Fatal(http.ListenAndServe("127.0.0.1:8080", mux))
}
