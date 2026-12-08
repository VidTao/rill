import { describe, expect, it } from "vitest";
import { lastActiveColor, lastActiveLabel } from "./activity";

const now = Date.parse("2026-12-08T12:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;

describe("lastActiveLabel", () => {
  it.each([
    [null, "never"],
    ["not a date", "never"],
    [ago(2 * MIN), "just now"],
    [ago(35 * MIN), "35m ago"],
    [ago(5 * 60 * MIN), "5h ago"],
    [ago(DAY + MIN), "yesterday"],
    [ago(12 * DAY), "12 days ago"],
    [ago(95 * DAY), "3 months ago"],
  ])("%s → %s", (iso, want) => {
    expect(lastActiveLabel(iso, now)).toBe(want);
  });
});

describe("lastActiveColor", () => {
  it("is acid within a week, headline up to 30 days, tomato after or never", () => {
    expect(lastActiveColor(ago(6 * DAY), now)).toBe("var(--color-acid-text)");
    expect(lastActiveColor(ago(8 * DAY), now)).toBe(
      "var(--bratrax-text-headline)",
    );
    expect(lastActiveColor(ago(31 * DAY), now)).toBe("var(--bratrax-tomato)");
    expect(lastActiveColor(null, now)).toBe("var(--bratrax-tomato)");
  });
});
