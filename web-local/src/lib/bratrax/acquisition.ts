/**
 * How this browser first reached bratrax.com, sent along with the signup.
 *
 * The visit context is kept by /bx-ctx.js (rill/bratrax/static/bx-ctx.js) in
 * localStorage["bx_ctx"]; it loads on every public page, app.html included.
 * These helpers read it for onboardStart(), mark it done once a workspace was
 * created, keep staff browsers out of it, and record page changes inside the
 * SPA (/signup ↔ /login ↔ /try-demo are client-side navigations, which the
 * script's own page-load hook never sees).
 *
 * They work without the script too (blocked by an extension, or the Shopify
 * admin iframe's separate storage): the signup then carries only `here`, the
 * page it was submitted from. Stored and classified by
 * bratrax/server/helpers/acquisition.py. Nothing here may throw.
 */

const KEY = "bx_ctx";
const QUERY_KEY = /^(utm_[a-z_]{1,20}|gclid|gbraid|wbraid|fbclid|msclkid|ttclid|li_fat_id|ref|via)$/;
const TOKEN_PATH = /^\/(accept-invite|join)\/[^/?#]+/;
const INTERNAL_HOST = /(^|\.)bratrax\.com$/;

type VisitContext = Record<string, unknown> & { v: 1; pv: unknown[] };

declare global {
  interface Window {
    bxCtx?: { get: () => unknown; track: () => void };
  }
}

export interface AcquisitionPayload {
  v: 1;
  sent_at: number;
  entry: string;
  script: boolean;
  here: { u: string; r: string; ri?: string };
  journey: VisitContext | null;
}

function read(): VisitContext | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    return parsed && parsed.v === 1 && Array.isArray(parsed.pv) ? parsed : null;
  } catch {
    return null;
  }
}

function write(ctx: VisitContext): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ctx));
  } catch {
    // Storage full or disabled: nothing to remember then.
  }
}

/** Path plus campaign parameters only; invite and signup-link tokens redacted. */
function currentPage(): string {
  const path = window.location.pathname.replace(TOKEN_PATH, "/$1/…").slice(0, 200);
  const kept: string[] = [];
  new URLSearchParams(window.location.search).forEach((value, key) => {
    if (kept.length < 12 && value && QUERY_KEY.test(key)) {
      kept.push(`${encodeURIComponent(key)}=${encodeURIComponent(value.slice(0, 100))}`);
    }
  });
  return kept.length ? `${path}?${kept.join("&")}` : path;
}

/** The page the signup was submitted from, and how the browser got there. */
function here(): AcquisitionPayload["here"] {
  const u = currentPage();
  try {
    if (!document.referrer) return { u, r: "" };
    const ref = new URL(document.referrer);
    const host = ref.hostname.toLowerCase();
    if (host === window.location.hostname || (INTERNAL_HOST.test(host) && host !== "blog.bratrax.com")) {
      return { u, r: "", ri: ref.pathname.slice(0, 200) };
    }
    return { u, r: `${ref.protocol}//${ref.host}${ref.pathname}`.slice(0, 200) };
  } catch {
    return { u, r: "" };
  }
}

/** The `acquisition` field of POST /bratrax/onboard/start. */
export function buildAcquisition(): AcquisitionPayload | undefined {
  try {
    const page = here();
    return {
      v: 1,
      sent_at: Date.now(),
      entry: page.u.split("?")[0],
      script: typeof window.bxCtx === "object",
      here: page,
      journey: read(),
    };
  } catch {
    return undefined;
  }
}

/** After a workspace was created: stop recording, and remember which one, so a
 * second signup from this browser is recognisable as such. */
export function markAcquisitionSent(clientId: string): void {
  const ctx = read();
  if (!ctx || !clientId) return;
  ctx.done = { t: Date.now(), c: clientId };
  write(ctx);
}

/** Staff browsers (super_admins, @inceptly.com) stop recording, so testing and
 * demos never read as a customer's path. */
export function noteSessionUser(user: { role?: string; email?: string } | null | undefined): void {
  if (!user) return;
  const staff =
    user.role === "super_admin" || (user.email ?? "").toLowerCase().endsWith("@inceptly.com");
  if (!staff) return;
  const ctx = read() ?? ({ v: 1, pv: [] } as VisitContext);
  if (ctx.x) return;
  ctx.x = 1;
  write(ctx);
}

/** Record a page change inside the SPA (the script only sees full page loads). */
export function trackSpaNavigation(): void {
  try {
    window.bxCtx?.track();
  } catch {
    // Never let tracking break navigation.
  }
}
