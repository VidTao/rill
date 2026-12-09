<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import {
    listAllClients,
    enableMultiStoreForClient,
    type SuperadminClientRow,
  } from "$lib/bratrax/superadmins/api";
  import {
    exactTime,
    lastActiveColor,
    lastActiveLabel,
  } from "$lib/bratrax/superadmins/activity";

  let clients: SuperadminClientRow[] = [];
  let topError = "";
  let loading = true;

  // --- Tabs + search (all client-side; the list endpoint returns every client)
  type Tab = "active" | "inactive";
  const TABS: { key: Tab; label: string }[] = [
    { key: "active", label: "Active" },
    { key: "inactive", label: "Not active" },
  ];
  let tab: Tab = "active";
  let search = "";

  // --- Sorting ---------------------------------------------------------------
  type SortKey = "company" | "account" | "last_active" | "source" | "users" | "signed_up";
  let sortKey: SortKey = "last_active";
  let sortDir: "asc" | "desc" = "desc";

  // --- Multi-store promotion -------------------------------------------------
  let confirmOpen = false;
  let confirmTarget: SuperadminClientRow | null = null;
  let enabling = false;
  let openMenuId: string | null = null;

  onMount(loadClients);

  async function loadClients() {
    topError = "";
    loading = true;
    try {
      clients = (await listAllClients()).clients;
    } catch (e: any) {
      topError = e?.message ?? "Failed to load clients";
    } finally {
      loading = false;
    }
  }

  $: needle = search.trim().toLowerCase();
  $: matching = needle
    ? clients.filter(
        (c) =>
          c.company_name?.toLowerCase().includes(needle) ||
          c.admin_email?.toLowerCase().includes(needle),
      )
    : clients;
  $: activeCount = matching.filter((c) => c.is_active).length;
  $: inactiveCount = matching.length - activeCount;

  function setSort(key: SortKey) {
    if (sortKey === key) {
      sortDir = sortDir === "asc" ? "desc" : "asc";
    } else {
      sortKey = key;
      // Text columns read naturally A→Z; numbers and dates newest/largest first.
      sortDir = key === "company" || key === "account" || key === "source" ? "asc" : "desc";
    }
  }

  function time(iso: string | null): number {
    const t = iso ? new Date(iso).getTime() : NaN;
    return Number.isNaN(t) ? -Infinity : t;
  }

  function sortValue(c: SuperadminClientRow): string | number {
    switch (sortKey) {
      case "company":
        return c.company_name?.toLowerCase() ?? "";
      case "account":
        return c.account_label;
      case "last_active":
        return time(c.workspace_last_seen);
      case "source":
        // Unknown sorts last either way round would need a second key; "~"
        // keeps it after every label when ascending, which is the default.
        return (c.acquisition_label ?? "~").toLowerCase();
      case "users":
        return c.user_count;
      case "signed_up":
        return time(c.signed_up_at);
    }
  }

  $: rows = matching
    .filter((c) => c.is_active === (tab === "active"))
    .sort((a, b) => {
      const av = sortValue(a);
      const bv = sortValue(b);
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });

  function arrow(key: SortKey): string {
    if (sortKey !== key) return "↕";
    return sortDir === "asc" ? "↑" : "↓";
  }

  function fmtDate(iso: string | null): string {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  // Track which row was just copied so the button can show "Copied" feedback.
  let copiedClientId: string | null = null;
  let copyResetTimer: ReturnType<typeof setTimeout>;
  function copyEmail(email: string | null, clientId: string, e: Event) {
    e.stopPropagation();
    if (!email) return;
    navigator.clipboard?.writeText(email);
    copiedClientId = clientId;
    clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => (copiedClientId = null), 1500);
  }

  function requestEnable(c: SuperadminClientRow, e: Event) {
    e.stopPropagation();
    openMenuId = null;
    confirmTarget = c;
    confirmOpen = true;
  }

  async function confirmEnable() {
    if (!confirmTarget) return;
    enabling = true;
    topError = "";
    try {
      const result = await enableMultiStoreForClient(confirmTarget.client_id);
      clients = clients.map((c) =>
        c.client_id === confirmTarget!.client_id
          ? {
              ...c,
              multi_client_id: result.multi_client_id,
              multi_client_display_name: c.company_name,
              multi_client_is_paid_subscriber: c.is_paid_subscriber,
            }
          : c,
      );
      confirmOpen = false;
      confirmTarget = null;
    } catch (e: any) {
      topError = e?.message ?? "Failed to enable multi-store";
    } finally {
      enabling = false;
    }
  }

  function toggleMenu(id: string, e: Event) {
    e.stopPropagation();
    openMenuId = openMenuId === id ? null : id;
  }

  function openDetail(c: SuperadminClientRow) {
    goto(`/clients/${encodeURIComponent(c.client_id)}`);
  }
