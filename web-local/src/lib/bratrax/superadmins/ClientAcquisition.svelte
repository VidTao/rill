<script lang="ts">
  // "How they found us" on /clients/<id>. Data: server/helpers/acquisition.py
  // (summarize), from the visit record /bx-ctx.js kept in the visitor's browser
  // and sent with the signup. Everything here is visitor-supplied: render as
  // text only, and link a path only when it is a same-origin bratrax.com page.
  import type { AcquisitionFlag, AcquisitionPathStep, ClientAcquisition } from "./api";
  import { exactTime } from "./activity";

  export let acquisition: ClientAcquisition | undefined;

  const COLLAPSED = 14;

  const FLAG_TEXT: Record<AcquisitionFlag, string> = {
    internal_browser: "Bratrax staff browser",
    staff_user: "Created by Bratrax staff",
    prior_signup: "This browser signed up before",
    script_missing: "No visit record (script blocked or other device): signup page only",
    reuse_capture: "Captured on a resumed signup",
    inherited: "Inherited from the main store",
    backfilled: "Rebuilt from server logs",
  };

  let showAll = false;

  $: a = acquisition;
  $: known = !!a && a.status !== "unavailable" && !!a.bucket && a.bucket !== "unknown";
  $: path = a?.path ?? [];
  $: hidden = showAll || path.length <= COLLAPSED ? 0 : path.length - COLLAPSED;
  $: visible = hidden ? [...path.slice(0, 4), ...path.slice(path.length - (COLLAPSED - 4))] : path;
  $: channelText = a?.channel_label
    ? `${a.channel_label}${a.channel_detail && a.channel_detail !== a.channel_label ? ` (${a.channel_detail})` : ""}`
    : "";
  $: showChannel = !!a && !!a.channel_label && a.bucket !== a.channel && !!a.first_touch;
  $: ft = a?.first_touch ?? null;
  $: lt = a?.last_touch ?? null;
  $: stats = a?.stats;
  $: ctx = a?.context;

  function href(path: string | null | undefined): string | null {
    if (!path || !/^\/(?!\/)/.test(path)) return null;
    try {
      const u = new URL(path, "https://bratrax.com");
      return u.origin === "https://bratrax.com" ? u.href : null;
    } catch {
      return null;
    }
  }

  function when(iso: string | null | undefined): string {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? "—"
      : d.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  }

  function clock(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  function day(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }

  function duration(mins: number | null | undefined): string {
    if (mins == null) return "—";
    if (mins < 60) return `${mins} min`;
    if (mins < 48 * 60) return `${Math.round(mins / 60)} h`;
    return `${Math.round(mins / 1440)} days`;
  }

  function campaignText(c: Record<string, string> | null | undefined): string {
    if (!c) return "";
    return ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]
      .filter((k) => c[k])
      .map((k) => `${k.replace("utm_", "")}=${c[k]}`)
      .join(" · ");
  }

  function startLabel(step: AcquisitionPathStep, i: number): string {
    if (step.referrer_host) return `from ${step.referrer_host}`;
    if (step.channel_label && step.channel_label !== "Direct / unknown") {
      return step.channel_detail ? `${step.channel_label} (${step.channel_detail})` : step.channel_label;
    }
    return i === 0 ? "no referrer" : "new visit";
  }

  function newDay(steps: AcquisitionPathStep[], i: number): boolean {
    return i === 0 || day(steps[i].at) !== day(steps[i - 1].at);
  }
</script>

