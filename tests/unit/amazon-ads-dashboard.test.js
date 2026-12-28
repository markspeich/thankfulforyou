import { describe, expect, it, vi } from "vitest";
import { createAmazonAdsDashboard as createDashboardPage, acosText, changeText, groupMarkers, weeksFor } from "../../src/amazon-ads-dashboard.js";
import { createAmazonAdsDashboard, dashboardPeriod, summarizeDashboard } from "../../api/_lib/amazon-ads-dashboard.js";
import { createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { addDays } from "../../api/_lib/amazon-ads-report.js";
import { describeChange } from "../../src/amazon-ads-controls.js";

const row = (day, campaignId = "1", values = {}) => ({ day, campaignId, campaign: `Campaign ${campaignId}`, spendCents: 100, salesCents: 200, orders: 1, clicks: 2, ...values });
const daily = (from, to, campaignId, values) => { const rows = []; for (let day = from; day <= to; day = addDays(day, 1)) rows.push(row(day, campaignId, values)); return rows; };
/** What a choice of days means at noon on a day in Chicago. */
const periodOn = (day, range = "30d", dates = {}) => dashboardPeriod({ range, ...dates, now: new Date(`${day}T18:00:00Z`) });
const summarize = (values = {}) => summarizeDashboard({ rows: daily("2026-09-29", "2026-12-27"), firstDay: "2026-09-29", lastDay: "2026-12-27", orders: [], changes: [], period: periodOn("2026-12-28"), ...values });

describe("ads dashboard numbers", () => {
  it("uses the days of the main Dashboard, and compares the ads over as many days as are in", () => {
    const orders = [{ day: "2026-12-28", subtotalCents: 700 }, { day: "2026-12-27", subtotalCents: 900 }, { day: "2026-11-28", subtotalCents: 500 }];
    const { range, today, current, before, startingLine } = summarize({ orders });
    expect({ range, today }).toEqual({ range: "30d", today: "2026-12-28" });
    // Today has sales, but no ad results yet.
    expect(current).toMatchObject({ from: "2026-11-29", to: "2026-12-28", days: 30, totalSalesCents: 1600, adDaysSalesCents: 900, ads: { from: "2026-11-29", to: "2026-12-27", days: 29, spendCents: 2900, orders: 29 } });
    expect(before).toMatchObject({ from: "2026-10-30", to: "2026-11-28", totalSalesCents: 500, ads: { from: "2026-10-30", to: "2026-11-27", days: 29, spendCents: 2900 } });
    expect(startingLine).toMatchObject({ from: "2026-11-28", to: "2026-12-27", ads: { days: 30, spendCents: 3000 } });
  });
  it("never shows missing ad results as zero", () => {
    const at = (range, dates) => summarize({ period: periodOn("2026-12-28", range, dates), orders: [{ day: "2026-12-28", subtotalCents: 700 }] });
    expect(at("today")).toMatchObject({ current: { from: "2026-12-28", to: "2026-12-28", ads: null, campaigns: {}, adDaysSalesCents: null, totalSalesCents: 700 }, before: { from: "2026-12-27", ads: null } });
    expect(at("yesterday")).toMatchObject({ current: { from: "2026-12-27", ads: { days: 1, spendCents: 100 } }, before: { from: "2026-12-26", to: "2026-12-26", ads: { spendCents: 100 } } });
    expect(at("mtd")).toMatchObject({ current: { from: "2026-12-01", ads: { days: 27 } }, before: { from: "2026-11-01", to: "2026-11-28", ads: { to: "2026-11-27", days: 27 } } });
    // Saved history starts in the middle of the year.
    expect(at("ytd")).toMatchObject({ current: { from: "2026-01-01", totalSalesCents: 700, ads: { from: "2026-09-29", days: 90 } }, before: { from: "2025-01-01", to: "2025-12-28", ads: null, totalSalesCents: null } });
    expect(at("custom", { startDate: "2026-08-01", endDate: "2026-08-31" })).toMatchObject({ current: { ads: null, totalSalesCents: 0 }, before: { from: "2026-07-01", to: "2026-07-31", ads: null } });
    expect(() => at("custom", { startDate: "2026-08-31", endDate: "2026-08-01" })).toThrow(/on or before/);
  });
  it("keeps the days before the changes fixed while the last 30 days move on", () => {
    const later = summarize({ rows: daily("2026-09-29", "2027-01-26"), lastDay: "2027-01-26", period: periodOn("2027-01-27") });
    expect(later.current).toMatchObject({ from: "2026-12-29", to: "2027-01-27" });
    expect(later.startingLine).toMatchObject({ from: "2026-11-28", to: "2026-12-27", ads: { spendCents: 3000 } });
    expect(summarize({ rows: daily("2026-12-01", "2026-12-27"), firstDay: "2026-12-01" }).startingLine.ads).toBeNull();
  });
  it("draws the weeks of the chosen days, and at least 12", () => {
    const { weeks } = summarize();
    const shown = (from, to) => { const list = weeksFor(weeks, { from, to }); return [list.length, list[0]?.from, list.at(-1)?.to]; };
    expect(weeks).toHaveLength(12);
    const many = Array.from({ length: 30 }, (_, index) => ({ from: addDays("2026-06-01", index * 7), to: addDays("2026-06-07", index * 7) }));
    expect(weeksFor(many, { from: "2026-12-28", to: "2026-12-28" })).toEqual(many.slice(-12));
    expect(weeksFor(many, { from: "2026-08-05", to: "2026-08-11" })).toEqual(many.slice(0, 11));
    expect(weeksFor(many, { from: "2026-01-01", to: "2026-12-28" })).toEqual(many);
    expect(shown("2026-01-01", "2026-02-01")).toEqual([0, undefined, undefined]);
  });
  it("draws whole weeks from Monday to Sunday, each with 28 days of ACOS", () => {
    const { weeks } = summarize({ rows: daily("2026-09-29", "2026-12-30"), lastDay: "2026-12-30" });
    expect(weeks[0]).toMatchObject({ from: "2026-10-05", to: "2026-10-11", spendCents: 700, window: null });
    expect(weeks.filter(({ window }) => window)[0]).toMatchObject({ to: "2026-11-01", window: { spendCents: 2800, salesCents: 5600 } });
    expect(weeks.at(-1)).toMatchObject({ from: "2026-12-21", to: "2026-12-27", isCounting: true });
    expect(weeks.at(-2).isCounting).toBe(false);
  });
  it("starts a new campaign's line after 28 days, keeps its newest name, and shows no spend as zero", () => {
    const { weeks, campaigns } = summarize({ rows: [...daily("2026-09-29", "2026-12-27"), ...daily("2026-11-02", "2026-11-10", "0"), row("2026-12-15", "0", { campaign: "Renamed" })] });
    expect(campaigns).toEqual([{ id: "1", name: "Campaign 1" }, { id: "0", name: "Renamed" }]);
    const at = (to) => weeks.find((week) => week.to === to).window.campaigns;
    expect(at("2026-11-22")).not.toHaveProperty("0");
    expect(at("2026-11-29")["0"]).toEqual({ spendCents: 900, salesCents: 1800 });
    expect(at("2026-12-13")["0"]).toEqual({ spendCents: 0, salesCents: 0 });
  });
  it("groups changes by their Pacific day and shortens a long day", () => {
    const change = (finishedAt) => ({ campaign: "Nurse", field: "budget", before: 500, after: 200, finishedAt });
    const { changeDays } = summarize({ changes: [change("2026-12-28T07:30:00Z"), ...Array.from({ length: 25 }, () => change("2026-12-28T16:00:00Z"))] });
    expect(changeDays.map(({ day, count, changes }) => [day, count, changes.length])).toEqual([["2026-12-27", 1, 1], ["2026-12-28", 25, 20]]);
  });
  it("ends on the last day a report covered, also when no ads ran", async () => {
    const make = (ads, synced = "2026-12-29T08:00:00Z") => createAmazonAdsDashboard({
      readCampaigns: async () => ({ rows: daily("2026-12-01", "2026-12-20"), firstDay: "2026-12-01", lastDay: "2026-12-20", updatedAt: "2026-12-28T20:00:00Z", problem: null, ...ads }),
      salesStore: { listOrders: vi.fn(async () => []), getSyncTime: async () => synced }, changeStore: { getTargetAcos: async () => 20, isConfirmer: async () => false, listApplied: async () => [] },
    }).read({ workspaceId: "w", accountId: "a", userId: "u", period: periodOn("2026-12-28") });
    expect(await make()).toMatchObject({ lastDay: "2026-12-26", salesReadUntil: null, target: { percent: 20, canSet: false } });
    expect((await make({}, "2026-12-25T08:00:00Z")).salesReadUntil).toBe("2026-12-25T08:00:00Z");
    expect(await make({ rows: [], firstDay: null, lastDay: null })).toMatchObject({ firstDay: null });
  });
});

describe("the ACOS target", () => {
  const make = (saves = true) => {
    const changeStore = { getTargetAcos: async () => 25, isConfirmer: async ({ userId }) => userId === "mark", setTargetAcos: vi.fn(async () => saves) };
    return { changeStore, set: (values) => createAmazonAdsDashboard({ changeStore }).setTarget({ workspaceId: "w", accountId: "a", userId: "mark", percent: 25, current: null, ...values }) };
  };
  it("is only set by someone who can confirm ad changes, within 1% to 100%", async () => {
    const { set, changeStore } = make();
    await expect(set({ userId: "paula" })).rejects.toMatchObject({ statusCode: 403 });
    for (const percent of [0, 101, 20.5, "20", undefined]) await expect(set({ percent })).rejects.toMatchObject({ statusCode: 422 });
    expect(changeStore.setTargetAcos).not.toHaveBeenCalled();
    expect(await set()).toEqual({ percent: 25, canSet: true });
    await set({ percent: null, current: 25 });
    expect(changeStore.setTargetAcos).toHaveBeenLastCalledWith({ workspaceId: "w", userId: "mark", accountId: "a", before: 25, after: null });
    await expect(make(false).set()).rejects.toThrow(/someone else/);
  });
  it("and the dashboard are not open to a Claude's key", async () => {
    const service = { readDashboard: vi.fn(async () => ({ firstDay: null })), setTargetAcos: vi.fn(async () => ({ percent: 5 })) };
    const call = async (auth, body) => {
      const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
      await createAmazonAdsHandler({ env: {}, resolveAuth: async () => auth, createService: () => service })({ method: "POST", headers: { host: "app.example" }, body }, res);
      return res;
    };
    const [person, agent] = [{ workspaceId: "w", userId: "mark" }, { workspaceId: "w", userId: null, agentId: "x" }];
    for (const action of ["dashboard", "setTargetAcos"]) expect((await call(agent, { action })).code).toBe(403);
    expect((await call(person, { action: "dashboard" })).body).toEqual({ dashboard: { firstDay: null } });
    await call(person, { action: "dashboard", range: "custom", startDate: "2026-12-01", endDate: "2026-12-05" });
    expect(service.readDashboard).toHaveBeenLastCalledWith({ workspaceId: "w", userId: "mark", range: "custom", startDate: "2026-12-01", endDate: "2026-12-05" });
    expect((await call(person, { action: "setTargetAcos", percent: 5, current: null })).body).toEqual({ target: { percent: 5 } });
    expect(service.setTargetAcos).toHaveBeenCalledWith({ workspaceId: "w", userId: "mark", percent: 5, current: null });
  });
});

describe("ads dashboard words", () => {
  it("never shows missing sales as 0%", () => {
    expect(acosText({ spendCents: 28526, salesCents: 70470 })).toBe("40.5%");
    expect(acosText({ spendCents: 5, salesCents: 0 })).toBe("No sales");
    expect(acosText({ spendCents: 0, salesCents: 0 })).toBe("No spend");
    expect(acosText(null)).toBe("Not saved");
  });
  it("compares periods of different lengths per day", () => {
    expect(changeText({ value: 377442, days: 30 }, { value: 175819, days: 30 })).toBe("Up 115% from $1,758.19");
    expect(changeText({ value: 9000, days: 90 }, { value: 6000, days: 30 })).toBe("Down 50% from $2.00 a day, now $1.00");
    expect(changeText({ value: 100, days: 30 }, { value: 0, days: 30 })).toBe("None before");
    expect(changeText({ value: 100, days: 30 }, { value: null, days: undefined })).toBe("");
  });
  it("joins markers that would cover each other", () => {
    const days = [{ day: "a", at: 0 }, { day: "b", at: 20 }, { day: "c", at: 60 }];
    expect(groupMarkers(days, (day) => days.find((entry) => entry.day === day).at).map((group) => group.days.length)).toEqual([2, 1]);
  });
  it("describes a change in one line", () => {
    expect(describeChange({ field: "bid", item: "nurse gifts, Phrase match", before: 88, after: 80 })).toBe("Bid, nurse gifts, Phrase match: $0.88 to $0.80");
    expect(describeChange({ field: "new_campaign", item: "", before: "NONE", after: "CREATED" })).toBe("New campaign: created, paused");
    expect(describeChange({ field: "negative", campaignId: "1", itemId: "1|EXACT|free", item: "free, Negative exact", before: "REMOVED", after: "ADDED" })).toBe("Negative keyword, free, Negative exact: blocked");
    expect(typeof createDashboardPage).toBe("function");
  });
});
