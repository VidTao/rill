<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/stores";
  import {
    getAccount,
    updateAccount,
    getTeam,
    inviteMember,
    updateRole,
    removeMember,
    revokeInvitation,
    getBilling,
    createBillingCheckout,
    getAISettings,
    updateAISettings,
    deleteAISettings,
    updateAIModel,
    getMCPSettings,
    regenerateMCPToken,
    deleteMCPToken,
    listMCPConnections,
    revokeMCPConnection,
    getSlackSettings,
    createSlackInstallLink,
    disconnectSlack,
    createSlackLinkCode,
    createCommunityChannel,
    unlinkSlackChannel,
  } from "$lib/bratrax/settings/api";
  import type {
    AccountInfo,
    AISettings,
    BillingSummary,
    MCPConnection,
    MCPSettings,
    InviteScope,
    PendingInvite,
    Role,
    SlackLinkCode,
    SlackSettings,
    TeamData,
    TeamMember,
  } from "$lib/bratrax/settings/types";
  import {
    isShopifyEmbedded,
    navigateTopLevel,
    reserveTopLevelTab,
  } from "$lib/bratrax/shopify-embed";
  import { bratraxIsDemo, bratraxUser } from "$lib/bratrax/auth-store";
  import BrandDomainsEditor from "$lib/bratrax/BrandDomainsEditor.svelte";
  import OrderExclusionsEditor from "$lib/bratrax/OrderExclusionsEditor.svelte";

  type TabId = "account" | "team" | "billing" | "ai" | "mcp" | "slack";

  const TABS: { id: TabId; label: string }[] = [
    { id: "account", label: "Account" },
    { id: "team", label: "Team" },
    { id: "billing", label: "Billing" },
    { id: "ai", label: "AI" },
    { id: "mcp", label: "MCP" },
    { id: "slack", label: "Slack" },
  ];

  const INVITE_ROLE_OPTIONS: ("admin" | "viewer")[] = ["admin", "viewer"];
  const INVITE_SCOPE_OPTIONS: { value: InviteScope; label: string }[] = [
    { value: "account", label: "All stores" },
    { value: "store", label: "This store only" },
  ];

  // ---------------------------------------------------------------------------
  // Common timezones (curated list; full pytz catalog is overkill for D2C clients)
  // ---------------------------------------------------------------------------
  const TIMEZONES = [
    "UTC",
    "America/Los_Angeles",
    "America/Denver",
    "America/Chicago",
    "America/New_York",
    "America/Toronto",
    "America/Mexico_City",
    "America/Sao_Paulo",
    "Europe/London",
    "Europe/Dublin",
    "Europe/Lisbon",
    "Europe/Madrid",
    "Europe/Paris",
    "Europe/Berlin",
    "Europe/Amsterdam",
    "Europe/Stockholm",
    "Europe/Warsaw",
    "Europe/Athens",
    "Europe/Istanbul",
    "Africa/Cairo",
    "Africa/Johannesburg",
    "Asia/Dubai",
    "Asia/Kolkata",
    "Asia/Singapore",
    "Asia/Hong_Kong",
    "Asia/Shanghai",
    "Asia/Tokyo",
    "Asia/Seoul",
    "Australia/Sydney",
    "Pacific/Auckland",
  ];

  // activeTab is now URL-driven: /settings/account → "account" etc. The
  // [tab]/+page.ts load() validates the segment, so the fallback to "account"
  // here is purely defensive (TS narrowing — params.tab is `string | undefined`).
  $: activeTab = (($page.params.tab as TabId) ?? "account") as TabId;

  // The shared demo workspace has no team to manage: its viewers are demo
  // visitors and directory members, and the API answers only with the caller.
  $: hideTeam = $bratraxIsDemo && $bratraxUser?.role !== "super_admin";
  $: visibleTabs = TABS.filter((t) => !(t.id === "team" && hideTeam));
  $: if (hideTeam && activeTab === "team") {
    void goto("/settings/account", { replaceState: true });
  }
  let topError = "";

  // ----- Account state -------------------------------------------------------
  let account: AccountInfo | null = null;
  let accountForm = { company_name: "", email: "", timezone: "UTC" };
  let accountSaving = false;
  let accountSavedMessage = "";

  // ----- Team state ----------------------------------------------------------
  let team: TeamData = { members: [], pending: [] };
  let inviteOpen = false;
  let inviteEmail = "";
  let inviteName = "";
  let inviteRole: "admin" | "viewer" = "viewer";
  let inviteSaving = false;
  let inviteResultUrl = "";
  let inviteResultExpiresAt = "";
  let inviteResultEmail = "";
  let inviteCopied = false;
  // Multi-store accounts: an invite gives every store or just this one (the
  // only two shapes access can take). Offered only to someone who has them all.
  let inviteScope: InviteScope = "account";
  let inviteResultScope: InviteScope = "store";
  // Set when the invitee already had one store of this account: they were
  // given the rest directly, so there is no link to send.
  let inviteGranted = false;
  $: accountScopeAvailable = !!team.account_scope_available;

  let confirmRemoveOpen = false;
  let confirmTarget: TeamMember | null = null;

  // ----- Billing state -------------------------------------------------------
  let billing: BillingSummary | null = null;
  let billingError = "";

  // Upgrade (reactivation) flow. Mirrors the onboarding paywall in
  // routes/onboard/payment: Lemon Squeezy can't render inside the Shopify
  // admin iframe, so embedded callers get a tab of their own and this page
  // polls until the webhook has reactivated the workspace.
  const embedded = isShopifyEmbedded();
  const UPGRADE_POLL_INTERVAL_MS = 2000;
  // Same budgets as the paywall. Outside the iframe LS has already redirected
  // back and we only wait on the webhook; embedded, polling starts as checkout
  // opens, so the clock has to cover the merchant actually paying.
  const UPGRADE_POLL_MAX_ATTEMPTS = embedded ? 900 : 15; // ~30min vs ~30s
  let upgradeBusy = false;
  let upgradeError = "";
  // Set when the popup was blocked, so we can offer a plain link instead.
  let upgradeManualUrl = "";
  let upgradeConfirming = false;
  let upgradeTimedOut = false;
  let upgradePoll: ReturnType<typeof setInterval> | null = null;

  // ----- AI state ------------------------------------------------------------
  let ai: AISettings | null = null;
  let aiError = "";
  let aiSavedMessage = "";
  let aiKeyInput = "";
  let aiSaving = false;
  let aiRemoving = false;
  let aiConfirmRemoveOpen = false;
  let aiModelSaving = false;
  $: aiCurrentModel = ai?.models.find(
    (m) => m.id === (ai?.model ?? ai?.default_model),
  );

  // ----- MCP state -----------------------------------------------------------
  let mcp: MCPSettings | null = null;
  let mcpError = "";
  let mcpStatusMessage = "";
  let mcpRegenerating = false;
  let mcpDeleting = false;
  let mcpConfigCopied = false;
  let mcpTokenCopied = false;
  let mcpUrlCopied = false;
  let mcpConfirmRegenerateOpen = false;
  let mcpConfirmRemoveOpen = false;
  // AI assistants connected by OAuth. null = not loaded or unavailable, in
  // which case the section is simply not shown.
  let mcpConnections: MCPConnection[] | null = null;
  let mcpRevokingGrant = "";

  // ----- Slack state ---------------------------------------------------------
  let slack: SlackSettings | null = null;
  let slackError = "";
  let slackStatusMessage = "";
  let slackConnecting = false;
  let slackDisconnectingTeam = "";
  let slackConfirmDisconnectTeam: string | null = null;
  let slackConnectAsCommunity = false;
  let slackChannelCreating = false;
  let slackCodeGenerating = false;
  let slackLinkCode: SlackLinkCode | null = null;
  let slackUnlinkingChannel = "";

  // ---------------------------------------------------------------------------
  // Permission helpers (mirror server rules)
  // ---------------------------------------------------------------------------
  $: isAdminOrSuper =
    account?.role === "super_admin" || account?.role === "admin";
  $: selfId = team.members.find((m) => m.email === account?.email)?.id ?? null;

  function canEditMember(m: TeamMember): boolean {
    if (!isAdminOrSuper) return false;
    if (m.role === "super_admin") return false;
    if (m.id === selfId) return false;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Loaders
  // ---------------------------------------------------------------------------
  async function loadAccount() {
    accountSavedMessage = "";
    try {
      account = await getAccount();
      accountForm = {
        company_name: account.company_name,
        email: account.email,
        timezone: account.timezone,
      };
    } catch (e: any) {
      topError = e.message ?? "Failed to load account";
    }
  }

  async function loadTeam() {
    try {
      team = await getTeam();
    } catch (e: any) {
      topError = e.message ?? "Failed to load team";
    }
  }

  async function loadBilling() {
    billingError = "";
    try {
      billing = await getBilling();
    } catch (e: any) {
      billingError = e.message ?? "Failed to load billing";
    }
  }

  function stopUpgradePoll() {
    if (upgradePoll) {
      clearInterval(upgradePoll);
      upgradePoll = null;
    }
  }

  function pollUntilReactivated() {
    stopUpgradePoll();
    upgradeConfirming = true;
    upgradeTimedOut = false;
    let attempts = 0;
    upgradePoll = setInterval(async () => {
      attempts++;
      try {
        const b = await getBilling();
        if (!b.can_resubscribe) {
          billing = b;
          stopUpgradePoll();
          upgradeConfirming = false;
          upgradeManualUrl = "";
          return;
        }
      } catch {
        // Transient — keep polling. Real failures fall through to timeout.
      }
      if (attempts >= UPGRADE_POLL_MAX_ATTEMPTS) {
        stopUpgradePoll();
        upgradeConfirming = false;
        upgradeTimedOut = true;
      }
    }, UPGRADE_POLL_INTERVAL_MS);
  }

  async function startUpgrade() {
    if (!billing) return;
    upgradeError = "";
    upgradeManualUrl = "";
    upgradeTimedOut = false;

    // Shopify-billed: their plan page is the only checkout App Store
    // requirement 1.2.1 allows, and it lives inside the Shopify admin, so it
    // replaces the top-level window. Called synchronously on purpose — the
    // top-level navigation needs the click's user activation, which an await
    // would lose, and the URL is already in the billing payload.
    if (billing.billing_provider === "shopify") {
      if (billing.manage_url) navigateTopLevel(billing.manage_url);
      return;
    }

    upgradeBusy = true;
    // Reserve the tab NOW, while the click's popup grant is still live; it
    // does not survive the await below.
    const tab = embedded ? reserveTopLevelTab() : null;
    try {
      const { checkout_url } = await createBillingCheckout(embedded);
      if (!embedded) {
        // LS redirects back to /settings/billing?checkout=return on success.
        window.location.href = checkout_url;
        return;
      }
      if (tab?.ok) {
        tab.navigate(checkout_url);
      } else {
        upgradeManualUrl = checkout_url;
      }
      pollUntilReactivated();
    } catch (e) {
      tab?.close();
      upgradeError = e instanceof Error ? e.message : String(e);
    } finally {
      upgradeBusy = false;
    }
  }

  async function loadAI() {
    aiError = "";
    try {
      ai = await getAISettings();
    } catch (e: any) {
      aiError = e.message ?? "Failed to load AI settings";
    }
  }

  async function saveAIKey() {
    const key = aiKeyInput.trim();
    if (!key) return;
    aiSaving = true;
    aiError = "";
    aiSavedMessage = "";
    try {
      ai = await updateAISettings(key);
      aiKeyInput = "";
      aiSavedMessage = "Saved and verified with Anthropic";
    } catch (e: any) {
      aiError = e.message ?? "Failed to save key";
    } finally {
      aiSaving = false;
    }
  }

  function requestRemoveAIKey() {
    aiConfirmRemoveOpen = true;
  }

  async function confirmRemoveAIKey() {
    aiRemoving = true;
    aiError = "";
    aiSavedMessage = "";
    try {
      ai = await deleteAISettings();
      aiSavedMessage = "Key removed";
    } catch (e: any) {
      aiError = e.message ?? "Failed to remove key";
    } finally {
      aiRemoving = false;
      aiConfirmRemoveOpen = false;
    }
  }

  async function saveAIModel(id: string) {
    if (!ai || id === (ai.model ?? ai.default_model)) return;
    aiModelSaving = true;
    aiError = "";
    aiSavedMessage = "";
    try {
      // The default is stored as null so the client follows future default changes.
      ai = await updateAIModel(id === ai.default_model ? null : id);
      const label = ai.models.find((m) => m.id === id)?.label ?? id;
      aiSavedMessage = `Chat now uses ${label}`;
    } catch (e: any) {
      aiError = e.message ?? "Failed to change model";
      // Put the dropdown back on the model that's actually saved.
      ai = ai;
    } finally {
      aiModelSaving = false;
    }
  }

  // ---------- MCP -----------------------------------------------------------
  async function loadMCP() {
    mcpError = "";
    try {
      mcp = await getMCPSettings();
    } catch (e: any) {
      mcpError = e.message ?? "Failed to load MCP settings";
    }
    try {
      mcpConnections = await listMCPConnections();
    } catch {
      mcpConnections = null;
    }
  }

  async function disconnectMCPConnection(grantId: string) {
    mcpRevokingGrant = grantId;
    mcpError = "";
    mcpStatusMessage = "";
    try {
      await revokeMCPConnection(grantId);
      mcpConnections = (mcpConnections ?? []).filter((c) => c.grant_id !== grantId);
      mcpStatusMessage = "Disconnected. That assistant can no longer read your data.";
    } catch (e: any) {
      mcpError = e.message ?? "Failed to disconnect";
    } finally {
      mcpRevokingGrant = "";
    }
  }

  function requestRegenerateMCP() {
    mcpConfirmRegenerateOpen = true;
  }

  async function confirmRegenerateMCP() {
    mcpRegenerating = true;
    mcpError = "";
    mcpStatusMessage = "";
    try {
      mcp = await regenerateMCPToken();
      mcpStatusMessage = "New token generated. Old token is no longer valid.";
    } catch (e: any) {
      mcpError = e.message ?? "Failed to regenerate token";
    } finally {
      mcpRegenerating = false;
      mcpConfirmRegenerateOpen = false;
    }
  }

  function requestRemoveMCP() {
    mcpConfirmRemoveOpen = true;
  }

  async function confirmRemoveMCP() {
    mcpDeleting = true;
    mcpError = "";
    mcpStatusMessage = "";
    try {
      mcp = await deleteMCPToken();
      mcpStatusMessage = "Token revoked";
    } catch (e: any) {
      mcpError = e.message ?? "Failed to revoke token";
    } finally {
      mcpDeleting = false;
      mcpConfirmRemoveOpen = false;
    }
  }

  async function copyMCPConfig() {
    if (!mcp?.claude_desktop_config) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(mcp.claude_desktop_config, null, 2),
      );
      mcpConfigCopied = true;
      setTimeout(() => (mcpConfigCopied = false), 2000);
    } catch {
      // ignore
    }
  }

  async function copyMCPUrl() {
    if (!mcp?.mcp_url) return;
    try {
      await navigator.clipboard.writeText(mcp.mcp_url);
      mcpUrlCopied = true;
      setTimeout(() => (mcpUrlCopied = false), 2000);
    } catch {
      // Clipboard can be blocked (iframe, permissions); the field is selectable.
    }
  }

  async function copyMCPToken() {
    if (!mcp?.token) return;
    try {
      await navigator.clipboard.writeText(mcp.token);
      mcpTokenCopied = true;
      setTimeout(() => (mcpTokenCopied = false), 2000);
    } catch {
      // ignore
    }
  }

  // ---------- Slack -----------------------------------------------------------
  async function loadSlack() {
    slackError = "";
    try {
      slack = await getSlackSettings();
    } catch (e: any) {
      slackError = e.message ?? "Failed to load Slack settings";
    }
  }

  async function connectSlack() {
    slackConnecting = true;
    slackError = "";
    slackStatusMessage = "";
    try {
      const link = await createSlackInstallLink(slackConnectAsCommunity);
      // Slack's consent screen finishes with a redirect back to this tab
      // (?connected=1), so navigating the current tab is the smoothest flow —
      // but open in a new tab so an aborted install doesn't lose the app.
      window.open(link.install_url, "_blank", "noopener");
      slackStatusMessage =
        "Continue in the Slack tab that just opened, then come back here and refresh.";
    } catch (e: any) {
      slackError = e.message ?? "Failed to start the Slack install";
    } finally {
      slackConnecting = false;
    }
  }

  async function confirmDisconnectSlack() {
    if (!slackConfirmDisconnectTeam) return;
    slackDisconnectingTeam = slackConfirmDisconnectTeam;
    slackError = "";
    slackStatusMessage = "";
    try {
      await disconnectSlack(slackConfirmDisconnectTeam);
      slackStatusMessage = "Workspace disconnected";
      await loadSlack();
    } catch (e: any) {
      slackError = e.message ?? "Failed to disconnect workspace";
    } finally {
      slackDisconnectingTeam = "";
      slackConfirmDisconnectTeam = null;
    }
  }

  async function createChannel() {
    slackChannelCreating = true;
    slackError = "";
    slackStatusMessage = "";
    try {
      const result = await createCommunityChannel();
      if (result.already_linked) {
        slackStatusMessage = `Already linked to #${result.channel_name} in ${result.team_name ?? "the community workspace"}.`;
      } else {
        const invited = result.invited?.length
          ? ` Invited: ${result.invited.join(", ")}.`
          : "";
        const missing = result.not_in_workspace?.length
          ? ` Not in the workspace yet (invite them to Slack first): ${result.not_in_workspace.join(", ")}.`
          : "";
        slackStatusMessage = `Created and linked #${result.channel_name} in ${result.team_name ?? "the community workspace"}.${invited}${missing}`;
      }
      await loadSlack();
    } catch (e: any) {
      slackError = e.message ?? "Failed to create the channel";
    } finally {
      slackChannelCreating = false;
    }
  }

  async function generateLinkCode() {
    slackCodeGenerating = true;
    slackError = "";
    try {
      slackLinkCode = await createSlackLinkCode();
    } catch (e: any) {
      slackError = e.message ?? "Failed to generate a link code";
    } finally {
      slackCodeGenerating = false;
    }
  }

  async function unlinkChannel(teamId: string, channelId: string) {
    slackUnlinkingChannel = channelId;
    slackError = "";
    try {
      await unlinkSlackChannel(teamId, channelId);
      slackStatusMessage = "Channel unlinked";
      await loadSlack();
    } catch (e: any) {
      slackError = e.message ?? "Failed to unlink channel";
    } finally {
      slackUnlinkingChannel = "";
    }
  }

  // ---------------------------------------------------------------------------
  // Account actions
  // ---------------------------------------------------------------------------
  async function saveAccount() {
    if (!account) return;
    accountSaving = true;
    accountSavedMessage = "";
    topError = "";
    try {
      const payload: Record<string, string> = {};
      if (accountForm.company_name !== account.company_name)
        payload.company_name = accountForm.company_name.trim();
      if (accountForm.email !== account.email)
        payload.email = accountForm.email.trim().toLowerCase();
      if (accountForm.timezone !== account.timezone)
        payload.timezone = accountForm.timezone;

      if (Object.keys(payload).length === 0) {
        accountSavedMessage = "No changes";
        return;
      }
      account = await updateAccount(payload);
      accountForm = {
        company_name: account.company_name,
        email: account.email,
        timezone: account.timezone,
      };
      accountSavedMessage = "Saved";
    } catch (e: any) {
      topError = e.message ?? "Save failed";
    } finally {
      accountSaving = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Team actions
  // ---------------------------------------------------------------------------
  function openInvite() {
    inviteEmail = "";
    inviteName = "";
    inviteRole = "viewer";
    inviteResultUrl = "";
    inviteResultEmail = "";
    inviteResultExpiresAt = "";
    inviteCopied = false;
    inviteScope = "account";
    inviteGranted = false;
    inviteOpen = true;
  }

  async function submitInvite() {
    if (!inviteEmail.includes("@")) return;
    inviteSaving = true;
    topError = "";
    try {
      const result = await inviteMember(
        inviteEmail.trim().toLowerCase(),
        inviteRole,
        inviteName.trim(),
        accountScopeAvailable ? inviteScope : undefined,
      );
      inviteResultEmail = result.email;
      inviteResultScope = result.scope ?? "store";
      if (result.granted) {
        inviteGranted = true;
      } else {
        inviteResultUrl = result.accept_url ?? "";
        inviteResultExpiresAt = result.expires_at ?? "";
      }
      await loadTeam();
    } catch (e: any) {
      topError = e.message ?? "Invite failed";
    } finally {
      inviteSaving = false;
    }
  }

  async function copyInviteUrl() {
    try {
      await navigator.clipboard.writeText(inviteResultUrl);
      inviteCopied = true;
      setTimeout(() => (inviteCopied = false), 2000);
    } catch {
      // ignore
    }
  }

  async function copyPendingUrl(p: PendingInvite) {
    try {
      await navigator.clipboard.writeText(p.accept_url);
    } catch {
      // ignore
    }
  }

  async function changeMemberRole(m: TeamMember, newRole: "admin" | "viewer") {
    if (m.role === newRole) return;
    topError = "";
    try {
      await updateRole(m.id, newRole);
      await loadTeam();
    } catch (e: any) {
      topError = e.message ?? "Role update failed";
    }
  }

  function onRoleChange(m: TeamMember, e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    if (v === "admin" || v === "viewer") changeMemberRole(m, v);
  }

  function selectAllOnClick(e: MouseEvent) {
    (e.currentTarget as HTMLInputElement).select();
  }

  function requestRemove(m: TeamMember) {
    confirmTarget = m;
    confirmRemoveOpen = true;
  }

  async function confirmRemove() {
    if (!confirmTarget) return;
    topError = "";
    try {
      await removeMember(confirmTarget.id);
      confirmRemoveOpen = false;
      confirmTarget = null;
      await loadTeam();
    } catch (e: any) {
      topError = e.message ?? "Remove failed";
    }
  }

  async function revokePending(p: PendingInvite) {
    topError = "";
    try {
      await revokeInvitation(p.token);
      await loadTeam();
    } catch (e: any) {
      topError = e.message ?? "Revoke failed";
    }
  }

  // ---------------------------------------------------------------------------
  function formatDate(iso: string | null): string {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleDateString();
    } catch {
      return iso;
    }
  }

  function formatPrice(cents: number, currency: string): string {
    return `$${(cents / 100).toFixed(2)} ${currency}`;
  }

  // Paint the billing status pill red whenever the subscription isn't doing
  // its job — never started, lapsed, cancelled, or stuck on a failed payment —
  // so it can't be mistaken for ACTIVE at a glance. Both cancel spellings, in
  // case the LS API ever returns the US form alongside the UK one it uses.
  const ALERT_STATUSES = new Set([
    "inactive",
    "expired",
    "cancelled",
    "canceled",
    "past_due",
    "unpaid",
    "paused",
  ]);

  function isAlertStatus(status: string | undefined | null): boolean {
    return ALERT_STATUSES.has((status ?? "").toLowerCase());
  }

  function roleLabel(r: Role): string {
    if (r === "super_admin") return "OWNER";
    if (r === "admin") return "ADMIN";
    return "VIEWER";
  }

  function initialsOf(name: string, email: string): string {
    const src = (name || email || "").trim();
    if (!src) return "?";
    const parts = src.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  }

  // ---------------------------------------------------------------------------
  // Tab is URL-driven now (see the reactive activeTab declaration above).
  // The dropdown links to /settings/<tab> directly; in-page tab clicks
  // navigate via goto() so the URL stays in sync.
  onMount(async () => {
    // Back from the Upgrade button's Lemon Squeezy checkout. The webhook that
    // reactivates the workspace can land a moment after the redirect, so poll
    // rather than trust the first read. Scrub the marker so a refresh doesn't
    // replay the confirmation.
    const checkoutReturn =
      new URLSearchParams(window.location.search).get("checkout") === "return";
    if (checkoutReturn) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    }

    await Promise.all([
      loadAccount(),
      loadTeam(),
      loadBilling(),
      loadAI(),
      loadMCP(),
      loadSlack(),
    ]);

    if (checkoutReturn && billing?.can_resubscribe) pollUntilReactivated();
  });

  onDestroy(stopUpgradePoll);
