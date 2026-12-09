import { get } from "svelte/store";
import { runtime } from "@rilldata/web-common/runtime-client/runtime-store";

function host(): string {
  return get(runtime).host;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${host()}${path}`, {
    credentials: "include",
    ...init,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body.error) message = body.error;
    } catch {
      // ignore parse errors
    }
    throw new Error(message);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SuperadminMember {
  id: number;
  email: string;
  name: string;
  created_at: string | null;
}

export interface SuperadminPendingInvite {
  token: string;
  email: string;
  name: string;
  role: "super_admin";
  expires_at: string | null;
  created_at: string | null;
  accept_url: string;
}

export interface SuperadminListResponse {
  members: SuperadminMember[];
  pending: SuperadminPendingInvite[];
}

export interface SuperadminInviteResult {
  token: string;
  accept_url: string;
  expires_at: string | null;
  email: string;
  role: "super_admin";
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

export function getSuperadmins(): Promise<SuperadminListResponse> {
  return apiFetch<SuperadminListResponse>("/bratrax/superadmins");
}

export function inviteSuperadmin(
  email: string,
  name = "",
): Promise<SuperadminInviteResult> {
  return apiFetch<SuperadminInviteResult>("/bratrax/superadmins/invite", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, name }),
  });
}

export function removeSuperadmin(userId: number): Promise<{ removed: number }> {
  return apiFetch(`/bratrax/superadmins/${userId}`, { method: "DELETE" });
}

export function revokeSuperadminInvitation(
  token: string,
): Promise<{ revoked: string }> {
  return apiFetch(`/bratrax/superadmins/invitations/${token}`, {
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Customer signup invitations (kind='signup')
//
// Used when ONLY_INVITATION_LINK=true gates public signup. A super_admin
// generates a single-use link that lets the recipient set a password +
// company name and proceed through onboarding.
// ---------------------------------------------------------------------------

export interface SignupPendingInvite {
  token: string;
  email: string;
  expires_at: string | null;
  created_at: string | null;
  accept_url: string;
  invited_by_email: string | null;
  // True = real paying customer (LS checkout required); false = inceptly
  // internal team (skip payment).
  requires_payment: boolean;
  // True = multi-store invite (creates a rill_multi_clients parent + first
  // sub-store on acceptance, lets the user add more stores from the dashboard).
  // Orthogonal to requires_payment.
  is_multi_store: boolean;
}

export interface SignupInviteResult {
  token: string;
  accept_url: string;
  expires_at: string | null;
  email: string;
  requires_payment: boolean;
  is_multi_store: boolean;
}

export function listSignupInvitations(): Promise<{
  pending: SignupPendingInvite[];
}> {
  return apiFetch("/bratrax/superadmins/signup-invitations");
}

export function createSignupInvite(
  email: string,
  requiresPayment: boolean = true,
  isMultiStore: boolean = false,
): Promise<SignupInviteResult> {
  return apiFetch<SignupInviteResult>("/bratrax/superadmins/signup-invite", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      requires_payment: requiresPayment,
      is_multi_store: isMultiStore,
    }),
  });
}

export function revokeSignupInvitation(
  token: string,
): Promise<{ revoked: string }> {
  return apiFetch(`/bratrax/superadmins/signup-invitations/${token}`, {
    method: "DELETE",
  });
}

// -----------------------------------------------------------------------------
// Store signup links (rill_signup_links) — multi-use, store-locked, capped.
// Distributed via external email listings; no email is sent. Consumed publicly
// via /join/<token>.
// -----------------------------------------------------------------------------

export type StorePlatform = "shopify" | "woocommerce";

export interface StoreSignupLink {
  token: string;
  store_platform: StorePlatform;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  created_at: string | null;
  invited_by_email: string | null;
  join_url: string;
}

export interface StoreSignupLinkResult {
  token: string;
  join_url: string;
  store: StorePlatform;
  max_users: number;
  expires_at: string | null;
}

export function listStoreSignupLinks(): Promise<{
  pending: StoreSignupLink[];
}> {
  return apiFetch("/bratrax/superadmins/store-signup-links");
}

export function createStoreSignupLink(
  store: StorePlatform,
  maxUsers: number,
): Promise<StoreSignupLinkResult> {
  return apiFetch<StoreSignupLinkResult>(
    "/bratrax/superadmins/store-signup-link",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ store, max_users: maxUsers }),
    },
  );
}

export function revokeStoreSignupLink(
  token: string,
): Promise<{ revoked: string }> {
  return apiFetch(`/bratrax/superadmins/store-signup-links/${token}`, {
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Access requests — submitted from /signup's invite-only screen, reviewed by
// super_admin. Approve generates a kind='signup' invite (same shape as
// createSignupInvite); dismiss closes without generating.
// ---------------------------------------------------------------------------

export interface AccessRequest {
  id: number;
  email: string;
  created_at: string;
}

export function listAccessRequests(): Promise<{ pending: AccessRequest[] }> {
  return apiFetch("/bratrax/superadmins/access-requests");
}

export function approveAccessRequest(id: number): Promise<SignupInviteResult> {
  return apiFetch<SignupInviteResult>(
    `/bratrax/superadmins/access-requests/${id}/approve`,
    { method: "POST" },
  );
}

export function dismissAccessRequest(
  id: number,
): Promise<{ dismissed: number }> {
  return apiFetch(`/bratrax/superadmins/access-requests/${id}`, {
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Clients overview (super_admin Clients tab)
//
// Lists every rill_clients row with its multi-store status + lets a super_admin
// flip a single-store client into a multi-store parent in one click.
// ---------------------------------------------------------------------------

// The 8-state CRM taxonomy, computed server-side (see superadmins.py
// derive_status + docs/INTERNAL_CRM_REDESIGN_HANDOFF.md). The frontend reads
// one `status` string per client; precedence is resolved on the backend.
export type ClientStatus =
  | "healthy"
  | "running"
  | "waiting"
  | "needs_handoff"
  | "stuck"
  | "error"
  | "cancelled"
  | "expired";

export interface SuperadminClientRow {
  client_id: string;
  company_name: string;
  created_at: string | null;
  admin_email: string | null;
  multi_client_id: string | null;
  multi_client_display_name: string | null;
  // Per-client billing flag (legacy single-store source of truth).
  is_paid_subscriber: boolean;
  // Parent's billing flag — present only when multi_client_id is set.
  multi_client_is_paid_subscriber: boolean | null;
  // --- CRM fields (derived from rill_onboarding_state) ---------------------
  signed_up_at: string | null;
  admin_name: string | null;
  user_count: number;
  pending_invites: number;
  onboarding_step: string | null;
  step_age_hours: number | null;
  template_name: string | null;
  compile_status: string | null;
  deploy_status: string | null;
  error_message: string | null;
  subscription_status: string | null;
  shopify_embed_enabled: boolean;
  connected_platform_count: number;
  connected_platforms: string[];
  updated_at: string | null;
  // --- CRM redesign: single computed status + supporting signals -----------
  status: ClientStatus;
  status_sub_label: string | null;
  // When the client's own people last used the app. Superadmin visits and
  // @inceptly.com users never count (superadmins.py _workspace_last_active_sql).
  workspace_last_seen: string | null;
  subscription_ends_at: string | null;
  subscription_renews_at: string | null;
  // --- Active / Not active split (superadmins.py account_state) -----------
  // Active = setup finished and the client still has access.
  is_active: boolean;
  // "Paid" | "Free" when active; otherwise why not: "Setting up", "Expired",
  // "Cancelled", "Past due" or "Unpaid".
  account_label: string;
  // Set when setup failed or stalled; drives the red flag on /clients.
  setup_problem: string | null;
  // --- How they found us (server/helpers/acquisition.py list_fields) -------
  // Null when nothing is known (signed up before tracking began). Sub-stores
  // inherit their main store's value.
  acquisition_bucket: AcquisitionBucket | null;
  acquisition_label: string | null; // short: "Stores", "Organic search"
  acquisition_channel_label: string | null; // e.g. "Google", "Direct / unknown"
}

export function listAllClients(): Promise<{
  clients: SuperadminClientRow[];
}> {
  return apiFetch("/bratrax/superadmins/clients");
}

// ---------------------------------------------------------------------------
// CRM dashboard — per-client detail.
// ---------------------------------------------------------------------------

// One supported-integration descriptor from the backend connector registry.
// `id` matches the platform string in connected_platforms — the detail view
// joins each registry row against the client's actual connections.
export interface SupportedIntegration {
  id: string;
  display_name: string;
  category: "primary" | "optional";
}

export interface ClientConnection {
  platform: string;
  account_id?: string;
  account_name?: string;
  connected_at?: string;
}

export interface ClientTeamMember {
  id: number;
  email: string;
  name: string;
  role: string;
  created_at: string | null;
  // Latest of last use and last login.
  last_active_at: string | null;
  // False for superadmins and @inceptly.com users: their visits don't count
  // as the client using the app.
  counts_toward_activity: boolean;
}

export interface ClientPendingInvite {
  token: string;
  email: string;
  name: string;
  role: string;
  expires_at: string | null;
  created_at: string | null;
}

// --- How they found us (server/helpers/acquisition.py summarize) -----------

export type AcquisitionBucket =
  | "ai_connector"
  | "shopify_app_store"
  | "invite"
  | "signup_link"
  | "stores"
  | "seo_pages"
  | "organic_search"
  | "ai_assistant"
  | "paid_search"
  | "paid_social"
  | "social"
  | "email"
  | "blog"
  | "shopify_listing"
  | "campaign"
  | "referral"
  | "direct"
  | "unknown";

export type AcquisitionFlag =
  | "internal_browser"
  | "staff_user"
  | "prior_signup"
  | "script_missing"
  | "reuse_capture"
  | "inherited"
  | "backfilled";

export interface AcquisitionTouch {
  at: string | null;
  path: string;
  surface: string;
  surface_label: string;
  referrer: string | null;
  referrer_host: string | null;
  channel: string;
  channel_label: string;
  channel_detail: string | null;
  campaign: Record<string, string> | null;
  // Our own page that linked to `path` but ran no script (e.g. a cached Stores page).
  linked_from: string | null;
}

export interface AcquisitionPathStep {
  at: string | null;
  path: string;
  surface: string;
  surface_label: string;
  session_start: boolean;
  referrer_host: string | null;
  channel_label?: string;
  channel_detail?: string | null;
  // Set when this page was reached through a Stores CTA (utm_source=stores).
  cta: { campaign: string; content: string } | null;
}

export interface ClientAcquisition {
  // captured: this client's own row; inherited: a multi-store sibling's;
  // not_captured: no row (reason before_tracking | missing); unavailable: error.
  status: "captured" | "inherited" | "not_captured" | "unavailable";
  reason?: string | null;
  rules_version?: number;
  bucket?: AcquisitionBucket;
  bucket_label?: string;
  channel?: string;
  channel_label?: string;
  channel_detail?: string | null;
  entry_route?: string;
  entry_route_label?: string;
  headline?: string;
  first_touch?: AcquisitionTouch | null;
  last_touch?: AcquisitionTouch | null;
  path?: AcquisitionPathStep[];
  path_omitted?: number;
  stats?: {
    page_views: number | null;
    sessions: number | null;
    first_seen_at: string | null;
    minutes_to_signup: number | null;
    days_to_signup: number | null;
  };
  seo_surfaces?: string[];
  flags?: AcquisitionFlag[];
  signup_source?: string | null;
  inherited_from?: { client_id: string; company_name: string | null } | null;
  prior_signup?: { client_id: string; company_name: string | null } | null;
  directory_member?: {
    source: string;
    signup_page: string;
    store_url: string;
    country: string;
    created_at: string | null;
    converted_at: string | null;
  } | null;
  context?: {
    country: string | null;
    device: string | null;
    browser: string | null;
    os: string | null;
    visitor_tz: string | null;
    ga_client_id: string | null;
    captured_at: string | null;
  };
}

export interface ClientDetail {
  client_id: string;
  company_name: string;
  signed_up_at: string | null;
  updated_at: string | null;
  timezone: string | null;
  clickhouse_db: string | null;
  rill_project_id: string | null;
  shopify_embed_enabled: boolean;
  multi_client_id: string | null;
  // --- CRM redesign: single computed status + supporting signals -----------
  status: ClientStatus;
  status_sub_label: string | null;
  is_active: boolean;
  account_label: string;
  workspace_last_seen: string | null;
  subscription_ends_at: string | null;
  subscription_renews_at: string | null;
  // Backend-registered list of every supported integration; joined against
  // onboarding.connected_platforms to render the Connections card.
  supported_integrations: SupportedIntegration[];
  onboarding: {
    step: string | null;
    step_age_hours: number | null;
    template_name: string | null;
    compile_status: string | null;
    deploy_status: string | null;
    extraction_status: Record<string, unknown>;
    connected_platforms: ClientConnection[];
    stack_selections: Record<string, unknown>;
    error_message: string | null;
    updated_at: string | null;
  };
  subscription: {
    is_paid_subscriber: boolean;
    status: string | null;
    lemon_subscription_id: string | null;
    lemon_customer_id: string | null;
    ends_at: string | null;
    renews_at: string | null;
  };
  team: ClientTeamMember[];
  pending_invitations: ClientPendingInvite[];
  connected_platforms_oauth: string[];
  // rill_clients.signup_source: AI connector / Shopify App Store entry, else null.
  signup_source?: string | null;
  // How they found us; absent on an API from before it existed.
  acquisition?: ClientAcquisition;
}

export function getClientDetail(clientId: string): Promise<ClientDetail> {
  return apiFetch(
    `/bratrax/superadmins/clients/${encodeURIComponent(clientId)}`,
  );
}

export interface EnableMultiStoreResult {
  client_id: string;
  multi_client_id: string;
  linked_users: number;
}

export function enableMultiStoreForClient(
  clientId: string,
): Promise<EnableMultiStoreResult> {
  return apiFetch<EnableMultiStoreResult>(
    `/bratrax/superadmins/clients/${encodeURIComponent(clientId)}/enable-multi-store`,
    { method: "POST" },
  );
}

// ---------------------------------------------------------------------------
// Email log + sequence enrollment (Phase 4c)
// ---------------------------------------------------------------------------

export type EmailKind = "transactional" | "lifecycle";

export type EmailStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "opened"
  | "clicked"
  | "bounced"
  | "dropped"
  | "unsubscribed"
  | "spamreport"
  | "failed";

export interface EmailLogEntry {
  id: number;
  client_id: string | null;
  invitation_token: string | null;
  recipient_email: string;
  template_key: string;
  sendgrid_template_id: string | null;
  kind: EmailKind;
  sequence_id: string | null;
  enrollment_id: number | null;
  subject: string | null;
  status: EmailStatus;
  sent_at: string | null;
  delivered_at: string | null;
  first_opened_at: string | null;
  last_opened_at: string | null;
  open_count: number;
  first_clicked_at: string | null;
  click_count: number;
  bounce_reason: string | null;
  error: string | null;
  template_variables: Record<string, unknown>;
}

export interface EmailLogResponse {
  emails: EmailLogEntry[];
  limit: number;
  offset: number;
  total?: number;
}

export interface EmailLogFilters {
  kind?: EmailKind;
  sequence_id?: string;
  template_key?: string;
  status?: EmailStatus;
  recipient_search?: string;
  limit?: number;
  offset?: number;
}

export function listClientEmails(
  clientId: string,
  params: { limit?: number; offset?: number } = {},
): Promise<EmailLogResponse> {
  const qs = new URLSearchParams();
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<EmailLogResponse>(
    `/bratrax/superadmins/clients/${encodeURIComponent(clientId)}/emails${suffix}`,
  );
}

export function getEmail(emailLogId: number): Promise<EmailLogEntry> {
  return apiFetch<EmailLogEntry>(`/bratrax/superadmins/emails/${emailLogId}`);
}

export function listEmailLog(
  filters: EmailLogFilters = {},
): Promise<EmailLogResponse> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v != null && v !== "") qs.set(k, String(v));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<EmailLogResponse>(`/bratrax/superadmins/email-log${suffix}`);
}

export type EnrollmentStatus = "active" | "paused" | "completed" | "stopped";

export interface SequenceEnrollment {
  id: number;
  subject_type: "client" | "invitation";
  subject_id: string;
  sequence_id: string;
  sequence_display_name: string;
  status: EnrollmentStatus;
  stopped_reason: string | null;
  next_email_index: number;
  next_email_due_at: string | null;
  total_emails: number;
  emails_sent_count: number;
  entered_at: string | null;
  last_event_at: string | null;
  enrolled_manually_by: number | null;
}

export interface EnrollmentsResponse {
  enrollments: SequenceEnrollment[];
}

export function listClientEnrollments(
  clientId: string,
): Promise<EnrollmentsResponse> {
  return apiFetch<EnrollmentsResponse>(
    `/bratrax/superadmins/clients/${encodeURIComponent(clientId)}/enrollments`,
  );
}

export function listInvitationEnrollments(
  token: string,
): Promise<EnrollmentsResponse> {
  return apiFetch<EnrollmentsResponse>(
    `/bratrax/superadmins/invitations/${encodeURIComponent(token)}/enrollments`,
  );
}

export interface EnrollResult {
  enrollment_id: number;
  status: EnrollmentStatus;
  reset: boolean;
  forced: boolean;
}

export function enrollClient(
  clientId: string,
  sequenceId: string,
  force = false,
): Promise<EnrollResult> {
  return apiFetch<EnrollResult>(
    `/bratrax/superadmins/clients/${encodeURIComponent(clientId)}/enrollments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sequence_id: sequenceId, force }),
    },
  );
}

