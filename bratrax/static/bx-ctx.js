/* Bratrax visit context (served at /bx-ctx.js by rill/bratrax/ctx_script.go).
 *
 * Remembers, in this browser only, how a visitor first reached bratrax.com: the
 * landing page, the referrer (origin + path, never its query) and campaign tags,
 * plus the last ~40 public pages. Nothing is sent anywhere by this script. When
 * the visitor creates a workspace, web-local's onboardStart() reads it and sends
 * it with the signup (server/helpers/acquisition.py stores and classifies it).
 *
 * Loaded on every public page: /stores, /tools, /alternatives, /compare (the
 * bratrax-stores layout), the marketing pages (injected by Go), and /signup,
 * /login, /try-demo (web-local app.html). Same origin everywhere, so one
 * localStorage entry follows the visitor across all of them.
 *
 * Shape of localStorage["bx_ctx"] (v1):
 *   {v:1, id, tz, ft:{t,u,r,ri?}, lt:{t,u,r}|null, pv:[{t,u,s?,r?}], n, s, ls, done, x}
 *   ft first visit; ri = the internal page that linked to it, if we never saw it
 *   lt last outside visit (outside referrer or campaign tags)
 *   pv recent pages, s:1 marks a new session (30 min gap or a new outside visit)
 *   done {t,c} once a workspace was created from this browser: recording stops
 *   x    1 in a Bratrax staff browser: recording stops
 * Must stay ES5 and must never throw. Keep reading v1 in any future change.
 */
(function () {
  "use strict";
  if (window.bxCtx) return;
  var KEY = "bx_ctx", MAX_PV = 40, SESSION_MS = 1800000, RESET_MS = 15552000000;
  var PUB = /^\/(?:|stores(?:\/.*)?|tools(?:\/.*)?|alternatives(?:\/.*)?|compare(?:\/.*)?|vs\/[^\/]+|pricing|faq|security|integrations(?:\/.*)?|changelog(?:\/.*)?|privacy-policy|terms-of-service|subprocessors|data-processing-agreement|signup|login|try-demo)\/?$/;
  var SKIP = /^\/stores\/signin(?:\/|$)/;
  var QK = /^(utm_[a-z_]{1,20}|gclid|gbraid|wbraid|fbclid|msclkid|ttclid|li_fat_id|ref|via)$/;
  var CLICK = /(?:^|&)(?:gclid|gbraid|wbraid|fbclid|msclkid|ttclid|li_fat_id)=/;

  function load() {
    try {
      var j = JSON.parse(window.localStorage.getItem(KEY) || "null");
      return j && j.v === 1 && j.pv instanceof Array ? j : null;
    } catch (e) {
      return null;
    }
  }

  function save(j) {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(j));
    } catch (e) {}
  }

  // Path plus only the campaign/click parameters; never tokens or e-mails.
  function pageUrl() {
    var kept = [], parts = location.search.replace(/^\?/, "").split("&");
    for (var i = 0; i < parts.length && kept.length < 12; i++) {
      var eq = parts[i].indexOf("="), k, v;
      if (eq < 1) continue;
      try {
        k = decodeURIComponent(parts[i].slice(0, eq));
      } catch (e) {
        continue;
      }
      v = parts[i].slice(eq + 1);
      if (QK.test(k) && v) kept.push(k + "=" + v.slice(0, 100));
    }
    return location.pathname.slice(0, 200) + (kept.length ? "?" + kept.join("&") : "");
  }

  // Referrer: null = internal (or an in-app page change), "" = none, else origin + path.
  function referrer(spa) {
    if (spa) return null;
    var r = document.referrer, u, h;
    if (!r) return "";
    try {
      u = new URL(r);
    } catch (e) {
      return "";
    }
    h = (u.hostname || "").toLowerCase();
    if (h === location.hostname || (/(^|\.)bratrax\.com$/.test(h) && h !== "blog.bratrax.com")) return null;
    return (u.protocol + "//" + u.host + u.pathname).slice(0, 200);
  }

  // Campaign tags count as an outside visit, except our own Stores CTAs.
  function campaign(u) {
    var q = u.split("?")[1];
    if (!q) return false;
    var src = /(?:^|&)utm_source=([^&]*)/.exec(q);
    return !(src && src[1].toLowerCase() === "stores" && !CLICK.test(q));
  }

  function navType() {
    try {
      var nav = window.performance.getEntriesByType("navigation")[0];
      return nav ? nav.type : "";
    } catch (e) {
      return "";
    }
  }

  function track(spa) {
    try {
      var path = location.pathname;
      if (!PUB.test(path) || SKIP.test(path)) return;
      if (!spa) {
        var type = navType();
        if (type === "reload") return;
        if (type === "back_forward") spa = true;
      }
      var t = new Date().getTime(), j = load();
      if (j && j.ls && t - j.ls > RESET_MS) j = null;
      if (!j) {
        var tz = "";
        try {
          tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        } catch (e) {}
        j = { v: 1, id: Math.random().toString(36).slice(2, 12), tz: tz, ft: null, lt: null,
              pv: [], n: 0, s: 0, ls: 0, done: null, x: null };
      }
      if (j.done || j.x) return;
      var u = pageUrl(), r = referrer(spa);
      var touch = r !== null && (r !== "" || campaign(u));
      var item = { t: t, u: u };
      if (!j.ls || t - j.ls > SESSION_MS || touch) {
        item.s = 1;
        if (r !== null) item.r = r;
        j.s = (j.s || 0) + 1;
      }
      if (!j.ft) {
        j.ft = { t: t, u: u, r: r || "" };
        if (r === null && !spa && document.referrer) {
          // First page we saw was reached from one of our own pages that ran no
          // script (e.g. a Stores page still in Cloudflare's cache): keep its path.
          try {
            j.ft.ri = new URL(document.referrer).pathname.slice(0, 200);
          } catch (e) {}
        }
      }
      if (touch) j.lt = { t: t, u: u, r: r };
      j.pv.push(item);
      if (j.pv.length > MAX_PV) j.pv.splice(1, j.pv.length - MAX_PV);
      j.n = (j.n || 0) + 1;
      j.ls = t;
      save(j);
    } catch (e) {}
  }

  window.bxCtx = {
    get: load,
    track: function () {
      track(true);
    },
  };
  track(false);
})();
