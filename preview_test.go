package preview

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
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