export type EnrollmentAction = "pause" | "resume" | "cancel" | "send_next_now";

export function patchEnrollment(
  enrollmentId: number,
  action: EnrollmentAction,
): Promise<{ enrollment: SequenceEnrollment }> {
  return apiFetch<{ enrollment: SequenceEnrollment }>(
    `/bratrax/superadmins/enrollments/${enrollmentId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    },
  );
}

export interface SequenceStep {
  index: number;
  delay_hours: number;
  template_key: string;
}

export interface SequenceMeta {
  sequence_id: string;
  display_name: string;
  subject_type: "client" | "invitation";
  allow_reentry: boolean;
  steps: SequenceStep[];
}

export function listSequences(): Promise<{ sequences: SequenceMeta[] }> {
  return apiFetch<{ sequences: SequenceMeta[] }>(
    "/bratrax/superadmins/sequences",
  );
}

// ---------------------------------------------------------------------------
// Public password-reset endpoints (Phase 2 — wired here for convenience)
// ---------------------------------------------------------------------------

export function requestPasswordReset(email: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/bratrax/auth/password-reset-request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

export function resetPassword(
  token: string,
  newPassword: string,
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/bratrax/auth/password-reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, new_password: newPassword }),
  });
}

// ---------------------------------------------------------------------------
// Attribution stats — fleet-wide Direct-channel share (Client stats tab)
// ---------------------------------------------------------------------------
// Read-only view over rill_attribution_stats, which a 4-hourly Flask job fills
// by querying each active client's cross_metrics_v1. The percentages arrive
// pre-computed and pre-sorted worst-first from the API; nulls mean "no
// attributed orders in that window" (or a failed query, see `error`) rather
// than a genuine 0%.
// ---------------------------------------------------------------------------

export interface AttributionStatRow {
  client_id: string;
  company_name: string;
  clickhouse_db: string;
  computed_at: string | null;
  attributed_orders_7d: number | null;
  direct_orders_7d: number | null;
  attributed_orders_30d: number | null;
  direct_orders_30d: number | null;
  attributed_orders_all: number | null;
  direct_orders_all: number | null;
  direct_pct_7d: number | null;
  direct_pct_30d: number | null;
  direct_pct_all: number | null;
  error: string | null;
}

export interface AttributionStatsResponse {
  stats: AttributionStatRow[];
  last_computed_at: string | null;
}

export interface AttributionRecomputeResult {
  clients_evaluated: number;
  rows_written: number;
  errors: number;
  pruned: number;
  skipped: string | null;
}

export function listAttributionStats(): Promise<AttributionStatsResponse> {
  return apiFetch<AttributionStatsResponse>(
    "/bratrax/superadmins/attribution-stats",
  );
}

export function recomputeAttributionStats(): Promise<AttributionRecomputeResult> {
  return apiFetch<AttributionRecomputeResult>(
    "/bratrax/superadmins/attribution-stats/recompute-now",
    { method: "POST" },
  );
}

// ---------------------------------------------------------------------------
// Directory members (free accounts from bratrax.com/stores): their own list,
// not customers and not quiet workspaces. GET /superadmins/members.
// ---------------------------------------------------------------------------

export interface DirectoryMember {
  user_id: number;
  email: string;
  source: string;
  /** Page type they signed up from: explore, store, emails, track, ... */
  signup_page: string;
  store_url: string;
  country: string;
  marketing_consent: boolean;
  created_at: string | null;
  last_login_at: string | null;
  /** Set once they pressed Start attribution. */
  converted_at: string | null;
  client_id: string | null;
}

export interface DirectoryMembersResponse {
  members: DirectoryMember[];
  total: number;
  limit: number;
  offset: number;
}

export function listDirectoryMembers(
  params: {
    q?: string;
    converted?: boolean;
    limit?: number;
    offset?: number;
  } = {},
): Promise<DirectoryMembersResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.converted) qs.set("converted", "1");
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<DirectoryMembersResponse>(
    `/bratrax/superadmins/members${suffix}`,
  );
}
