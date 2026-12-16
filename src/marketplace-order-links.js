// Builds links to an order's page on the marketplace it came from.

const ETSY_ORDER_URL = "https://www.etsy.com/your/orders/sold?ref=seller-platform-mcnav&order_id=";
const AMAZON_ORDER_URL = "https://sellercentral.amazon.com/orders-v3/order/";

const ETSY_ORDER_NUMBER = /^\d+$/;
const AMAZON_ORDER_NUMBER = /^\d{3}-\d{7}-\d{7}$/;

export function normalizeMarketplace(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function getSourceMarketplace(source) {
  return normalizeMarketplace(source?.marketplace) || normalizeMarketplace(source?.source?.marketplace);
}

export function buildMarketplaceOrderUrl(orderNumber, marketplace = "") {
  const number = orderNumber == null ? "" : String(orderNumber).trim().replace(/^#/, "");
  if (!number) {
    return "";
  }
  const market = normalizeMarketplace(marketplace);
  if (market === "amazon" || (!market && AMAZON_ORDER_NUMBER.test(number))) {
    return AMAZON_ORDER_NUMBER.test(number) ? `${AMAZON_ORDER_URL}${encodeURIComponent(number)}` : "";
  }
  if (market === "etsy" || !market) {
    return ETSY_ORDER_NUMBER.test(number) ? `${ETSY_ORDER_URL}${encodeURIComponent(number)}` : "";
  }
  return "";
}

export function buildMarketplaceOrderUrlForSource(source) {
  return buildMarketplaceOrderUrl(source?.orderNumber, getSourceMarketplace(source));
}

export function marketplaceDisplayName(marketplace, orderNumber = "") {
  const market = normalizeMarketplace(marketplace);
  if (market === "amazon" || (!market && AMAZON_ORDER_NUMBER.test(String(orderNumber || "").trim()))) {
    return "Amazon";
  }
  return "Etsy";
}
