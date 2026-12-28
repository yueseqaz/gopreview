package preview

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"path"
	"regexp"
	"strings"
	"sync"
)

// 渲染库拆成了几十个小模块，浏览器只能解析完一层才知道下一层要什么，
// 网络延迟会逐层累加。这里按文件类型列出全部依赖写进页面，让浏览器一次并行请求。

var (
	staticImport = regexp.MustCompile(`(?:\bfrom|\bimport)\s*["'](\.{1,2}/[^"']+\.m?js)["']`)
	// 启动渲染 Worker 的模块是动态导入的，但每次打开都要用到，一并预取。
	hostImport = regexp.MustCompile(`\bimport\(\s*["'](\./render-worker-host-[^"']+\.js)["']`)
	workerURL  = regexp.MustCompile(`new URL\(["'](\./[^"']+\.js)["'],\s*import\.meta\.url\)`)
)

var baseModules = []string{"viewer.js", "theme.js"}

func entries(ext string) []string {
	office := func(kind string, more ...string) []string {
		return append([]string{"engines/office.js", "vendor/ooxml/" + kind + ".mjs", "vendor/ooxml/" + kind + "_parser_bg.wasm"}, more...)
	}
	switch ext {
	case "docx", "docm", "dotx", "dotm", "odt":
		return office("docx")
	case "doc", "dot", "wps":
		return office("docx", "vendor/legacy/legacy_doc_direct_bg.wasm")
	case "pptx", "pptm", "ppsx", "potx", "odp":
		return office("pptx")
	case "ppt", "pps", "pot", "dps":
		return office("pptx", "vendor/legacy/legacy_ppt_direct_bg.wasm")
	case "xlsx", "xlsm", "xltx", "xltm", "ods", "xls", "xlt", "et", "csv", "tsv":
		return []string{"engines/sheet.js", "vendor/ooxml/xlsx.mjs", "vendor/ooxml/xlsx_parser_bg.wasm"}
	case "pdf":
		return []string{"engines/pdf.js", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs"}
	case "ofd":
		return []string{"engines/ofd.js", "vendor/ofd/ofdrw-viewer-engine.min.js"}
	case "rtf":
		return []string{"engines/rtf.js"}
	case "zip", "jar", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz":
		return []string{"engines/archive.js"}
	}
	return []string{"engines/basic.js"}
}

type preloader struct {
	files fs.FS
	mu    sync.Mutex
	deps  map[string][]string // 类型 -> 依赖闭包
	once  sync.Once
	hash  string
}

// version 是全部静态资源的摘要。资源地址带上它就可以长期缓存，升级后地址自动变化。
func (p *preloader) version() string {
	p.once.Do(func() {
		sum := sha256.New()
		fs.WalkDir(p.files, ".", func(name string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			body, err := fs.ReadFile(p.files, name)
			sum.Write([]byte(name))
			sum.Write(body)
			return err
		})
		p.hash = hex.EncodeToString(sum.Sum(nil)[:6])
	})
	return p.hash
}

func (p *preloader) closure(ext string) []string {
	key := strings.Join(entries(ext), "|")
	p.mu.Lock()
	defer p.mu.Unlock()
	if list, ok := p.deps[key]; ok {
		return list
	}
	seen := map[string]bool{}
	var list []string
	var visit func(name string)
	visit = func(name string) {
		if seen[name] {
			return
		}
		seen[name] = true
		body, err := fs.ReadFile(p.files, name)
		if err != nil {
			return
		}
		list = append(list, name)
		if e := path.Ext(name); e != ".js" && e != ".mjs" {
			return
		}
		for _, re := range []*regexp.Regexp{staticImport, hostImport, workerURL} {
			for _, m := range re.FindAllSubmatch(body, -1) {
				next := path.Join(path.Dir(name), string(m[1]))
				if re == workerURL {
					// Worker 脚本不能用 modulepreload，只预取内容。
					if _, err := fs.Stat(p.files, next); err == nil && !seen[next] {
						seen[next] = true
						list = append(list, "worker:"+next)
					}
					continue
				}
				visit(next)
			}
		}
	}
	for _, name := range append(append([]string{}, baseModules...), entries(ext)...) {
		visit(name)
	}
	if p.deps == nil {
		p.deps = map[string][]string{}
	}
	p.deps[key] = list
	return list
}

// page 生成预览页：资源地址带版本号，并写入按类型的预加载清单。
func (p *preloader) page(template []byte, exts []string) []byte {
	prefix := "v/" + p.version() + "/"
	var links strings.Builder
	done := map[string]bool{}
	for _, ext := range exts {
		for _, name := range p.closure(ext) {
			worker := strings.HasPrefix(name, "worker:")
			name = strings.TrimPrefix(name, "worker:")
			if done[name] || name == "theme.js" {
				continue
			}
			done[name] = true
			switch {
			case worker || strings.HasSuffix(name, ".wasm") || strings.Contains(name, ".worker."):
				links.WriteString(`<link rel="preload" as="fetch" crossorigin href="` + prefix + name + "\">\n")
			case strings.HasSuffix(name, ".min.js"):
				// 非模块脚本，引擎里按需插入。
				links.WriteString(`<link rel="preload" as="script" href="` + prefix + name + "\">\n")
			default:
				links.WriteString(`<link rel="modulepreload" href="` + prefix + name + "\">\n")
			}
		}
	}
	html := string(template)
	for _, name := range []string{"viewer.css", "theme.js", "viewer.js"} {
		html = strings.ReplaceAll(html, `"`+name+`"`, `"`+prefix+name+`"`)
	}
	return []byte(strings.Replace(html, "</head>", links.String()+"</head>", 1))
}
