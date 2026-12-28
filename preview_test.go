package preview

import (
	"compress/gzip"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestHandler(t *testing.T) {
	dir := t.TempDir()
	outside := filepath.Join(t.TempDir(), "secret.txt")
	os.WriteFile(outside, []byte("secret"), 0o600)
	os.WriteFile(filepath.Join(dir, "a.html"), []byte("<script>1</script>"), 0o600)
	os.WriteFile(filepath.Join(dir, "no.txt"), []byte("x"), 0o600)
	os.Symlink(outside, filepath.Join(dir, "link.txt"))

	h := http.StripPrefix("/p", Handler(Options{
		Source: Dir(dir),
		Authorize: func(_ *http.Request, n string) error {
			if n == "no.txt" {
				return errors.New("denied")
			}
			return nil
		},
	}))
	get := func(u string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", u, nil))
		return w
	}
	for u, want := range map[string]int{
		"/p/": 200, "/p/viewer.js": 200, "/p/vendor/ooxml/docx.mjs": 200,
		"/p/raw?file=a.html": 200, "/p/raw?file=no.txt": 403,
		"/p/raw?file=missing": 404, "/p/raw?file=../x": 404,
		"/p/raw?file=link.txt": 404, "/p/raw?file=.": 404,
	} {
		if got := get(u).Code; got != want {
			t.Errorf("%s: got %d want %d", u, got, want)
		}
	}
	w := get("/p/raw?file=a.html")
	if w.Header().Get("Content-Type") != "application/octet-stream" {
		t.Error("raw 文件不能按 HTML 返回")
	}
	if !strings.Contains(get("/p/").Header().Get("Content-Security-Policy"), "script-src 'self'") {
		t.Error("缺少 CSP")
	}
}

func TestAccessControl(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "合同.txt"), []byte("0123456789"), 0o600)
	secret := []byte("test-secret")
	status := func(o Options, u, rng string) (int, string) {
		r := httptest.NewRequest("GET", u, nil)
		if rng != "" {
			r.Header.Set("Range", rng)
		}
		w := httptest.NewRecorder()
		Handler(o).ServeHTTP(w, r)
		return w.Code, w.Body.String()
	}
	raw := "/raw?file=%E5%90%88%E5%90%8C.txt"
	if code, _ := status(Options{Source: Dir(dir)}, raw, ""); code != 403 {
		t.Error("未配置授权时必须拒绝", code)
	}
	signed := Options{Source: Dir(dir), Secret: secret}
	good := "/raw?" + SignQuery(secret, "合同.txt", time.Minute)
	for u, want := range map[string]int{
		raw:  403,
		good: 200,
		"/raw?" + SignQuery(secret, "合同.txt", -time.Minute):         403,
		"/raw?" + SignQuery([]byte("other"), "合同.txt", time.Minute): 403,
		strings.Replace(good, "file=", "file=x", 1):                 403,
	} {
		if code, _ := status(signed, u, ""); code != want {
			t.Errorf("%s: got %d want %d", u, code, want)
		}
	}
	if code, body := status(signed, good, "bytes=2-4"); code != 206 || body != "234" {
		t.Error("应支持 Range", code, body)
	}
	var logged int
	status(Options{Source: Dir(dir), Public: true, OnAccess: func(_ *http.Request, _ string, s int) { logged = s }}, "/raw?file=none", "")
	if logged != 404 {
		t.Error("访问日志状态错误", logged)
	}
}

