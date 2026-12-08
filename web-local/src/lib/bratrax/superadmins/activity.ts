// "Last active" display for the superadmin Clients pages (/clients and
// /clients/<id>). The timestamp is when the client's own people last used the
// app; superadmin visits and @inceptly.com users never count (backend:
// superadmins.py _workspace_last_active_sql).

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function ageMs(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  return Number.isNaN(then) ? null : Math.max(0, now - then);
}

/** Short relative time: "just now", "35m ago", "5h ago", "yesterday", "12 days ago", "3 months ago", "never". */
export function lastActiveLabel(
  iso: string | null,
  now: number = Date.now(),
): string {
  const age = ageMs(iso, now);
  if (age == null) return "never";
  const mins = Math.floor(age / MINUTE_MS);
  if (mins < 5) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(age / DAY_MS);
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  return `${Math.floor(days / 30)} months ago`;
}

/** Text color by age: used within 7 days, 7–30 days, or longer / never. */
export function lastActiveColor(
  iso: string | null,
  now: number = Date.now(),
): string {
  const age = ageMs(iso, now);
  if (age == null || age > 30 * DAY_MS) return "var(--bratrax-tomato)";
  if (age > 7 * DAY_MS) return "var(--bratrax-text-headline)";
  return "var(--color-acid-text)";
}

/** Exact local timestamp for a hover title. */
export function exactTime(iso: string | null): string {
  if (!iso) return "No activity recorded";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}
