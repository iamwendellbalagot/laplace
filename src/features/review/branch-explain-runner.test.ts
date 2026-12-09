import { describe, expect, it } from "vitest";
import { runWithConcurrency } from "./branch-explain-runner";

describe("runWithConcurrency", () => {
  it("runs every item with no more than the limit in flight", async () => {
    let active = 0;
    let peak = 0;
    const seen: number[] = [];

    await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      seen.push(item);
      active -= 1;
    });

    expect(peak).toBe(3);
    expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("resolves immediately for an empty list", async () => {
    let calls = 0;
    await runWithConcurrency([], 3, async () => {
      calls += 1;
    });
    expect(calls).toBe(0);
  });
});
