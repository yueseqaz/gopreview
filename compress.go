package preview

import (
	"compress/gzip"
	"io"
	"net/http"
	"path"
	"strconv"
	"strings"
)

// 文本和旧版 Office 格式没有内部压缩，传输时 gzip 通常能省掉大部分流量。
// docx、xlsx、图片、压缩包等本身已经压缩过，不在此列。
func compressible(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".csv", ".tsv", ".txt", ".log", ".md", ".json", ".xml", ".rtf", ".svg", ".bmp", ".doc", ".xls", ".ppt", ".tar":
		return true
	}
	return false
}

// gzipWriter 只压缩完整的 200 响应；304、错误等原样返回。
type gzipWriter struct {
	http.ResponseWriter
	size int64
	gz   *gzip.Writer
}

func (w *gzipWriter) WriteHeader(status int) {
	h := w.Header()
	h.Set("Vary", "Accept-Encoding")
	if status == http.StatusOK {
		h.Del("Content-Length")
		h.Del("Accept-Ranges")
		h.Set("Content-Encoding", "gzip")
		// 压缩后没有总长度，另行告知原始大小，用于显示下载进度。
		h.Set("X-File-Size", strconv.FormatInt(w.size, 10))
		w.gz, _ = gzip.NewWriterLevel(w.ResponseWriter, gzip.BestSpeed)
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *gzipWriter) Write(p []byte) (int, error) {
	if w.gz != nil {
		return w.gz.Write(p)
	}
	return w.ResponseWriter.Write(p)
}

// ReadFrom 不能透传给底层连接，否则会绕过压缩。
func (w *gzipWriter) ReadFrom(r io.Reader) (int64, error) {
	return io.Copy(struct{ io.Writer }{w}, r)
}

func (w *gzipWriter) close() {
	if w.gz != nil {
		w.gz.Close()
	}
}
