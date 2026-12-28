package preview

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
)

// 内嵌资源没有修改时间，直接用 http.FileServerFS 时浏览器无法缓存，也不会压缩。
// 这里补上 ETag 和 gzip：渲染库体积大，压缩后约为原来的三分之一。

type staticFile struct {
	once         sync.Once
	body, gz, br []byte
	etag, ctype  string
}

var contentTypes = map[string]string{
	".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
	".json": "application/json", ".wasm": "application/wasm", ".ttf": "font/ttf",
}

func staticHandler(files fs.FS) http.Handler {
	var cache sync.Map // 路径 -> *staticFile
	pre := &preloader{files: files}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" || name == "index.html" {
			servePage(w, r, files, pre)
			return
		}
		// v/<版本>/xxx：版本一致时内容永远不变，可以长期缓存。
		immutable := false
		if rest, ok := strings.CutPrefix(name, "v/"); ok {
			version, file, ok := strings.Cut(rest, "/")
			if !ok {
				http.NotFound(w, r)
				return
			}
			name, immutable = file, version == pre.version()
		}
		if info, err := fs.Stat(files, name); err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		v, _ := cache.LoadOrStore(name, &staticFile{})
		f := v.(*staticFile)
		f.once.Do(func() { f.load(files, name) })
		if f.body == nil {
			http.Error(w, "cannot read asset", http.StatusInternalServerError)
			return
		}
		body, etag := f.body, f.etag
		h := w.Header()
		h.Set("Vary", "Accept-Encoding")
		accept := r.Header.Get("Accept-Encoding")
		if f.br != nil && acceptsBrotli(accept) {
			// 浏览器只在 HTTPS 和 localhost 下声明支持 br。
			body, etag = f.br, f.etag+"-br"
			h.Set("Content-Encoding", "br")
		} else if f.gz != nil && strings.Contains(accept, "gzip") {
			body, etag = f.gz, f.etag+"-gz"
			h.Set("Content-Encoding", "gzip")
		}
		etag = `"` + etag + `"`
		h.Set("ETag", etag)
		// 带版本号的地址长期缓存；直接访问的第三方库缓存一小时，其余每次用 ETag 确认。
		if immutable {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else if strings.HasPrefix(name, "vendor/") || strings.HasPrefix(name, "fonts/") {
			h.Set("Cache-Control", "public, max-age=3600")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		if strings.Contains(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		h.Set("Content-Type", f.ctype)
		h.Set("Content-Length", strconv.Itoa(len(body)))
		w.Write(body)
	})
}

func acceptsBrotli(header string) bool {
	for _, part := range strings.Split(header, ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if name == "br" {
			return strings.TrimSpace(params) != "q=0"
		}
	}
	return false
}

// servePage 按要打开的文件类型生成页面。
func servePage(w http.ResponseWriter, r *http.Request, files fs.FS, pre *preloader) {
	template, err := fs.ReadFile(files, "index.html")
	if err != nil {
		http.Error(w, "cannot read page", http.StatusInternalServerError)
		return
	}
	var exts []string
	q := r.URL.Query()
	if name := q.Get("file"); name != "" {
		exts = []string{strings.ToLower(strings.TrimPrefix(path.Ext(name), "."))}
	} else if warm := q.Get("warm"); warm != "" {
		exts = strings.Split(warm, ",")
		exts = exts[:min(len(exts), 8)]
	}
	body := pre.page(template, exts)
	sum := sha256.Sum256(body)
	etag := `W/"` + hex.EncodeToString(sum[:12]) + `"`
	h := w.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "no-cache")
	h.Set("Vary", "Accept-Encoding")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", contentTypes[".html"])
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		zw := gzip.NewWriter(w)
		zw.Write(body)
		zw.Close()
		return
	}
	w.Write(body)
}

func (f *staticFile) load(files fs.FS, name string) {
	body, err := fs.ReadFile(files, name)
	if err != nil {
		return
	}
	if br, err := fs.ReadFile(files, name+".br"); err == nil {
		f.br = br
	}
	sum := sha256.Sum256(body)
	f.body, f.etag = body, hex.EncodeToString(sum[:12])
	ext := path.Ext(name)
	f.ctype = contentTypes[ext]
	if f.ctype == "" {
		f.ctype = mime.TypeByExtension(ext)
	}
	if f.ctype == "" {
		f.ctype = "application/octet-stream"
	}
	if _, ok := contentTypes[ext]; ok && len(body) > 1024 {
		var out bytes.Buffer
		// 只压缩一次，用最高压缩率。
		zw, _ := gzip.NewWriterLevel(&out, gzip.BestCompression)
		zw.Write(body)
		if zw.Close() == nil && out.Len() < len(body) {
			f.gz = out.Bytes()
		}
	}
}