</script>

<div
  class="flex h-full w-full items-start justify-center overflow-y-auto bg-bratrax-bg py-12"
>
  <div
    class="relative w-full max-w-3xl border border-bratrax-border bg-bratrax-surface p-8"
  >
    <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-acid"></div>

    <div class="mb-6">
      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
      >
        SETTINGS
      </div>
      <h1 class="text-2xl font-black text-bratrax-text-headline">
        Manage your workspace
      </h1>
      <p class="mt-2 text-sm font-light text-bratrax-text-body">
        Team, billing, and account preferences.
      </p>
    </div>

    {#if topError}
      <div
        class="mb-4 border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
      >
        {topError}
      </div>
    {/if}

    <!-- Tab strip -->
    <div class="mb-6 flex items-center gap-1 border-b border-bratrax-border">
      {#each visibleTabs as tab}
        <button
          type="button"
          class="border-b-2 px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors {activeTab ===
          tab.id
            ? 'border-bratrax-acid text-bratrax-acid'
            : 'border-transparent text-bratrax-text-muted hover:text-bratrax-text-body'}"
          on:click={() => goto(`/settings/${tab.id}`)}
        >
          {tab.label}
        </button>
      {/each}
    </div>

    <!-- Account tab -->
    {#if activeTab === "account"}
      {#if account}
        <div class="flex flex-col gap-4">
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Company name
            </label>
            <input
              type="text"
              bind:value={accountForm.company_name}
              disabled={!isAdminOrSuper}
              class="w-full border border-bratrax-border bg-bratrax-surface px-4 py-3 text-sm text-bratrax-text-body placeholder-bratrax-text-muted/50 focus:border-bratrax-acid focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Your email
            </label>
            <input
              type="email"
              bind:value={accountForm.email}
              class="w-full border border-bratrax-border bg-bratrax-surface px-4 py-3 text-sm text-bratrax-text-body placeholder-bratrax-text-muted/50 focus:border-bratrax-acid focus:outline-none"
            />
          </div>
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Timezone
            </label>
            <select
              bind:value={accountForm.timezone}
              disabled={!isAdminOrSuper}
              class="w-full border border-bratrax-border bg-bratrax-surface px-4 py-3 text-sm text-bratrax-text-body focus:border-bratrax-acid focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              {#each TIMEZONES as tz}
                <option value={tz}>{tz}</option>
              {/each}
            </select>
          </div>

          <div class="mt-2 flex items-center gap-3">
            <button
              type="button"
              on:click={saveAccount}
              disabled={accountSaving}
              class="bg-bratrax-acid px-6 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[1.5px] text-bratrax-bg transition-all hover:opacity-90 hover:-translate-y-px disabled:opacity-50"
            >
              {accountSaving ? "Saving…" : "Save changes"}
            </button>
            {#if accountSavedMessage}
              <span class="font-mono text-xs text-bratrax-text-muted"
                >{accountSavedMessage}</span
              >
            {/if}
          </div>
        </div>
      {:else}
        <p class="font-mono text-xs text-bratrax-text-muted">Loading…</p>
      {/if}

      <!-- Brand domains: extra domains the merchant owns, so their own
           advertorial / bridge pages are not credited as a Referral. Same
           shared editor the Custom / Other install modal embeds, so both
           write through PUT /bratrax/settings/brand-domains. -->
      <div class="mt-8 border-t border-bratrax-border pt-6">
        <h2
          class="mb-3 font-mono text-[11px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
        >
          Your other domains
        </h2>
        <BrandDomainsEditor embedded={true} />
      </div>

      <!-- Excluded order tags: for a store selling DTC and wholesale through
           one storefront. Sits beside brand domains because both are merchant
           declarations the compiler cannot infer, and both save through a
           background compile+deploy. -->
      <div class="mt-8 border-t border-bratrax-border pt-6">
        <h2
          class="mb-3 font-mono text-[11px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
        >
          Exclude orders by tag
        </h2>
        <OrderExclusionsEditor embedded={true} />
      </div>
    {/if}

    <!-- Team tab -->
    {#if activeTab === "team"}
      <div class="flex items-baseline justify-between">
        <h2
          class="font-mono text-[11px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
        >
          Members ({team.members.length})
        </h2>
        {#if isAdminOrSuper}
          <button
            type="button"
            on:click={openInvite}
            class="bg-bratrax-acid px-4 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90"
          >
            Invite teammate
          </button>
        {/if}
      </div>

      <ul class="mt-3 flex flex-col gap-2">
        {#each team.members as m (m.id)}
          <li
            class="flex items-center gap-3 border border-bratrax-border bg-bratrax-bg px-4 py-3"
          >
            <div
              class="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-bratrax-acid/15 font-mono text-xs font-bold uppercase tracking-wider text-bratrax-acid"
            >
              {initialsOf(m.name, m.email)}
            </div>
            <div class="min-w-0 flex-1">
              <div
                class="truncate font-mono text-xs font-bold text-bratrax-text-headline"
              >
                {m.name || m.email}
              </div>
              <div
                class="truncate font-mono text-[10px] text-bratrax-text-muted"
              >
                {m.email}
              </div>
            </div>

            {#if m.role === "super_admin"}
              <span class="bratrax-status-pill">
                {roleLabel(m.role)}
              </span>
            {:else if canEditMember(m)}
              <select
                value={m.role}
                on:change={(e) => onRoleChange(m, e)}
                class="border border-bratrax-border bg-bratrax-surface px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-bratrax-text-body focus:border-bratrax-acid focus:outline-none"
              >
                <option value="admin">ADMIN</option>
                <option value="viewer">VIEWER</option>
              </select>
            {:else}
              <span
                class="border border-bratrax-border bg-bratrax-surface px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-bratrax-text-muted"
              >
                {roleLabel(m.role)}
              </span>
            {/if}

            {#if canEditMember(m)}
              <button
                type="button"
                on:click={() => requestRemove(m)}
                class="btn-bratrax btn-destructive btn-compact"
              >
                Remove
              </button>
            {/if}
          </li>
        {/each}
      </ul>

      {#if team.pending.length > 0}
        <h2
          class="mt-6 font-mono text-[11px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
        >
          Pending invitations ({team.pending.length})
        </h2>
        <ul class="mt-3 flex flex-col gap-2">
          {#each team.pending as p (p.token)}
            <li
              class="flex items-center gap-3 border border-bratrax-border bg-bratrax-bg px-4 py-3"
            >
              <div class="min-w-0 flex-1">
                <div
                  class="truncate font-mono text-xs font-bold text-bratrax-text-headline"
                >
                  {p.email}
                </div>
                <div
                  class="truncate font-mono text-[10px] text-bratrax-text-muted"
                >
                  {roleLabel(p.role)}{p.scope === "account"
                    ? " · all stores"
                    : ""} · expires {formatDate(p.expires_at)}
                </div>
              </div>
              <button
                type="button"
                on:click={() => copyPendingUrl(p)}
                class="btn-bratrax btn-neutral btn-compact"
              >
                Copy link
              </button>
              {#if isAdminOrSuper}
                <button
                  type="button"
                  on:click={() => revokePending(p)}
                  class="btn-bratrax btn-destructive btn-compact"
                >
                  Revoke
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/if}

    <!-- Billing tab -->
    {#if activeTab === "billing"}
      {#if billingError}
        <div
          class="border border-bratrax-border bg-bratrax-bg px-4 py-6 text-center font-mono text-xs text-bratrax-text-muted"
        >
          {billingError}
        </div>
      {:else if billing}
        <div class="flex flex-col gap-4">
          <div class="border border-bratrax-border bg-bratrax-bg p-4">
            <div class="flex items-baseline justify-between">
              <div>
                <div
                  class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
                >
                  Current plan
                </div>
                <div class="mt-1 text-xl font-black text-bratrax-text-headline">
                  {billing.plan}
                  <span
                    class="font-mono text-sm font-normal text-bratrax-text-muted"
                    >— {formatPrice(
                      billing.price_cents,
                      billing.currency,
                    )}/{billing.interval}</span
                  >
                </div>
              </div>
              <span
                class="bratrax-status-pill"
                class:bratrax-status-pill--danger={isAlertStatus(
                  billing.status,
                )}
              >
                {billing.status}
              </span>
            </div>
            {#if billing.current_period_end}
              <p
                class="mt-2 font-mono text-[11px] uppercase tracking-wider text-bratrax-text-muted"
              >
                Expires {formatDate(billing.current_period_end)}
              </p>
            {/if}
            {#if billing.billed_through}
              <p
                class="mt-2 font-mono text-[11px] uppercase tracking-wider text-bratrax-text-muted"
              >
                Covers all your stores · billed through {billing.billed_through}
              </p>
            {/if}
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <!--
                Upgrade: the self-serve way back for a workspace whose
                subscription has lapsed, so it leads as the primary CTA.
                Shopify-billed workspaces go to Shopify's plan page instead of
                Lemon Squeezy (App Store requirement 1.2.1). If they uninstalled
                the app there is no plan page to link to, and reconnecting
                Shopify — which reinstalls the app — is the way back to it.
              -->
              {#if billing.can_resubscribe}
                {#if billing.shopify_reconnect_required}
                  <a href="/connectors" class="btn-bratrax btn-primary btn-compact">
                    Reconnect Shopify
                  </a>
                {:else}
                  <button
                    type="button"
                    on:click={startUpgrade}
                    disabled={upgradeBusy || upgradeConfirming}
                    class="btn-bratrax btn-primary btn-compact"
                  >
                    {upgradeBusy ? "Opening checkout…" : "Upgrade"}
                  </button>
                {/if}
              {/if}
              <!--
                Shopify-billed workspaces must be sent to Shopify's hosted plan
                page, not the Lemon Squeezy portal: no LS customer record exists
                for them, so join.bratrax.com/billing is a dead end — which is
                why the link is hidden while their plan page is unavailable.
                That page is also what satisfies App Store requirement 1.2.3 —
                merchants must be able to change plan without contacting support.
              -->
              {#if billing.billing_provider !== "shopify" || billing.manage_url}
                <a
                  href={billing.manage_url ?? "https://join.bratrax.com/billing"}
                  target="_blank"
                  rel="noopener"
                  class="btn-bratrax btn-ghost btn-compact"
                >
                  Manage Subscription
                </a>
              {/if}
              {#if billing.billing_provider === "shopify"}
                <span
                  class="font-mono text-[11px] uppercase tracking-wider text-bratrax-text-muted"
                >
                  Billed by Shopify
                </span>
              {/if}
            </div>
            {#if upgradeConfirming}
              <p
                class="mt-3 font-mono text-[11px] uppercase tracking-wider text-bratrax-text-muted"
              >
                {embedded
                  ? "Complete payment in the new tab — this page updates on its own."
                  : "Payment received — activating your subscription…"}
              </p>
            {/if}
            {#if upgradeManualUrl}
              <p class="mt-2 font-mono text-xs text-bratrax-text-muted">
                Your browser blocked the checkout window.
                <a
                  href={upgradeManualUrl}
                  target="_blank"
                  rel="noopener"
                  class="underline">Open checkout</a
                >
              </p>
            {/if}
            {#if upgradeTimedOut}
              <p class="mt-3 font-mono text-xs text-bratrax-text-muted">
                We haven't seen the payment yet. If you completed checkout,
                refresh this page in a minute.
              </p>
            {/if}
            {#if upgradeError}
              <div
                class="mt-3 border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
              >
                {upgradeError}
              </div>
            {/if}
          </div>
        </div>
      {:else}
        <p class="font-mono text-xs text-bratrax-text-muted">Loading…</p>
      {/if}
    {/if}

    <!-- AI tab -->
    {#if activeTab === "ai"}
      {#if aiError && !ai}
        <div
          class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
        >
          {aiError}
        </div>
      {:else if ai}
        <div class="flex flex-col gap-4">
          <div>
            <h2 class="text-lg font-black text-bratrax-text-headline">
              Anthropic API key
            </h2>
            <p class="mt-2 text-sm font-light text-bratrax-text-body">
              Bratrax routes Claude chat through your own Anthropic account.
              Paste an API key from
              <a
                href="https://console.anthropic.com/settings/keys"
                target="_blank"
                rel="noopener"
                class="text-bratrax-acid hover:underline"
                >console.anthropic.com</a
              >. We verify it works before saving.
            </p>
          </div>

          {#if ai.key_set}
            <div class="border border-bratrax-border bg-bratrax-bg p-4">
              <div
                class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
              >
                Current key
              </div>
              <div class="mt-2 flex items-center justify-between gap-3">
                <span
                  class="font-mono text-sm text-bratrax-text-headline truncate"
                >
                  {ai.key_preview}
                </span>
                <span class="bratrax-status-pill flex-shrink-0"> Active </span>
              </div>
              <div class="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  on:click={requestRemoveAIKey}
                  disabled={aiRemoving}
                  class="btn-bratrax btn-destructive btn-compact"
                >
                  {aiRemoving ? "Removing…" : "Remove key"}
                </button>
              </div>
            </div>
          {:else}
            <div class="border border-bratrax-border bg-bratrax-bg p-4">
              <div
                class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
              >
                Status
              </div>
              <p class="mt-2 font-mono text-xs text-bratrax-text-muted">
                No key configured. Claude chat is disabled until you add one.
              </p>
            </div>
          {/if}

          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              {ai.key_set ? "Replace key" : "Add key"}
            </label>
            <div class="flex items-center gap-2">
              <input
                type="password"
                bind:value={aiKeyInput}
                placeholder="sk-ant-..."
                autocomplete="off"
                spellcheck="false"
                class="w-full border border-bratrax-border bg-bratrax-surface px-3 py-2 font-mono text-xs text-bratrax-text-body placeholder-bratrax-text-muted/50 focus:border-bratrax-acid focus:outline-none"
              />
              <button
                type="button"
                on:click={saveAIKey}
                disabled={aiSaving || !aiKeyInput.trim()}
                class="flex-shrink-0 bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90 disabled:opacity-50"
              >
                {aiSaving ? "Verifying…" : "Save"}
              </button>
            </div>
            <p class="mt-2 font-mono text-[10px] text-bratrax-text-muted">
              We send a single test request to Anthropic to confirm the key
              works before saving.
            </p>
          </div>

          {#if !ai.demo_ai}
            <div>
              <label
                for="ai-model"
                class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
              >
                Chat model
              </label>
              <select
                id="ai-model"
                value={ai.model ?? ai.default_model}
                on:change={(e) => saveAIModel(e.currentTarget.value)}
                disabled={!isAdminOrSuper || aiModelSaving}
                class="w-full border border-bratrax-border bg-bratrax-surface px-4 py-3 text-sm text-bratrax-text-body focus:border-bratrax-acid focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              >
                {#each ai.models as m (m.id)}
                  <option value={m.id}>
                    {m.label}{m.id === ai.default_model ? " (default)" : ""}
                  </option>
                {/each}
              </select>
              <p class="mt-2 font-mono text-[10px] text-bratrax-text-muted">
                {#if aiModelSaving}
                  Checking the model with Anthropic…
                {:else}
                  {aiCurrentModel?.description ?? ""}
                  Usage is billed to your Anthropic key.{#if !isAdminOrSuper}
                    Only admins can change the model.{/if}
                {/if}
              </p>
            </div>
          {/if}

          {#if aiError}
            <div
              class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
            >
              {aiError}
            </div>
          {/if}
          {#if aiSavedMessage}
            <div
              class="border border-bratrax-acid/30 bg-bratrax-acid/10 px-3 py-2 font-mono text-xs text-bratrax-acid"
            >
              {aiSavedMessage}
            </div>
          {/if}
        </div>
      {:else}
        <p class="font-mono text-xs text-bratrax-text-muted">Loading…</p>
      {/if}
    {/if}

    <!-- MCP tab -->
    {#if activeTab === "mcp"}
      {#if mcpError && !mcp}
        <div
          class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
        >
          {mcpError}
        </div>
      {:else if mcp}
        <div class="flex flex-col gap-4">
          <!-- The Claude connector (OAuth) is the default path; the token
               below is only for config-file clients that can't sign in. -->
          <div>
            <h2 class="text-lg font-black text-bratrax-text-headline">
              Connect Claude
            </h2>
            <p class="mt-2 text-sm font-light text-bratrax-text-body">
              Add Bratrax as a connector in Claude and ask about your data in
              plain English. Claude reads your metrics and dashboards, draws
              charts, and uses your business notes. No token or config file
              needed: you sign in to Bratrax, approve, and you're sent straight
              back to Claude.
            </p>
          </div>

          <div class="border border-bratrax-border bg-bratrax-bg p-4">
            <ol class="flex flex-col gap-3 text-sm font-light text-bratrax-text-body">
              <li class="flex gap-3">
                <span class="font-mono text-xs font-bold text-bratrax-acid">1</span>
                <div class="min-w-0 flex-1">
                  In Claude, open the connectors directory, choose
                  <span class="font-semibold text-bratrax-text-headline">Bratrax</span>,
                  then <span class="font-semibold text-bratrax-text-headline">Connect</span>.
                  If Bratrax isn't listed for your account yet, choose
                  <span class="font-semibold text-bratrax-text-headline">Add custom connector</span>
                  and paste this URL:
                  <div class="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      readonly
                      value={mcp.mcp_url}
                      class="w-full border border-bratrax-border bg-bratrax-surface px-3 py-2 font-mono text-xs text-bratrax-text-body focus:border-bratrax-acid focus:outline-none"
                      on:click={selectAllOnClick}
                    />
                    <button
                      type="button"
                      on:click={copyMCPUrl}
                      class="flex-shrink-0 border border-bratrax-border bg-bratrax-surface px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-body hover:border-bratrax-text-muted hover:bg-bratrax-hover"
                    >
                      {mcpUrlCopied ? "Copied!" : "Copy"}
                    </button>
                  </div>
                </div>
              </li>
              <li class="flex gap-3">
                <span class="font-mono text-xs font-bold text-bratrax-acid">2</span>
                <div class="min-w-0 flex-1">
                  Sign in to Bratrax and approve. If you run several stores,
                  pick the one Claude should see. Then turn Bratrax on in a
                  chat from the tools menu, and ask away.
                </div>
              </li>
            </ol>
            <div class="mt-4 flex flex-wrap items-center gap-3">
              <!-- Served by the Go proxy, not the SPA: a plain new-tab link. -->
              <a
                href="https://bratrax.com/integrations/claude#connect"
                target="_blank"
                rel="noopener"
                class="btn-bratrax btn-primary btn-compact"
              >
                Step-by-step guide ↗
              </a>
              <p class="font-mono text-[10px] text-bratrax-text-muted">
                Needs a Claude plan that supports connectors.
              </p>
            </div>
          </div>

          {#if mcpConnections}
            <div>
              <h2 class="text-lg font-black text-bratrax-text-headline">
                Connected AI assistants
              </h2>
              <p class="mt-2 text-sm font-light text-bratrax-text-body">
                Assistants such as Claude and ChatGPT that were connected by
                signing in to Bratrax. Disconnecting takes effect immediately.
              </p>
              {#if mcpConnections.length === 0}
                <p class="mt-3 font-mono text-xs text-bratrax-text-muted">
                  No assistants connected yet. Once you approve Claude, it
                  shows up here.
                </p>
              {:else}
                <div class="mt-3 flex flex-col gap-2">
                  {#each mcpConnections as conn (conn.grant_id)}
                    <div
                      class="flex items-center justify-between gap-3 border border-bratrax-border bg-bratrax-bg p-3"
                    >
                      <div class="min-w-0">
                        <div class="text-sm font-semibold text-bratrax-text-headline">
                          {conn.client_name}
                        </div>
                        <div class="font-mono text-[11px] text-bratrax-text-muted">
                          {conn.user_email}{conn.last_used_at
                            ? ` · last used ${formatDate(conn.last_used_at)}`
                            : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        on:click={() => disconnectMCPConnection(conn.grant_id)}
                        disabled={mcpRevokingGrant === conn.grant_id}
                        class="btn-bratrax btn-destructive btn-compact flex-shrink-0"
                      >
                        {mcpRevokingGrant === conn.grant_id ? "Disconnecting…" : "Disconnect"}
                      </button>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}

          <!-- Legacy token flow: kept for config-file clients. Open by
               default only for workspaces that already have a token. -->
          <details
            open={mcp.token_set}
            class="group border border-bratrax-border bg-bratrax-bg"
          >
            <summary
              class="cursor-pointer select-none px-4 py-3 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted hover:text-bratrax-text-body"
            >
              Advanced: connect with a token
            </summary>
            <div class="flex flex-col gap-4 border-t border-bratrax-border p-4">
              <p class="text-sm font-light text-bratrax-text-body">
                Only for MCP clients that can't use the connector above, such
                as a hand-edited
                <code class="font-mono text-[11px] text-bratrax-acid"
                  >claude_desktop_config.json</code
                >. The token authenticates as your workspace. On macOS the
                config file lives at
                <code class="font-mono text-[11px] text-bratrax-text-body"
                  >~/Library/Application Support/Claude/claude_desktop_config.json</code
                >; restart Claude Desktop after pasting.
              </p>
              {#if mcp.token_set && mcp.claude_desktop_config}
                <!-- Status row + revoke button -->
                <div class="border border-bratrax-border bg-bratrax-bg p-4">
                  <div class="flex items-baseline justify-between">
                    <div>
                      <div
                        class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
                      >
                        Token status
                      </div>
                      <div
                        class="mt-1 font-mono text-sm text-bratrax-text-headline"
                      >
                        Active{mcp.created_at
                          ? ` · created ${formatDate(mcp.created_at)}`
                          : ""}
                      </div>
                    </div>
                    <span class="bratrax-status-pill flex-shrink-0">
                      Connected
                    </span>
                  </div>
                  <div class="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      on:click={requestRegenerateMCP}
                      disabled={mcpRegenerating}
                      class="btn-bratrax btn-neutral btn-compact"
                    >
                      {mcpRegenerating ? "Regenerating…" : "Regenerate token"}
                    </button>
                    <button
                      type="button"
                      on:click={requestRemoveMCP}
                      disabled={mcpDeleting}
                      class="btn-bratrax btn-destructive btn-compact"
                    >
                      {mcpDeleting ? "Revoking…" : "Revoke"}
                    </button>
                  </div>
                </div>

                <!-- Token (separately copyable) -->
                <div>
                  <label
                    class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
                  >
                    Token
                  </label>
                  <div class="flex items-center gap-2">
                    <input
                      type="text"
                      readonly
                      value={mcp.token}
                      class="w-full border border-bratrax-border bg-bratrax-bg px-3 py-2 font-mono text-xs text-bratrax-text-body focus:border-bratrax-acid focus:outline-none"
                      on:click={selectAllOnClick}
                    />
                    <button
                      type="button"
                      on:click={copyMCPToken}
                      class="flex-shrink-0 border border-bratrax-border bg-bratrax-surface px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-body hover:border-bratrax-text-muted hover:bg-bratrax-hover"
                    >
                      {mcpTokenCopied ? "Copied!" : "Copy"}
                    </button>
                  </div>
                </div>

                <!-- Full config JSON (the canonical paste-into-Claude-Desktop blob) -->
                <div>
                  <label
                    class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
                  >
                    claude_desktop_config.json
                  </label>
                  <pre
                    class="border border-bratrax-border bg-bratrax-bg px-3 py-3 font-mono text-[11px] leading-relaxed text-bratrax-text-body overflow-x-auto">{JSON.stringify(
                      mcp.claude_desktop_config,
                      null,
                      2,
                    )}</pre>
                  <div class="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      on:click={copyMCPConfig}
                      class="bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90"
                    >
                      {mcpConfigCopied ? "Copied!" : "Copy config"}
                    </button>
                    <p class="font-mono text-[10px] text-bratrax-text-muted">
                      Anyone with this token can query your Bratrax data — keep it
                      private.
                    </p>
                  </div>
                </div>
              {:else}
                <div class="border border-bratrax-border bg-bratrax-bg p-4">
                  <div
                    class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
                  >
                    Status
                  </div>
                  <p class="mt-2 font-mono text-xs text-bratrax-text-muted">
                    No token yet. You only need one for a config-file setup.
                  </p>
                  <div class="mt-3">
                    <button
                      type="button"
                      on:click={requestRegenerateMCP}
                      disabled={mcpRegenerating}
                      class="btn-bratrax btn-neutral btn-compact"
                    >
                      {mcpRegenerating ? "Generating…" : "Generate token"}
                    </button>
                  </div>
                </div>
              {/if}
            </div>
          </details>

          {#if mcpError}
            <div
              class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
            >
              {mcpError}
            </div>
          {/if}
          {#if mcpStatusMessage}
            <div
              class="border border-bratrax-acid/30 bg-bratrax-acid/10 px-3 py-2 font-mono text-xs text-bratrax-acid"
            >
              {mcpStatusMessage}
            </div>
          {/if}
        </div>
      {:else}
        <p class="font-mono text-xs text-bratrax-text-muted">Loading…</p>
      {/if}
    {/if}

    <!-- Slack tab -->
    {#if activeTab === "slack"}
      {#if slackError && !slack}
        <div
          class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
        >
          {slackError}
        </div>
      {:else if slack}
        <div class="flex flex-col gap-4">
          <div>
            <h2 class="text-lg font-black text-bratrax-text-headline">
              @bratrax in Slack
            </h2>
            <p class="mt-2 text-sm font-light text-bratrax-text-body">
              Install the <span class="font-mono text-[12px] text-bratrax-acid"
                >@bratrax</span
              >
              assistant into your Slack workspace and ask your data anything — "what
              was my spend today?", "top campaigns by ROAS this week", "chart revenue
              by channel" — without opening the app. Mention it in a channel or message
              it directly; answers include numbers, tables, charts, and a link into
              the matching dashboard.
            </p>
            <p class="mt-2 font-mono text-[10px] text-bratrax-text-muted">
              Anyone in the connected workspace can ask questions, and answers
              use this account's data — connect it to a workspace your whole
              team should trust with these numbers. Uses your Anthropic key from
              the AI tab when set.
            </p>
          </div>

          {#if slack.workspaces.length > 0}
            <div class="border border-bratrax-border bg-bratrax-bg p-4">
              <div
                class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
              >
                Connected workspaces
              </div>
              <div class="mt-2 flex flex-col gap-2">
                {#each slack.workspaces as ws (ws.team_id)}
                  <div
                    class="flex items-center justify-between gap-3 border-b border-bratrax-border/50 pb-2 last:border-b-0 last:pb-0"
                  >
                    <div class="min-w-0">
                      <div
                        class="font-mono text-sm text-bratrax-text-headline truncate"
                      >
                        {ws.team_name || ws.team_id}
                      </div>
                      <div
                        class="font-mono text-[10px] text-bratrax-text-muted"
                      >
                        {#if ws.installed_at}connected {formatDate(
                            ws.installed_at,
                          )}{/if}
                        {#if ws.installed_by_email}&nbsp;by {ws.installed_by_email}{/if}
                      </div>
                    </div>
                    <div class="flex flex-shrink-0 items-center gap-2">
                      <span class="bratrax-status-pill"
                        >{ws.is_hub ? "Community" : "Connected"}</span
                      >
                      <button
                        type="button"
                        on:click={() =>
                          (slackConfirmDisconnectTeam = ws.team_id)}
                        disabled={slackDisconnectingTeam === ws.team_id}
                        class="btn-bratrax btn-destructive btn-compact"
                      >
                        {slackDisconnectingTeam === ws.team_id
                          ? "Disconnecting…"
                          : "Disconnect"}
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {:else}
            <div class="border border-bratrax-border bg-bratrax-bg p-4">
              <div
                class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-text-muted"
              >
                Status
              </div>
              <p class="mt-2 font-mono text-xs text-bratrax-text-muted">
                No Slack workspace connected yet.
              </p>
            </div>
          {/if}

          {#if slack.community_available}
            <div class="border border-bratrax-border bg-bratrax-bg p-4">
              <div
                class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
              >
                Community workspace{slack.community_team_name
                  ? ` · ${slack.community_team_name}`
                  : ""}
              </div>
              <p class="mt-2 text-sm font-light text-bratrax-text-body">
                Get a private channel in the shared
                {slack.community_team_name ?? "community"} Slack workspace, linked
                to this account. Anyone in that channel gets answers about
                <em>your</em> data; your teammates who are already workspace members
                are invited automatically. DMs to @bratrax there work too — it recognizes
                you by your Bratrax email.
              </p>

              {#if slack.channels.length > 0}
                <div class="mt-3 flex flex-col gap-2">
                  {#each slack.channels as ch (ch.team_id + ch.channel_id)}
                    <div
                      class="flex items-center justify-between gap-3 border-b border-bratrax-border/50 pb-2 last:border-b-0 last:pb-0"
                    >
                      <div class="min-w-0">
                        <div
                          class="font-mono text-sm text-bratrax-text-headline truncate"
                        >
                          #{ch.channel_name || ch.channel_id}
                        </div>
                        <div
                          class="font-mono text-[10px] text-bratrax-text-muted"
                        >
                          {ch.team_name ?? ch.team_id}
                          {#if ch.created_at}&nbsp;· linked {formatDate(
                              ch.created_at,
                            )}{/if}
                        </div>
                      </div>
                      <div class="flex flex-shrink-0 items-center gap-2">
                        <span class="bratrax-status-pill">Linked</span>
                        <button
                          type="button"
                          on:click={() =>
                            unlinkChannel(ch.team_id, ch.channel_id)}
                          disabled={slackUnlinkingChannel === ch.channel_id}
                          class="btn-bratrax btn-destructive btn-compact"
                        >
                          {slackUnlinkingChannel === ch.channel_id
                            ? "Unlinking…"
                            : "Unlink"}
                        </button>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}

              <div class="mt-3 flex flex-wrap items-center gap-2">
                {#if slack.channels.length === 0}
                  <button
                    type="button"
                    on:click={createChannel}
                    disabled={slackChannelCreating || !isAdminOrSuper}
                    class="bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90 disabled:opacity-50"
                  >
                    {slackChannelCreating
                      ? "Creating…"
                      : `Create #${slack.suggested_channel_name}`}
                  </button>
                {/if}
                <button
                  type="button"
                  on:click={generateLinkCode}
                  disabled={slackCodeGenerating || !isAdminOrSuper}
                  class="btn-bratrax btn-neutral btn-compact"
                >
                  {slackCodeGenerating
                    ? "Generating…"
                    : "Link an existing channel"}
                </button>
              </div>

              {#if slackLinkCode}
                <div
                  class="mt-3 border border-bratrax-acid/30 bg-bratrax-acid/10 p-3"
                >
                  <p class="font-mono text-xs text-bratrax-text-body">
                    Post this in the channel you want to link (expires in
                    {slackLinkCode.expires_in_minutes} min):
                  </p>
                  <code
                    class="mt-2 block font-mono text-sm font-bold text-bratrax-acid"
                    >@bratrax connect {slackLinkCode.code}</code
                  >
                </div>
              {/if}
            </div>
          {/if}

          <div>
            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                on:click={connectSlack}
                disabled={slackConnecting ||
                  !slack.configured ||
                  !isAdminOrSuper}
                class="bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90 disabled:opacity-50"
              >
                {slackConnecting
                  ? "Preparing…"
                  : slack.workspaces.length > 0
                    ? "Connect another workspace"
                    : "Connect Slack"}
              </button>
              {#if slack.can_install_community}
                <label
                  class="flex cursor-pointer items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-bratrax-text-muted"
                >
                  <input
                    type="checkbox"
                    bind:checked={slackConnectAsCommunity}
                  />
                  Community workspace (multi-client hub)
                </label>
              {/if}
            </div>
            {#if !slack.configured}
              <p class="mt-2 font-mono text-[10px] text-bratrax-text-muted">
                The Slack app isn't configured on this server yet.
              </p>
            {/if}
          </div>

          {#if slackError}
            <div
              class="border border-bratrax-tomato/30 bg-bratrax-tomato/10 px-3 py-2 font-mono text-xs text-bratrax-tomato"
            >
              {slackError}
            </div>
          {/if}
          {#if slackStatusMessage}
            <div
              class="border border-bratrax-acid/30 bg-bratrax-acid/10 px-3 py-2 font-mono text-xs text-bratrax-acid"
            >
              {slackStatusMessage}
            </div>
          {/if}
        </div>
      {:else}
        <p class="font-mono text-xs text-bratrax-text-muted">Loading…</p>
      {/if}
    {/if}
  </div>
</div>

<!-- Invite modal -->
{#if inviteOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (inviteOpen = false)}
    on:keydown={(e) => e.key === "Escape" && (inviteOpen = false)}
    role="presentation"
  >
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-acid"></div>

      <div class="mb-2 flex items-baseline justify-between">
        <div
          class="font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-acid/70"
        >
          {inviteGranted
            ? "Access granted"
            : inviteResultUrl
              ? "Invite link"
              : "Invite teammate"}
        </div>
        <button
          on:click={() => (inviteOpen = false)}
          class="font-mono text-xs uppercase tracking-wider text-bratrax-text-muted hover:text-bratrax-text-body"
        >
          Close
        </button>
      </div>

      {#if inviteGranted}
        <h2 class="text-lg font-black text-bratrax-text-headline">
          {inviteResultEmail} now has access to all stores
        </h2>
        <p class="mt-2 text-sm font-light text-bratrax-text-body">
          They already had a Bratrax login for one of your stores, so there's
          no link to send. They'll see every store in the store switcher next
          time they open Bratrax.
        </p>
        <div class="mt-6 flex items-center justify-end">
          <button
            type="button"
            on:click={() => (inviteOpen = false)}
            class="border border-bratrax-border bg-bratrax-surface px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-body hover:border-bratrax-text-muted hover:bg-bratrax-hover"
          >
            Done
          </button>
        </div>
      {:else if !inviteResultUrl}
        <h2 class="text-lg font-black text-bratrax-text-headline">
          Generate invite link
        </h2>
        <p class="mt-2 text-sm font-light text-bratrax-text-body">
          We'll create a secure link. You copy it and send it however you like.
        </p>

        <div class="mt-4 flex flex-col gap-3">
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Email
            </label>
            <input
              type="email"
              bind:value={inviteEmail}
              placeholder="teammate@company.com"
              class="w-full border border-bratrax-border bg-bratrax-bg px-3 py-2 text-sm text-bratrax-text-body placeholder-bratrax-text-muted/50 focus:border-bratrax-acid focus:outline-none"
            />
          </div>
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Name (optional)
            </label>
            <input
              type="text"
              bind:value={inviteName}
              placeholder="Joe Smith"
              class="w-full border border-bratrax-border bg-bratrax-bg px-3 py-2 text-sm text-bratrax-text-body placeholder-bratrax-text-muted/50 focus:border-bratrax-acid focus:outline-none"
            />
          </div>
          <div>
            <label
              class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
            >
              Role
            </label>
            <div class="flex gap-2">
              {#each INVITE_ROLE_OPTIONS as r}
                <button
                  type="button"
                  on:click={() => (inviteRole = r)}
                  class="flex-1 border px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors {inviteRole ===
                  r
                    ? 'border-bratrax-acid bg-bratrax-acid/10 text-bratrax-acid'
                    : 'border-bratrax-border bg-bratrax-bg text-bratrax-text-muted hover:border-bratrax-text-muted'}"
                >
                  {r === "admin" ? "Admin" : "Viewer"}
                </button>
              {/each}
            </div>
          </div>
          {#if accountScopeAvailable}
            <div>
              <label
                class="mb-1.5 block font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-muted"
              >
                Access
              </label>
              <div class="flex gap-2">
                {#each INVITE_SCOPE_OPTIONS as opt}
                  <button
                    type="button"
                    on:click={() => (inviteScope = opt.value)}
                    class="flex-1 border px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors {inviteScope ===
                    opt.value
                      ? 'border-bratrax-acid bg-bratrax-acid/10 text-bratrax-acid'
                      : 'border-bratrax-border bg-bratrax-bg text-bratrax-text-muted hover:border-bratrax-text-muted'}"
                  >
                    {opt.label}
                  </button>
                {/each}
              </div>
              <p class="mt-1.5 text-xs font-light text-bratrax-text-muted">
                {inviteScope === "account"
                  ? "Every store in this account, including stores you add later."
                  : "Only the store you're in now. A person can't be given a few stores — it's one or all."}
              </p>
            </div>
          {/if}
        </div>

        <div class="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            on:click={() => (inviteOpen = false)}
            class="border border-bratrax-border bg-bratrax-surface px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-body hover:border-bratrax-text-muted hover:bg-bratrax-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            on:click={submitInvite}
            disabled={inviteSaving || !inviteEmail.includes("@")}
            class="bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90 disabled:opacity-50"
          >
            {inviteSaving ? "Generating…" : "Generate link"}
          </button>
        </div>
      {:else}
        <h2 class="text-lg font-black text-bratrax-text-headline">
          Send this link to {inviteResultEmail}
        </h2>
        <p class="mt-2 text-sm font-light text-bratrax-text-body">
          The link expires {formatDate(inviteResultExpiresAt)}. Anyone with the
          link can sign up using this email{inviteResultScope === "account"
            ? ", and gets access to every store in this account"
            : ""}.
        </p>

        <div class="mt-4 flex items-center gap-2">
          <input
            type="text"
            readonly
            value={inviteResultUrl}
            class="w-full border border-bratrax-border bg-bratrax-bg px-3 py-2 font-mono text-xs text-bratrax-text-body focus:border-bratrax-acid focus:outline-none"
            on:click={selectAllOnClick}
          />
          <button
            type="button"
            on:click={copyInviteUrl}
            class="flex-shrink-0 bg-bratrax-acid px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-bg hover:opacity-90"
          >
            {inviteCopied ? "Copied!" : "Copy"}
          </button>
        </div>

        <div class="mt-6 flex items-center justify-end">
          <button
            type="button"
            on:click={() => (inviteOpen = false)}
            class="border border-bratrax-border bg-bratrax-surface px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-bratrax-text-body hover:border-bratrax-text-muted hover:bg-bratrax-hover"
          >
            Done
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<!-- Remove confirmation modal -->
{#if confirmRemoveOpen && confirmTarget}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (confirmRemoveOpen = false)}
    on:keydown={(e) => e.key === "Escape" && (confirmRemoveOpen = false)}
    role="presentation"
  >
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-tomato"></div>

      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-tomato/80"
      >
        Confirm remove
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Remove {confirmTarget.name || confirmTarget.email}?
      </h2>
      <p class="mt-3 text-sm font-light text-bratrax-text-body">
        They will lose access to this workspace immediately. You can re-invite
        them later if needed.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          on:click={() => (confirmRemoveOpen = false)}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          on:click={confirmRemove}
          class="btn-bratrax btn-destructive btn-compact"
        >
          Remove
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- AI key remove confirmation modal -->
{#if aiConfirmRemoveOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (aiConfirmRemoveOpen = false)}
    on:keydown={(e) => e.key === "Escape" && (aiConfirmRemoveOpen = false)}
    role="presentation"
  >
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-tomato"></div>

      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-tomato/80"
      >
        Confirm remove
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Remove your Anthropic API key?
      </h2>
      <p class="mt-3 text-sm font-light text-bratrax-text-body">
        Claude chat will be disabled for everyone in your workspace until a new
        key is added.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          on:click={() => (aiConfirmRemoveOpen = false)}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          on:click={confirmRemoveAIKey}
          class="btn-bratrax btn-destructive btn-compact"
        >
          Remove key
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- MCP regenerate confirmation modal -->
{#if mcpConfirmRegenerateOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (mcpConfirmRegenerateOpen = false)}
    on:keydown={(e) => e.key === "Escape" && (mcpConfirmRegenerateOpen = false)}
    role="presentation"
  >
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
        Confirm regenerate
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Generate a new MCP token?
      </h2>
      <p class="mt-3 text-sm font-light text-bratrax-text-body">
        The current token will stop working immediately. Any Claude Desktop
        instance still using it will fail until you paste the new config.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          on:click={() => (mcpConfirmRegenerateOpen = false)}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          on:click={confirmRegenerateMCP}
          class="btn-bratrax btn-primary btn-compact"
        >
          Regenerate
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- MCP revoke confirmation modal -->
{#if mcpConfirmRemoveOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (mcpConfirmRemoveOpen = false)}
    on:keydown={(e) => e.key === "Escape" && (mcpConfirmRemoveOpen = false)}
    role="presentation"
  >
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-tomato"></div>

      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-tomato/80"
      >
        Confirm revoke
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Revoke MCP token?
      </h2>
      <p class="mt-3 text-sm font-light text-bratrax-text-body">
        Claude Desktop instances using this token will stop working immediately.
        You can generate a new one any time.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          on:click={() => (mcpConfirmRemoveOpen = false)}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          on:click={confirmRemoveMCP}
          class="btn-bratrax btn-destructive btn-compact"
        >
          Revoke
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Slack disconnect confirmation modal -->
{#if slackConfirmDisconnectTeam}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    on:click={() => (slackConfirmDisconnectTeam = null)}
    on:keydown={(e) =>
      e.key === "Escape" && (slackConfirmDisconnectTeam = null)}
    role="presentation"
  >
    <div
      class="relative w-full max-w-md border border-bratrax-border bg-bratrax-surface p-6"
      on:click|stopPropagation
      on:keydown|stopPropagation
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="absolute left-0 right-0 top-0 h-1 bg-bratrax-tomato"></div>

      <div
        class="mb-2 font-mono text-[10px] font-bold uppercase tracking-[2px] text-bratrax-tomato/80"
      >
        Confirm disconnect
      </div>
      <h2 class="text-lg font-black text-bratrax-text-headline">
        Disconnect this Slack workspace?
      </h2>
      <p class="mt-3 text-sm font-light text-bratrax-text-body">
        @bratrax will immediately stop answering questions there. You can
        reconnect at any time from this page.
      </p>

      <div class="mt-6 flex items-center justify-end gap-2">
        <button
          on:click={() => (slackConfirmDisconnectTeam = null)}
          class="btn-bratrax btn-neutral btn-compact"
        >
          Cancel
        </button>
        <button
          on:click={confirmDisconnectSlack}
          class="btn-bratrax btn-destructive btn-compact"
        >
          Disconnect
        </button>
      </div>
    </div>
  </div>
{/if}
