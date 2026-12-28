// Package preview 是一个可嵌入任意 Go 服务的文件在线预览组件。
//
// 服务端只负责原样传输文件，解析和渲染全部在浏览器中完成，
// 不做格式转换，不依赖 LibreOffice / Office。
package preview

import (
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

//go:embed all:static
var assets embed.FS

// Source 提供待预览的文件。可对接磁盘、数据库、对象存储等。
type Source interface {
	// Open 按名称打开文件。文件不存在时返回 fs.ErrNotExist。
	// 返回值若实现了 io.Closer，会在请求结束时关闭。
	Open(r *http.Request, name string) (io.ReadSeeker, time.Time, error)
}

// SourceFunc 让普通函数可以作为 Source。
type SourceFunc func(r *http.Request, name string) (io.ReadSeeker, time.Time, error)

// Open 实现 Source。
func (f SourceFunc) Open(r *http.Request, name string) (io.ReadSeeker, time.Time, error) {
	return f(r, name)
}

// Dir 把一个本地目录作为文件源。基于 os.Root，路径穿越和指向目录外的软链接都会被拒绝。
func Dir(dir string) Source {
	return SourceFunc(func(_ *http.Request, name string) (io.ReadSeeker, time.Time, error) {
		root, err := os.OpenRoot(dir)
		if err != nil {
			return nil, time.Time{}, err
		}
		defer root.Close()
		// 先检查类型，避免打开命名管道时阻塞。
		info, err := root.Stat(name)
		if err != nil || !info.Mode().IsRegular() {
			return nil, time.Time{}, fs.ErrNotExist
		}
		f, err := root.Open(name)
		if err != nil {
			return nil, time.Time{}, fs.ErrNotExist
		}
		return f, info.ModTime(), nil
	})
}

// Options 配置预览组件。
type Options struct {
	// Permissions 非 nil 时按请求和文件决定能否下载、打印，例如按用户角色区分。
	// name 在本地文件模式下为空。全局的 DisableDownload / DisablePrint 优先。
	Permissions func(r *http.Request, name string) Permissions
	// Source 为 nil 时只提供"选择本地文件预览"和 postMessage 预览。
	Source Source
	// Authorize 返回错误时拒绝访问该文件（403）。
	// Authorize、Secret、Public 三者至少设置一个，否则所有文件请求返回 403。
	Authorize func(r *http.Request, name string) error
	// Secret 非空时要求请求带有效的临时签名，见 SignQuery。
	Secret []byte
	// Public 为 true 表示明确允许任何人读取 Source 中的全部文件。
	Public bool
	// OnAccess 在每次文件请求结束后调用，可用于访问日志。
	OnAccess func(r *http.Request, name string, status int)
	// MaxConcurrent 限制同时传输的文件数，超出返回 503；0 表示不限制。
	MaxConcurrent int
	// DisableDownload 隐藏界面上的下载按钮。它不是安全措施：
	// 能预览的人仍然可以从浏览器里取得原文件。
	DisableDownload bool
	// DisablePrint 隐藏打印按钮，与下载互相独立。注意打印可以另存为 PDF，
	// 不希望用户带走内容时两个都要关。同样不是安全措施。
	DisablePrint bool
	// FrameAncestors 是允许用 iframe 嵌入预览页的来源，默认只允许同源。
	// 例如 []string{"'self'", "https://oa.example.com"}。
	FrameAncestors []string
	// 以下上限为 0 时使用默认值（200MB、50 万行、400 万单元格）。
	// 调大后占用的是访问者浏览器的内存。
	MaxFileMB int
	MaxRows   int
	MaxCells  int
}

func (o Options) config(w http.ResponseWriter, r *http.Request) {
	or := func(v, def int) int {
		if v > 0 {
			return v
		}
		return def
	}
	w.Header().Set("Content-Type", "application/json")
	allow := Permissions{Download: true, Print: true}
	if o.Permissions != nil {
		allow = o.Permissions(r, r.URL.Query().Get("file"))
	}
	w.Header().Set("Cache-Control", "no-cache")
	json.NewEncoder(w).Encode(map[string]any{
		"download":  allow.Download && !o.DisableDownload,
		"print":     allow.Print && !o.DisablePrint,
		"maxFileMB": or(o.MaxFileMB, 200),
		"maxRows":   or(o.MaxRows, 500000),
		"maxCells":  or(o.MaxCells, 4000000),
	})
}

// Permissions 是单次预览允许的操作。
type Permissions struct {
	Download bool
	Print    bool
}

// Handler 返回预览组件的 http.Handler，可挂载在任意路径前缀下。
//
//	GET ./?file=<name>      预览页面
//	GET ./raw?file=<name>   原始文件
func Handler(o Options) http.Handler {
	static, err := fs.Sub(assets, "static")
	if err != nil {
		panic(err) // 内嵌目录固定存在
	}
	ancestors := "'self'"
	if len(o.FrameAncestors) > 0 {
		ancestors = strings.Join(o.FrameAncestors, " ")
	}
	csp := "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; " +
		"style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; " +
		"media-src data: blob:; connect-src 'self' data: blob:; base-uri 'none'; form-action 'none'; " +
		"frame-ancestors " + ancestors

	files := staticHandler(static)
	mux := http.NewServeMux()
	mux.Handle("GET /", files)
	var slots chan struct{}
	if o.MaxConcurrent > 0 {
		slots = make(chan struct{}, o.MaxConcurrent)
	}
	mux.HandleFunc("GET /raw", func(w http.ResponseWriter, r *http.Request) {
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		if o.OnAccess != nil {
			defer func() { o.OnAccess(r, r.URL.Query().Get("file"), rec.status) }()
		}
		if slots != nil {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				rec.Header().Set("Retry-After", "2")
				http.Error(rec, "busy", http.StatusServiceUnavailable)
				return
			}
		}
		o.raw(rec, r)
	})
	mux.HandleFunc("GET /config.json", o.config)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", csp)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	})
}

func (o Options) raw(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("file")
	if o.Source == nil || !fs.ValidPath(name) || name == "." {
		http.NotFound(w, r)
		return
	}
	if o.Authorize == nil && len(o.Secret) == 0 && !o.Public {
		http.Error(w, "forbidden: set Authorize, Secret or Public", http.StatusForbidden)
		return
	}
	if len(o.Secret) > 0 && !validSignature(o.Secret, r.URL.Query(), time.Now()) {
		http.Error(w, "link invalid or expired", http.StatusForbidden)
		return
	}
	if o.Authorize != nil {
		if err := o.Authorize(r, name); err != nil {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
	}
	f, mod, err := o.Source.Open(r, name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			http.NotFound(w, r)
		} else {
			http.Error(w, "cannot open file", http.StatusInternalServerError)
		}
		return
	}
	if c, ok := f.(io.Closer); ok {
		defer c.Close()
	}
	// 一律按二进制附件返回，避免上传的 HTML/SVG 在本站源下执行。
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment")
	w.Header().Set("Cache-Control", "private, no-cache")
	if compressible(name) && r.Header.Get("Range") == "" && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		if size, err := f.Seek(0, io.SeekEnd); err == nil && size > 4096 {
			if _, err := f.Seek(0, io.SeekStart); err != nil {
				http.Error(w, "cannot read file", http.StatusInternalServerError)
				return
			}
			gz := &gzipWriter{ResponseWriter: w, size: size}
			defer gz.close()
			w = gz
		} else if _, err := f.Seek(0, io.SeekStart); err != nil {
			http.Error(w, "cannot read file", http.StatusInternalServerError)
			return
		}
	}
	http.ServeContent(w, r, path.Base(name), mod, f)
}
