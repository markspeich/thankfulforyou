import { describe, expect, it, vi } from "vitest";
import { createBatchUnitCounts } from "../../src/batch-unit-counts.js";

function setup() {
  const shown = {};
  const answers = [];
  const fetchCounts = vi.fn(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
  const counts = createBatchUnitCounts({ fetchCounts, onCount: (kind, units) => { shown[kind] = units; }, getAccessToken: () => "token" });
  return { shown, answers, fetchCounts, counts };
}

describe("batch unit counts", () => {
  it("shows the server's numbers, and does not ask again while they are recent", async () => {
    const { shown, answers, fetchCounts, counts } = setup();
    const first = counts.refresh({ maxAgeMs: 1000 });
    void counts.refresh({ maxAgeMs: 1000 });
    answers[0].resolve({ acrylic: 120, printed: 3 });
    await first;
    await counts.refresh({ maxAgeMs: 1000 });
    expect(shown).toEqual({ acrylic: 120, printed: 3 });
    expect(fetchCounts).toHaveBeenCalledTimes(1);
  });

  it("keeps a batch change made while an older count was loading", async () => {
    const { shown, answers, counts } = setup();
    const loading = counts.refresh();
    counts.setLocal("printed", 0);
    answers[0].resolve({ acrylic: 5, printed: 3 });
    await loading;
    expect(shown).toEqual({ acrylic: 5, printed: 0 });
  });

  it("uses only the newest count, and keeps the numbers after a failure but not after a sign-out", async () => {
    const { shown, answers, counts } = setup();
    const older = counts.refresh();
    const newer = counts.refresh();
    answers[1].resolve({ acrylic: 9, printed: 2 });
    await newer;
    answers[0].resolve({ acrylic: 5, printed: 1 });
    await older;
    expect(shown).toEqual({ acrylic: 9, printed: 2 });
    const failing = counts.refresh();
    answers[2].reject(new Error("Server unavailable."));
    await failing;
    expect(shown).toEqual({ acrylic: 9, printed: 2 });
    const late = counts.refresh();
    counts.reset();
    answers[3].resolve({ acrylic: 9, printed: 2 });
    await late;
    expect(shown).toEqual({ acrylic: 0, printed: 0 });
  });
});
