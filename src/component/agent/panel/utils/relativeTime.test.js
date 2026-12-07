import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./relativeTime";

const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();
const MINUTE = 60 * 1000;

describe("formatRelativeTime", () => {
  it.each([
    [NOW - 20 * 1000, "刚刚"],
    [NOW - 5 * MINUTE, "5 分钟前"],
    [NOW - 3 * 60 * MINUTE, "3 小时前"],
    [NOW - 2 * 24 * 60 * MINUTE, "2 天前"],
    [new Date(2026, 9, 1).getTime(), "10/1"],
    [new Date(2025, 2, 4).getTime(), "2025/3/4"]
  ])("formats %s as %s", (timestamp, expected) => {
    expect(formatRelativeTime(timestamp, NOW)).toBe(expected);
  });

  it("returns an empty string for missing timestamps", () => {
    expect(formatRelativeTime(0, NOW)).toBe("");
    expect(formatRelativeTime(undefined, NOW)).toBe("");
  });
});
