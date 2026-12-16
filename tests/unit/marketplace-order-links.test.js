import { describe, expect, it } from "vitest";
import { buildMarketplaceOrderUrl, buildMarketplaceOrderUrlForSource } from "../../src/marketplace-order-links.js";

describe("marketplace order links", () => {
  it("links Etsy orders to the sold orders page", () => {
    expect(buildMarketplaceOrderUrl("4285764666", "etsy")).toBe("https://www.etsy.com/your/orders/sold?ref=seller-platform-mcnav&order_id=4285764666");
    expect(buildMarketplaceOrderUrl("#4285764666")).toBe("https://www.etsy.com/your/orders/sold?ref=seller-platform-mcnav&order_id=4285764666");
  });

  it("links Amazon orders to Seller Central", () => {
    expect(buildMarketplaceOrderUrl("113-1234567-7654321", "Amazon")).toBe("https://sellercentral.amazon.com/orders-v3/order/113-1234567-7654321");
    expect(buildMarketplaceOrderUrl("113-1234567-7654321")).toBe("https://sellercentral.amazon.com/orders-v3/order/113-1234567-7654321");
  });

  it("reads the marketplace from nested sources", () => {
    expect(buildMarketplaceOrderUrlForSource({ orderNumber: "113-1234567-7654321", source: { marketplace: "amazon" } })).toContain("sellercentral");
  });

  it("returns nothing for missing or malformed numbers", () => {
    expect(buildMarketplaceOrderUrl("")).toBe("");
    expect(buildMarketplaceOrderUrl("abc", "etsy")).toBe("");
    expect(buildMarketplaceOrderUrl("12345", "amazon")).toBe("");
    expect(buildMarketplaceOrderUrl("12345", "shopify")).toBe("");
  });
});
