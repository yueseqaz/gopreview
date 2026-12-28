package preview

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func signature(secret []byte, name, expires string) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(expires + "\n" + name))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// SignQuery 生成在 ttl 内有效的查询串，拼在预览页地址后使用：
//
//	url := "/preview/?" + preview.SignQuery(secret, "合同.docx", 10*time.Minute)
//
// 持有链接的人在过期前都能访问该文件。
func SignQuery(secret []byte, name string, ttl time.Duration) string {
	expires := strconv.FormatInt(time.Now().Add(ttl).Unix(), 10)
	return url.Values{"file": {name}, "expires": {expires}, "sig": {signature(secret, name, expires)}}.Encode()
}

func validSignature(secret []byte, q url.Values, now time.Time) bool {
	expires := q.Get("expires")
	until, err := strconv.ParseInt(expires, 10, 64)
	if err != nil || now.Unix() > until {
		return false
	}
	return hmac.Equal([]byte(q.Get("sig")), []byte(signature(secret, q.Get("file"), expires)))
}
