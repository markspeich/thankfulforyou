import { describe, expect, it } from "vitest";

import {
  DEFAULT_WORKSPACE,
  NOT_FOUND_WORKSPACE,
  buildAppPath,
  readAmazonAdsPage,
  readAppRouteFromPathname,
} from "../../src/app-routes.js";

describe("app route helpers", () => {
  it("marks unknown top-level browser paths as not found", () => {
    expect(readAppRouteFromPathname("/missing-page")).toEqual({
      workspace: NOT_FOUND_WORKSPACE,
      itemId: null,
      missingPath: "/missing-page",
    });
  });

  it("keeps the root path on the default orders workspace", () => {
    expect(readAppRouteFromPathname("/")).toEqual({
      workspace: DEFAULT_WORKSPACE,
      itemId: null,
      missingPath: null,
    });
  });

  it("keeps old Amazon Ads links on Campaigns and opens the other pages by address", () => {
    const page = (path) => readAmazonAdsPage(readAppRouteFromPathname(path).itemId);
    expect(["/amazon-ads", "/amazon-ads/changes", "/amazon-ads/search-terms", "/amazon-ads/sales", "/amazon-ads/positions", "/amazon-ads/dashboard", "/amazon-ads/constructor"].map(page)).toEqual(["", "changes", "search-terms", "sales", "positions", "dashboard", ""]);
    expect(buildAppPath("amazonAds", "")).toBe("/amazon-ads");
  });

  it("builds a bookmarkable path for fixed designs", () => {
    expect(buildAppPath("fixedDesigns")).toBe("/fixed-designs");
  });
}
);
