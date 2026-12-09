// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The visit-context script (rill/bratrax/static/bx-ctx.js) and the helpers that
// send its record with the signup. The script is plain ES5 served by Go, so it
// is loaded here as text and run once per simulated page load.

vi.mock("../shopify-app-bridge", () => ({ shopifyAuthHeader: async () => ({}) }));

import {
  buildAcquisition,
  markAcquisitionSent,
  noteSessionUser,
  trackSpaNavigation,
} from "./acquisition";
import { onboardStart } from "./onboarding/api";

// vitest runs from web-local/; the script lives in the Go package beside it.
const SCRIPT = readFileSync(resolve(process.cwd(), "../bratrax/static/bx-ctx.js"), "utf8");
const ORIGIN = window.location.origin;

let clock = 1_765_226_470_000;
let navType = "navigate";

function visit(url: string, referrer = "") {
  window.history.replaceState(null, "", url);
  Object.defineProperty(document, "referrer", { value: referrer, configurable: true });
  delete window.bxCtx;
  new Function(SCRIPT)();
}

function ctx() {
  return JSON.parse(localStorage.getItem("bx_ctx") ?? "null");
}

beforeEach(() => {
  localStorage.clear();
  clock = 1_765_226_470_000;
  navType = "navigate";
  vi.spyOn(Date.prototype, "getTime").mockImplementation(() => clock);
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(window.performance, "getEntriesByType").mockImplementation(
    () => [{ type: navType }] as unknown as PerformanceEntryList,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bx-ctx.js", () => {
  it("records the Redo customer's path: Stores app page, home, Stores, signup", () => {
    visit("/stores/apps/redo");
    clock += 11_000;
    visit("/", `${ORIGIN}/stores/apps/redo`);
    clock += 3_000;
    visit("/stores/", `${ORIGIN}/`);
    clock += 10_000;
    visit("/", `${ORIGIN}/stores/`);
    clock += 10_000;
    visit("/signup", `${ORIGIN}/`);

    const j = ctx();
    expect(j.ft).toEqual({ t: 1_765_226_470_000, u: "/stores/apps/redo", r: "" });
    expect(j.lt).toBeNull();
    expect(j.pv.map((p: { u: string }) => p.u)).toEqual([
      "/stores/apps/redo",
      "/",
      "/stores/",
      "/",
      "/signup",
    ]);
    expect(j.pv[0]).toMatchObject({ s: 1, r: "" });
    expect(j.pv.slice(1).every((p: { s?: number }) => !p.s)).toBe(true);
    expect([j.n, j.s]).toEqual([5, 1]);
    expect(j.id).toMatch(/^[a-z0-9]{4,24}$/);
  });

  it("keeps an outside referrer as origin + path, never its query", () => {
    visit("/pricing", "https://www.google.com/search?q=attribution+tool");
    expect(ctx().ft.r).toBe("https://www.google.com/search");
    expect(ctx().lt).toMatchObject({ u: "/pricing", r: "https://www.google.com/search" });
  });

  it("keeps campaign tags and click ids only", () => {
    visit("/pricing?utm_source=newsletter&email=a%40b.com&t=secret&gclid=abc");
    expect(ctx().ft.u).toBe("/pricing?utm_source=newsletter&gclid=abc");
    expect(ctx().lt.u).toBe("/pricing?utm_source=newsletter&gclid=abc");
  });

  it("treats our own Stores CTAs and *.bratrax.com as internal", () => {
    visit("/stores/apps/redo");
    clock += 60_000;
    visit("/?utm_source=stores&utm_medium=referral&utm_campaign=app&utm_content=pitch", `${ORIGIN}/stores/apps/redo`);
    clock += 60_000;
    visit("/pricing", "https://join.bratrax.com/checkout");
    const j = ctx();
    expect(j.lt).toBeNull();
    expect(j.s).toBe(1);
    expect(j.pv[1].u).toContain("utm_content=pitch");
  });

  it("counts the blog as an outside visit and starts a new session", () => {
    visit("/stores/");
    clock += 60_000;
    visit("/pricing", "https://blog.bratrax.com/p/attribution");
    expect(ctx().lt.r).toBe("https://blog.bratrax.com/p/attribution");
    expect(ctx().s).toBe(2);
  });

  it("starts a new session after 30 minutes", () => {
    visit("/stores/");
    clock += 31 * 60_000;
    visit("/pricing", `${ORIGIN}/stores/`);
    expect(ctx().s).toBe(2);
    expect(ctx().pv[1].s).toBe(1);
  });

  it("records nothing on private or one-time pages", () => {
    visit("/stores/signin/confirm?t=secret");
    visit("/developer");
    visit("/accept-invite/abcdef");
    visit("/join/abcdef");
    expect(ctx()).toBeNull();
  });

  it("skips reloads and treats back/forward as internal", () => {
    visit("/stores/");
    navType = "reload";
    clock += 1_000;
    visit("/stores/");
    expect(ctx().n).toBe(1);
    navType = "back_forward";
    clock += 1_000;
    visit("/pricing", "https://www.google.com/");
    expect(ctx().n).toBe(2);
    expect(ctx().lt).toBeNull();
  });

  it("caps the trail at 40 pages, keeping the first", () => {
    visit("/stores/apps/redo");
    for (let i = 0; i < 60; i++) {
      clock += 1_000;
      visit(`/stores/s${i}.com`, `${ORIGIN}/stores/`);
    }
    const j = ctx();
    expect(j.pv).toHaveLength(40);
    expect(j.pv[0].u).toBe("/stores/apps/redo");
    expect(j.pv[39].u).toBe("/stores/s59.com");
    expect(j.n).toBe(61);
  });

  it("starts over after 180 days without a visit", () => {
    visit("/stores/apps/redo");
    clock += 181 * 86_400_000;
    visit("/pricing", "https://www.bing.com/");
    expect(ctx().ft.u).toBe("/pricing");
    expect(ctx().pv).toHaveLength(1);
  });

  it("remembers the internal page that led to the first page it saw", () => {
    visit("/signup", `${ORIGIN}/stores/apps/redo`);
    expect(ctx().ft).toMatchObject({ u: "/signup", r: "", ri: "/stores/apps/redo" });
  });

  it("records SPA page changes without inventing a referrer", () => {
    visit("/signup", "https://www.google.com/");
    clock += 5_000;
    window.history.replaceState(null, "", "/login");
    trackSpaNavigation();
    const j = ctx();
    expect(j.pv.map((p: { u: string }) => p.u)).toEqual(["/signup", "/login"]);
    expect(j.s).toBe(1);
    expect(j.pv[1].r).toBeUndefined();
  });
});

describe("acquisition helpers", () => {
  it("builds the signup payload with redacted tokens", () => {
    visit("/stores/apps/redo");
    window.history.replaceState(null, "", "/accept-invite/secret-token?utm_source=x&t=secret");
    Object.defineProperty(document, "referrer", { value: `${ORIGIN}/pricing`, configurable: true });
    const a = buildAcquisition()!;
    expect(a.entry).toBe("/accept-invite/…");
    expect(a.here).toEqual({ u: "/accept-invite/…?utm_source=x", r: "", ri: "/pricing" });
    expect(a.script).toBe(true);
    expect(a.journey?.ft).toMatchObject({ u: "/stores/apps/redo" });
    expect(a.sent_at).toBe(clock);
  });

  it("works without the script", () => {
    window.history.replaceState(null, "", "/signup");
    Object.defineProperty(document, "referrer", { value: "https://www.google.com/x?q=1", configurable: true });
    delete window.bxCtx;
    const a = buildAcquisition()!;
    expect(a.script).toBe(false);
    expect(a.journey).toBeNull();
    expect(a.here).toEqual({ u: "/signup", r: "https://www.google.com/x" });
  });

  it("stops recording after a signup and in staff browsers", () => {
    visit("/stores/");
    markAcquisitionSent("client-1");
    expect(ctx().done).toEqual({ t: clock, c: "client-1" });
    visit("/pricing");
    expect(ctx().n).toBe(1);

    localStorage.clear();
    noteSessionUser({ role: "admin", email: "owner@shop.com" });
    expect(ctx()).toBeNull();
    noteSessionUser({ role: "admin", email: "drasko@Inceptly.com" });
    expect(ctx().x).toBe(1);
    visit("/stores/");
    expect(ctx().pv).toHaveLength(0);
  });

  it("onboardStart sends the payload and marks it sent", async () => {
    visit("/signup", "https://www.google.com/");
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ client_id: "c-42", client_name: "acme", clickhouse_db: "acme" }), {
        status: 201,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await onboardStart("Acme");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.company_name).toBe("Acme");
    expect(body.acquisition.journey.ft).toMatchObject({ u: "/signup", r: "https://www.google.com/" });
    expect(body.acquisition.entry).toBe("/signup");
    expect(ctx().done.c).toBe("c-42");
    vi.unstubAllGlobals();
  });
});
