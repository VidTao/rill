package bratrax

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWithCtxScriptInsertsBeforeLastHead(t *testing.T) {
	in := []byte("<html><head><title>x</title></head><body><pre>&lt;/head&gt; </head> text</pre></body></html>")
	out := withCtxScript(in)
	require.Equal(t,
		"<html><head><title>x</title></head><body><pre>&lt;/head&gt; "+ctxScriptTag+"\n</head> text</pre></body></html>",
		string(out))

	upper := withCtxScript([]byte("<HTML><HEAD><TITLE>x</TITLE></HEAD><BODY></BODY></HTML>"))
	require.Equal(t, "<HTML><HEAD><TITLE>x</TITLE>"+ctxScriptTag+"\n</HEAD><BODY></BODY></HTML>", string(upper))
}

func TestWithCtxScriptLeavesInputUntouched(t *testing.T) {
	// The GitHub cache hands out its own buffer: give it spare capacity, as a
	// cached slice may have, so an in-place append would be visible.
	backing := make([]byte, 0, 4096)
	in := append(backing, []byte("<head>é ÄÖ</head><body>ünïcode</body>")...)
	snapshot := append([]byte(nil), in...)
	out := withCtxScript(in)
	require.Equal(t, snapshot, in)
	require.Equal(t, snapshot, backing[:len(snapshot)])
	require.True(t, bytes.HasSuffix(out, []byte(ctxScriptTag+"\n</head><body>ünïcode</body>")))
}

func TestWithCtxScriptNoHeadOrAlreadyPresent(t *testing.T) {
	noHead := []byte("<p>fragment</p>")
	require.Equal(t, noHead, withCtxScript(noHead))

	once := withCtxScript([]byte("<head></head>"))
	require.Equal(t, once, withCtxScript(once))
	require.Equal(t, 1, strings.Count(string(withCtxScript(once)), "/bx-ctx.js"))
}

func TestServeCtxScript(t *testing.T) {
	rec := httptest.NewRecorder()
	serveCtxScript(rec, httptest.NewRequest(http.MethodGet, "/bx-ctx.js", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, "text/javascript; charset=utf-8", rec.Header().Get("Content-Type"))
	require.Equal(t, "public, max-age=3600", rec.Header().Get("Cache-Control"))
	require.Equal(t, "nosniff", rec.Header().Get("X-Content-Type-Options"))
	require.Equal(t, ctxScriptETag, rec.Header().Get("ETag"))
	require.Equal(t, ctxScript, rec.Body.Bytes())

	req := httptest.NewRequest(http.MethodGet, "/bx-ctx.js", nil)
	req.Header.Set("If-None-Match", ctxScriptETag)
	rec = httptest.NewRecorder()
	serveCtxScript(rec, req)
	require.Equal(t, http.StatusNotModified, rec.Code)
	require.Empty(t, rec.Body.Bytes())
}

func TestCtxScriptStaysSmall(t *testing.T) {
	// Loaded on every public page; keep it a few kilobytes.
	require.Less(t, len(ctxScript), 8192)
	require.Contains(t, string(ctxScript), `var KEY = "bx_ctx"`)
}