<section class="relative border border-bratrax-border bg-bratrax-surface p-5">
  <h2
    class="mb-3 font-mono text-[11px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
  >
    How they found us
  </h2>

  {#if !a || a.status === "unavailable"}
    <p class="font-mono text-[11px] text-bratrax-text-muted">Not available right now.</p>
  {:else}
    {#if known}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="text-lg font-black text-bratrax-text-headline">{a.bucket_label}</span>
        {#if showChannel}
          <span
            class="border border-bratrax-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[1px] text-bratrax-text-headline"
          >
            {channelText}
          </span>
        {/if}
        {#if a.entry_route_label && a.entry_route !== "unknown"}
          <span class="font-mono text-[10px] uppercase tracking-[1px] text-bratrax-text-muted">
            {a.entry_route_label}
          </span>
        {/if}
      </div>
    {/if}

    {#if a.status === "not_captured"}
      <p class="mt-1 font-mono text-[11px] text-bratrax-text-muted">
        {#if a.reason === "before_tracking"}
          Signed up before visit tracking began{known ? "; only the signup source is known" : ""}.
        {:else}
          No visit record was sent with this signup{known ? "; only the signup source is known" : ""}.
        {/if}
      </p>
    {/if}

    {#if a.flags?.length}
      <div class="mt-2 flex flex-wrap gap-1.5">
        {#each a.flags as flag (flag)}
          <span
            class="border border-bratrax-border px-1.5 py-0.5 font-mono text-[10px] text-bratrax-text-muted"
            title={flag}
          >
            {FLAG_TEXT[flag] ?? flag}{#if flag === "inherited" && a.inherited_from}: {a
                .inherited_from.company_name ?? a.inherited_from.client_id}{/if}{#if flag === "prior_signup" && a.prior_signup}: {a
                .prior_signup.company_name ?? a.prior_signup.client_id}{/if}
          </span>
        {/each}
      </div>
    {/if}

    {#if ft || stats?.page_views != null || ctx}
      <div class="mt-4 grid gap-x-8 gap-y-4 md:grid-cols-2">
        <dl class="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
          {#if ft}
            <dt class="text-bratrax-text-muted">First visit</dt>
            <dd class="text-bratrax-text-headline" title={exactTime(ft.at)}>
              {when(ft.at)}
              {#if stats?.minutes_to_signup != null}
                <span class="text-bratrax-text-muted">· {duration(stats.minutes_to_signup)} before signup</span>
              {/if}
            </dd>
            <dt class="text-bratrax-text-muted">Landed on</dt>
            <dd class="min-w-0 break-all">
              {#if href(ft.linked_from ?? ft.path)}
                <a
                  class="text-bratrax-acid hover:underline"
                  href={href(ft.linked_from ?? ft.path)}
                  target="_blank"
                  rel="noopener noreferrer">{ft.linked_from ?? ft.path}</a
                >
              {:else}
                {ft.linked_from ?? ft.path}
              {/if}
              <span class="text-bratrax-text-muted">· {ft.surface_label}</span>
            </dd>
            {#if ft.linked_from}
              <dt class="text-bratrax-text-muted">Then</dt>
              <dd class="min-w-0 break-all">{ft.path}</dd>
            {/if}
            <dt class="text-bratrax-text-muted">Referrer</dt>
            <dd class="min-w-0 break-all">{ft.referrer ?? "none (typed, bookmark, app or stripped)"}</dd>
            {#if campaignText(ft.campaign)}
              <dt class="text-bratrax-text-muted">Campaign</dt>
              <dd class="min-w-0 break-all">{campaignText(ft.campaign)}</dd>
            {/if}
          {/if}
          {#if lt}
            <dt class="text-bratrax-text-muted">Last outside visit</dt>
            <dd class="min-w-0 break-all" title={exactTime(lt.at)}>
              {when(lt.at)} · {lt.channel_label}{lt.channel_detail ? ` (${lt.channel_detail})` : ""} → {lt.path}
            </dd>
          {/if}
        </dl>

        <dl class="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
          {#if stats?.page_views != null}
            <dt class="text-bratrax-text-muted">Visits / pages</dt>
            <dd>{stats.sessions ?? "—"} / {stats.page_views}</dd>
          {/if}
          {#if a.seo_surfaces?.length}
            <dt class="text-bratrax-text-muted">SEO pages seen</dt>
            <dd>{a.seo_surfaces.join(", ")}</dd>
          {/if}
          {#if ctx?.country}
            <dt class="text-bratrax-text-muted">Country</dt>
            <dd>{ctx.country}</dd>
          {/if}
          {#if ctx?.device || ctx?.browser}
            <dt class="text-bratrax-text-muted">Device</dt>
            <dd>{[ctx.device, ctx.browser, ctx.os].filter(Boolean).join(" · ")}</dd>
          {/if}
          {#if ctx?.visitor_tz}
            <dt class="text-bratrax-text-muted">Visitor time zone</dt>
            <dd>{ctx.visitor_tz}</dd>
          {/if}
          {#if a.directory_member}
            <dt class="text-bratrax-text-muted">Stores member</dt>
            <dd>
              since {when(a.directory_member.created_at)}{#if a.directory_member.signup_page}
                · signed up on {a.directory_member.signup_page}{/if}{#if a.directory_member.store_url}
                · {a.directory_member.store_url}{/if}
            </dd>
          {/if}
          {#if a.signup_source}
            <dt class="text-bratrax-text-muted">Signup source</dt>
            <dd>{a.signup_source}</dd>
          {/if}
          {#if ctx?.ga_client_id}
            <dt class="text-bratrax-text-muted">GA client id</dt>
            <dd class="select-all">{ctx.ga_client_id}</dd>
          {/if}
        </dl>
      </div>
    {/if}

    {#if path.length}
      <h3 class="mt-5 font-mono text-[10px] font-bold uppercase tracking-[1.5px] text-bratrax-text-muted">
        Path before signup
      </h3>
      {#if a.path_omitted}
        <p class="mt-1 font-mono text-[10px] text-bratrax-text-muted">
          {a.path_omitted} earlier page{a.path_omitted === 1 ? "" : "s"} not kept
        </p>
      {/if}
      <ol class="mt-2 font-mono text-[11px]">
        {#each visible as step, i (i)}
          {#if hidden && i === 4}
            <li class="py-1">
              <button
                type="button"
                class="text-[10px] uppercase tracking-[1px] text-bratrax-acid hover:underline"
                on:click={() => (showAll = true)}
              >
                Show {hidden} more pages
              </button>
            </li>
          {/if}
          {#if newDay(visible, i)}
            <li class="pt-2 text-[10px] uppercase tracking-[1px] text-bratrax-text-muted">{day(step.at)}</li>
          {/if}
          <li class="flex items-baseline gap-3 border-l border-bratrax-border py-0.5 pl-3">
            <span class="shrink-0 whitespace-nowrap text-bratrax-text-muted" title={exactTime(step.at)}>{clock(step.at)}</span>
            <span class="min-w-0 break-all">
              {#if href(step.path)}
                <a
                  class="text-bratrax-text-headline hover:underline"
                  href={href(step.path)}
                  target="_blank"
                  rel="noopener noreferrer">{step.path}</a
                >
              {:else}
                {step.path}
              {/if}
            </span>
            <span class="shrink-0 text-bratrax-text-muted">{step.surface_label}</span>
            {#if step.session_start}
              <span class="shrink-0 border border-bratrax-border px-1.5 text-[10px] text-bratrax-text-headline">
                {startLabel(step, i)}
              </span>
            {/if}
            {#if step.cta}
              <span class="shrink-0 text-[10px] text-bratrax-acid">
                via Stores CTA{step.cta.content ? ` (${step.cta.content})` : ""}
              </span>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  {/if}
</section>
