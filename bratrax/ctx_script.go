package bratrax

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"net/http"
	"time"
)

// ctxScript is the visit-context script (static/bx-ctx.js): it remembers in the
// visitor's own browser how they first reached bratrax.com, and web-local sends
// it with the signup. Served from here so every public surface (marketing pages,
// the SPA's app.html, the bratrax-stores pages) loads one copy from one URL.
//
//go:embed static/bx-ctx.js
var ctxScript []byte

// ctxScriptETag is derived from the content, so a new build is picked up as soon
// as a cached copy expires (one hour; see serveCtxScript).
var ctxScriptETag = func() string {
	sum := sha256.Sum256(ctxScript)
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}()

// ctxScriptTag is what withCtxScript inserts. bratrax-stores' layout.ts and
// web-local's app.html carry the same tag.
const ctxScriptTag = `<script src="/bx-ctx.js" defer></script>`

// serveCtxScript serves the script with a one-hour shared cache: the URL is
// fixed, so a change reaches visitors within the hour; the script keeps reading
// older localStorage shapes, so a stale copy is harmless.
func serveCtxScript(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/javascript; charset=utf-8")
	h.Set("Cache-Control", "public, max-age=3600")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("ETag", ctxScriptETag)
	http.ServeContent(w, r, "bx-ctx.js", time.Time{}, bytes.NewReader(ctxScript))
}

// withCtxScript returns body with the script tag inserted before its last
// </head>. It always builds a new slice: body is the GitHub cache's own buffer
// (fetchGithubStatic returns it as-is), and writing into it would corrupt every
// later response. A page that already loads the script, or has no </head>, is
// returned unchanged.
func withCtxScript(body []byte) []byte {
	if bytes.Contains(body, []byte("/bx-ctx.js")) {
		return body
	}
	i := lastIndexASCIIFold(body, []byte("</head>"))
	if i < 0 {
		return body
	}
	out := make([]byte, 0, len(body)+len(ctxScriptTag)+1)
	out = append(out, body[:i]...)
	out = append(out, ctxScriptTag...)
	out = append(out, '\n')
	return append(out, body[i:]...)
}

// lastIndexASCIIFold is bytes.LastIndex with ASCII case folding. Lower-casing
// the whole page first would shift byte offsets wherever a non-ASCII rune
// changes length when lower-cased.
func lastIndexASCIIFold(s, sep []byte) int {
	for i := len(s) - len(sep); i >= 0; i-- {
		match := true
		for j := range sep {
			c := s[i+j]
			if 'A' <= c && c <= 'Z' {
				c += 'a' - 'A'
			}
			if c != sep[j] {
				match = false
				break
			}
		}
		if match {
			return i
		}
	}
	return -1
}