</script>

<svelte:window on:click={() => (openMenuId = null)} />

<div
  class="flex h-full w-full items-start justify-center overflow-y-auto bg-bratrax-bg py-12"
>
  <div
    class="relative w-full max-w-6xl border border-bratrax-border bg-bratrax-surface p-8"
  >
    <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-acid"></div>

    <div class="mb-6">
      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
      >
        CLIENTS
      </div>
      <h1 class="text-2xl font-black text-bratrax-text-headline">Clients</h1>
      <p class="mt-2 text-sm font-light text-bratrax-text-body">
        Active clients finished setup and still have access. Last active is when
        the client's own people last used Bratrax; your superadmin visits and
        Inceptly staff don't count.
      </p>
    </div>

    {#if topError}
      <div
        class="mb-4 flex items-center justify-between border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
      >
        <span>{topError}</span>
        <button type="button" on:click={loadClients} class="underline"
          >Retry</button
        >
      </div>
    {/if}

    <!-- Tabs + search -->
    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div class="flex" role="tablist">
        {#each TABS as t (t.key)}
          <button
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            on:click={() => (tab = t.key)}
            class="relative border border-bratrax-border px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-[1.5px] first:border-r-0"
            class:bg-bratrax-bg={tab === t.key}
            class:text-bratrax-text-headline={tab === t.key}
            class:text-bratrax-text-muted={tab !== t.key}
          >
            {#if tab === t.key}
              <span
                class="absolute left-0 right-0 top-0 h-[3px] bg-bratrax-acid"
              ></span>
            {/if}
            {t.label}
            <span class="ml-1 font-normal"
              >{loading
                ? "…"
                : t.key === "active"
                  ? activeCount
                  : inactiveCount}</span
            >
          </button>
        {/each}
      </div>

      <input
        type="text"
        bind:value={search}
        placeholder="Search company or admin email"
        class="w-72 border border-bratrax-border bg-bratrax-bg px-2 py-1.5 font-mono text-[11px] text-bratrax-text-body"
      />
    </div>

    <!-- List -->
    {#if loading}
      <div class="space-y-2">
        {#each Array(6) as _}
          <div class="h-12 animate-pulse bg-bratrax-bg"></div>
        {/each}
      </div>
    {:else if rows.length === 0}
      <div
        class="border border-bratrax-border bg-bratrax-bg px-4 py-8 text-center font-mono text-[11px] text-bratrax-text-muted"
      >
        {needle
          ? "No clients match this search."
          : tab === "active"
            ? "No active clients."
            : "No inactive clients."}
      </div>
    {:else}
      <div class="border border-bratrax-border bg-bratrax-bg">
        <!-- header row -->
        <div
          class="client-row whitespace-nowrap border-b border-bratrax-border font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
        >
          <div></div>
          <button
            type="button"
            class="px-3 py-3 text-left"
            on:click={() => setSort("company")}
          >
            Company {arrow("company")}
          </button>
          <button
            type="button"
            class="px-3 py-3 text-left"
            on:click={() => setSort("account")}
          >
            Account {arrow("account")}
          </button>
          <button
            type="button"
            class="px-3 py-3 text-left"
            on:click={() => setSort("last_active")}
          >
            Last active {arrow("last_active")}
          </button>
          <button
            type="button"
            class="px-3 py-3 text-left"
            on:click={() => setSort("source")}
            title="How they found us (first visit)"
          >
            Source {arrow("source")}
          </button>
          <button
            type="button"
            class="px-3 py-3 text-right"
            on:click={() => setSort("users")}
          >
            Users {arrow("users")}
          </button>
          <button
            type="button"
            class="px-3 py-3 text-left"
            on:click={() => setSort("signed_up")}
          >
            Signed up {arrow("signed_up")}
          </button>
          <div></div>
        </div>

        {#each rows as c (c.client_id)}
          <div
            class="client-row group cursor-pointer border-b border-bratrax-border/50 last:border-b-0 hover:bg-bratrax-surface"
            on:click={() => openDetail(c)}
            on:keydown={(e) => e.key === "Enter" && openDetail(c)}
            role="button"
            tabindex="0"
          >
            <!-- left stripe: setup problem -->
            <div
              class="self-stretch"
              style={`background: ${c.setup_problem ? "var(--bratrax-tomato)" : "transparent"}`}
            ></div>

            <!-- company + admin -->
            <div class="min-w-0 px-3 py-3">
              <div
                class="font-mono text-[13px] font-bold text-bratrax-text-headline"
              >
                {c.company_name}
                {#if c.multi_client_id}
                  <span
                    class="ml-1 inline-block border border-bratrax-acid/40 px-1 py-0.5 align-middle text-[8px] text-bratrax-acid"
                  >
                    MULTI-STORE
                  </span>
                {/if}
                {#if c.setup_problem}
                  <span
                    class="ml-1 inline-block border border-bratrax-tomato/50 px-1 py-0.5 align-middle text-[8px] uppercase text-bratrax-tomato"
                    title={c.setup_problem}
                  >
                    ⚠ setup {c.status === "error" ? "error" : "stuck"}
                  </span>
                {/if}
              </div>
              <div
                class="mt-0.5 truncate font-mono text-[11px] text-bratrax-text-muted"
              >
                {c.admin_email ?? "no admin"}{c.admin_name
                  ? ` · ${c.admin_name}`
                  : ""}
                {#if c.admin_email}
                  <button
                    type="button"
                    on:click={(e) => copyEmail(c.admin_email, c.client_id, e)}
                    class="ml-1 border px-1 py-0.5 text-[8px] uppercase tracking-[1px] hover:border-bratrax-acid hover:text-bratrax-acid"
                    class:hidden={copiedClientId !== c.client_id}
                    class:group-hover:inline-block={copiedClientId !==
                      c.client_id}
                    class:inline-block={copiedClientId === c.client_id}
                    class:border-bratrax-border={copiedClientId !== c.client_id}
                    class:text-bratrax-text-muted={copiedClientId !==
                      c.client_id}
                    class:border-bratrax-acid={copiedClientId === c.client_id}
                    class:text-bratrax-acid={copiedClientId === c.client_id}
                  >
                    {copiedClientId === c.client_id ? "✓ Copied" : "⧉ Copy"}
                  </button>
                {/if}
              </div>
            </div>

            <!-- account -->
            <div
              class="whitespace-nowrap px-3 py-3 font-mono text-[11px] font-bold uppercase tracking-[1px]"
              class:text-bratrax-text-headline={c.is_active}
              class:text-bratrax-text-muted={!c.is_active}
            >
              {c.account_label}
            </div>

            <!-- last active -->
            <div
              class="whitespace-nowrap px-3 py-3 font-mono text-[13px] font-bold"
              style={`color: ${lastActiveColor(c.workspace_last_seen)}`}
              title={exactTime(c.workspace_last_seen)}
            >
              {lastActiveLabel(c.workspace_last_seen)}
            </div>

            <!-- source: how they found us -->
            <div
              class="min-w-0 px-3 py-3 font-mono text-[11px]"
              title={c.acquisition_label
                ? `${c.acquisition_label}${c.acquisition_channel_label ? ` · ${c.acquisition_channel_label}` : ""}`
                : "Not known (signed up before tracking began)"}
            >
              {#if c.acquisition_label}
                <div class="truncate font-bold text-bratrax-text-headline">
                  {c.acquisition_label}
                </div>
                {#if c.acquisition_channel_label}
                  <div class="truncate text-bratrax-text-muted">
                    {c.acquisition_channel_label}
                  </div>
                {/if}
              {:else}
                <span class="text-bratrax-text-muted">—</span>
              {/if}
            </div>

            <!-- users -->
            <div
              class="px-3 py-3 text-right font-mono text-[12px] text-bratrax-text-body"
            >
              {c.user_count}
            </div>

            <!-- signed up -->
            <div
              class="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-bratrax-text-muted"
            >
              {fmtDate(c.signed_up_at)}
            </div>

            <!-- overflow -->
            <div class="relative px-3 py-3 text-center">
              <button
                type="button"
                on:click={(e) => toggleMenu(c.client_id, e)}
                class="font-mono text-[18px] font-bold text-bratrax-text-muted hover:text-bratrax-acid"
                aria-label="Row actions"
              >
                ⋯
              </button>
              {#if openMenuId === c.client_id}
                <div
                  class="absolute right-2 top-10 z-20 w-44 border border-bratrax-border bg-bratrax-surface py-1 text-left shadow-lg"
                  on:click|stopPropagation
                  on:keydown|stopPropagation
                  role="menu"
                  tabindex="-1"
                >
                  <button
                    type="button"
                    on:click={() => openDetail(c)}
                    class="block w-full px-3 py-2 text-left font-mono text-[11px] text-bratrax-text-body hover:bg-bratrax-bg"
                  >
                    Open detail
                  </button>
                  {#if !c.multi_client_id}
                    <button
                      type="button"
                      on:click={(e) => requestEnable(c, e)}
                      class="block w-full px-3 py-2 text-left font-mono text-[11px] text-bratrax-text-body hover:bg-bratrax-bg"
                    >
                      Enable multi-store
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      <div class="mt-3 font-mono text-[10px] text-bratrax-text-muted">
        {rows.length} client{rows.length === 1 ? "" : "s"}
        {#if clients.length >= 500}· list capped at 500{/if}
      </div>
    {/if}
  </div>
</div>

<!-- Confirm modal (multi-store promotion) -->
{#if confirmOpen && confirmTarget}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => !enabling && (confirmOpen = false)}
    on:keydown={(e) => e.key === "Escape" && !enabling && (confirmOpen = false)}
    role="presentation"
  >
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-acid"></div>

      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
      >
        ENABLE MULTI-STORE
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Promote {confirmTarget.company_name} to multi-store?
      </h2>
      <p class="mt-2 text-sm font-light text-bratrax-text-body">
        This creates a parent record above the existing client. Every
        admin/viewer on this client will see the client switcher and an "Add
        store" button on their next request. Their current store remains
        unchanged. The parent inherits this client's paid status, so new
        sub-stores skip the payment screen.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          type="button"
          on:click={() => (confirmOpen = false)}
          disabled={enabling}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          type="button"
          on:click={confirmEnable}
          disabled={enabling}
          class="btn-bratrax btn-primary btn-compact"
        >
          {enabling ? "Enabling…" : "Enable multi-store"}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* stripe / company / account / last active / source / users / signed up / overflow */
  .client-row {
    display: grid;
    grid-template-columns: 4px 1fr 125px 170px 150px 100px 140px 56px;
    align-items: center;
  }
</style>