func TestStaticCompressionAndCache(t *testing.T) {
	h := Handler(Options{})
	get := func(header ...string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/viewer.js", nil)
		for i := 0; i+1 < len(header); i += 2 {
			r.Header.Set(header[i], header[i+1])
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	plain, packed := get(), get("Accept-Encoding", "gzip")
	if plain.Code != 200 || plain.Header().Get("Content-Encoding") != "" {
		t.Fatalf("plain: %d %v", plain.Code, plain.Header())
	}
	if packed.Header().Get("Content-Encoding") != "gzip" || packed.Body.Len() >= plain.Body.Len() {
		t.Fatalf("gzip: %v %d >= %d", packed.Header(), packed.Body.Len(), plain.Body.Len())
	}
	if w := get("If-None-Match", plain.Header().Get("ETag")); w.Code != 304 || w.Body.Len() != 0 {
		t.Fatalf("etag: %d %d", w.Code, w.Body.Len())
	}
}

func TestRawCompressionAndPrintOption(t *testing.T) {
	dir := t.TempDir()
	want := strings.Repeat("a,b,c\n", 5000)
	if err := os.WriteFile(filepath.Join(dir, "big.csv"), []byte(want), 0o600); err != nil {
		t.Fatal(err)
	}
	h := Handler(Options{Source: Dir(dir), Public: true})
	get := func(url string, header map[string]string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", url, nil)
		for k, v := range header {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w := get("/raw?file=big.csv", map[string]string{"Accept-Encoding": "gzip"})
	if w.Header().Get("Content-Encoding") != "gzip" || w.Header().Get("X-File-Size") != "30000" || w.Body.Len() >= len(want)/2 {
		t.Fatalf("not compressed: %v %d", w.Header(), w.Body.Len())
	}
	zr, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := io.ReadAll(zr); err != nil || string(got) != want {
		t.Fatalf("content differs: %v", err)
	}
	cached := get("/raw?file=big.csv", map[string]string{"Accept-Encoding": "gzip", "If-Modified-Since": w.Header().Get("Last-Modified")})
	if cached.Code != 304 || cached.Body.Len() != 0 {
		t.Fatalf("want 304, got %d", cached.Code)
	}
	ranged := get("/raw?file=big.csv", map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-9"})
	if ranged.Code != 206 || ranged.Body.String() != want[:10] {
		t.Fatalf("range: %d %q", ranged.Code, ranged.Body.String())
	}
	if !strings.Contains(get("/config.json", nil).Body.String(), `"print":true`) {
		t.Fatal("print should be enabled by default")
	}
	for _, c := range []struct {
		o    Options
		want []string
	}{
		{Options{DisableDownload: true}, []string{`"download":false`, `"print":true`}},
		{Options{DisablePrint: true}, []string{`"download":true`, `"print":false`}},
		{Options{Permissions: func(_ *http.Request, name string) Permissions { return Permissions{Download: name == "a.pdf"} }},
			[]string{`"download":true`, `"print":false`}},
	} {
		h = Handler(c.o)
		body := get("/config.json?file=a.pdf", nil).Body.String()
		for _, want := range c.want {
			if !strings.Contains(body, want) {
				t.Fatalf("want %s in %s", want, body)
			}
		}
	}
}

func TestPreloadAndVersionedAssets(t *testing.T) {
	h := Handler(Options{})
	get := func(url string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		return w
	}
	page := get("/?file=a.docx").Body.String()
	for _, want := range []string{`rel="modulepreload"`, "render-worker", "docx_parser_bg.wasm", "/viewer.js\""} {
		if !strings.Contains(page, want) {
			t.Fatalf("page lacks %s", want)
		}
	}
	// 页面里列出的每个资源都必须存在，否则预加载清单就过期了。
	for _, m := range regexp.MustCompile(`(?:href|src)="(v/[^"]+)"`).FindAllStringSubmatch(page, -1) {
		w := get("/" + m[1])
		if w.Code != 200 || !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("%s: %d %s", m[1], w.Code, w.Header().Get("Cache-Control"))
		}
	}
	if w := get("/v/old/viewer.js"); w.Code != 200 || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("stale version must not be cached forever")
	}
}

func TestBrotliAssetsMatch(t *testing.T) {
	h := Handler(Options{})
	r := httptest.NewRequest("GET", "/vendor/pdfjs/pdf.min.mjs", nil)
	r.Header.Set("Accept-Encoding", "gzip, deflate, br")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Header().Get("Content-Encoding") != "br" || w.Body.Len() == 0 {
		t.Fatalf("want brotli, got %q", w.Header().Get("Content-Encoding"))
	}
}
