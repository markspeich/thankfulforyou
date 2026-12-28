function trimString(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function toPositiveInteger(value, fallback = 1) {
  const num = Number.parseInt(value, 10);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

export function etsyMoneyToCents(money) {
  if (money == null) return 0;
  if (typeof money === "number" && Number.isFinite(money)) {
    return Math.max(0, Math.round(money * 100));
  }
  if (typeof money === "object") {
    const amount = Number(money.amount);
    const divisor = Number(money.divisor || 100);
    if (Number.isFinite(amount) && Number.isFinite(divisor) && divisor > 0) {
      return Math.max(0, Math.round((amount / divisor) * 100));
    }
  }
  return 0;
}

export function dollarsToCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function buildSalesListingKey({ sku = "", listingId = "" } = {}) {
  const cleanSku = trimString(sku);
  if (cleanSku) return `sku:${cleanSku}`;
  const cleanListingId = trimString(listingId);
  if (cleanListingId) return `listing:${cleanListingId}`;
  return null;
}

function isoFromUnixSeconds(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function parseShipStationDate(value) {
  const raw = trimString(value);
  if (!raw) return null;
  // ShipStation v1 timestamps are ISO-like strings without offset in Pacific time
  // or with explicit Z/offset. Preserve explicit offsets; otherwise parse as UTC-safe Date.
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const parsed = Date.parse(hasZone ? raw : `${raw}Z`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

/**
 * The day of an Amazon order in Pacific time, which is also how Amazon counts ad days. ShipStation gives
 * Pacific times without an offset and parseShipStationDate keeps them as they are, so the day is in the text.
 */
export const amazonOrderDay = (orderDate) => new Date(orderDate).toISOString().slice(0, 10);

export function normalizeEtsyReceiptForSales(receipt = {}, { resolveProductionMethod = () => null } = {}) {
  const externalOrderId = trimString(receipt?.receipt_id);
  if (!externalOrderId) return null;

  const isCanceled = receipt?.was_canceled === true
    || receipt?.was_cancelled === true
    || ["canceled", "cancelled"].includes(trimString(receipt?.status).toLowerCase());
  const isPaid = receipt?.is_paid === true || receipt?.was_paid === true;
  if (!isPaid && !isCanceled) {
    return null;
  }

  const orderDate = isoFromUnixSeconds(receipt?.create_timestamp ?? receipt?.created_timestamp);
  if (!orderDate) return null;

  const transactions = Array.isArray(receipt?.transactions)
    ? receipt.transactions.filter((tx) => tx && typeof tx === "object")
    : [];

  const items = transactions.map((tx, index) => {
    const externalLineId = trimString(tx.transaction_id) || `tx-${index}`;
    const listingId = trimString(tx.listing_id) || null;
    const sku = trimString(tx.sku) || null;
    const listingKey = buildSalesListingKey({ sku, listingId });
    const quantity = toPositiveInteger(tx.quantity, 1);
    const unitPriceCents = etsyMoneyToCents(tx.price);
    const lineTotalCents = unitPriceCents * quantity;
    return {
      externalLineId,
      listingId,
      sku,
      listingKey,
      title: trimString(tx.title) || "Untitled Etsy listing",
      productionMethod: resolveProductionMethod({
        orderNumber: externalOrderId,
        listingKey,
        listingId,
        sku,
      }),
      quantity,
      unitPriceCents,
      lineTotalCents,
    };
  });

  const itemsSubtotalCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const discountCents = etsyMoneyToCents(receipt?.discount_amt);
  const explicitSubtotalCents = receipt?.subtotal != null
    ? etsyMoneyToCents(receipt.subtotal)
    : receipt?.total_price != null
      ? Math.max(0, etsyMoneyToCents(receipt.total_price) - discountCents)
      : Math.max(0, itemsSubtotalCents - discountCents);

  const shippingCents = etsyMoneyToCents(receipt?.total_shipping_cost);
  const taxCents = etsyMoneyToCents(receipt?.total_tax_cost) + etsyMoneyToCents(receipt?.total_vat_cost);
  const grandTotalCents = receipt?.grandtotal != null
    ? etsyMoneyToCents(receipt.grandtotal)
    : explicitSubtotalCents + shippingCents + taxCents;

  const statusRaw = trimString(receipt?.status).toLowerCase();
  const isRefunded = !isCanceled && (
    statusRaw === "refunded"
    || (Array.isArray(receipt?.refunds) && receipt.refunds.length > 0 && grandTotalCents === 0)
  );
  const refundsArrayCents = Array.isArray(receipt?.refunds)
    ? receipt.refunds.reduce((sum, refund) => sum + etsyMoneyToCents(refund?.amount), 0)
    : 0;
  const refundedCents = isCanceled
    ? Math.max(refundsArrayCents, explicitSubtotalCents)
    : refundsArrayCents;

  const status = isCanceled
    ? "canceled"
    : isRefunded
      ? "refunded"
      : receipt?.is_shipped === true || receipt?.was_shipped === true
        ? "shipped"
        : "paid";

  const currency = trimString(receipt?.subtotal?.currency_code || receipt?.grandtotal?.currency_code) || "USD";
  const unitCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    marketplace: "etsy",
    externalOrderId,
    orderNumber: externalOrderId,
    orderDate,
    status,
    currency,
    subtotalCents: explicitSubtotalCents,
    shippingCents,
    discountCents,
    taxCents,
    grandTotalCents,
    refundedCents,
    itemCount: items.length,
    unitCount,
    items,
  };
}

export function normalizeShipStationOrderForSales(order = {}, { resolveProductionMethod = () => null } = {}) {
  const orderStatus = trimString(order?.orderStatus).toLowerCase();
  if (orderStatus === "awaiting_payment") {
    return null;
  }

  const orderNumber = trimString(order?.orderNumber) || trimString(order?.orderId);
  const externalOrderId = orderNumber || trimString(order?.orderId);
  if (!externalOrderId) return null;

  const orderDate = parseShipStationDate(order?.paymentDate || order?.orderDate || order?.createDate);
  if (!orderDate) return null;

  const rawItems = Array.isArray(order?.items)
    ? order.items.filter((item) => item && typeof item === "object")
    : [];

  let discountCents = 0;
  const items = [];
  for (let index = 0; index < rawItems.length; index += 1) {
    const item = rawItems[index];
    const quantity = toPositiveInteger(item.quantity, 1);
    const signedUnitCents = dollarsToCents(item.unitPrice);
    if (item.adjustment === true || signedUnitCents < 0) {
      if (signedUnitCents < 0) {
        discountCents += Math.abs(signedUnitCents) * quantity;
      }
      continue;
    }

    const externalLineId = trimString(item.orderItemId)
      || trimString(item.lineItemKey)
      || `line-${index}`;
    const sku = trimString(item.sku) || null;
    const listingId = trimString(item.upc) || sku || null;
    const listingKey = buildSalesListingKey({ sku, listingId });
    const unitPriceCents = Math.max(0, signedUnitCents);
    const lineTotalCents = unitPriceCents * quantity;

    items.push({
      externalLineId,
      listingId,
      sku,
      listingKey,
      title: trimString(item.name) || "Untitled Amazon item",
      productionMethod: resolveProductionMethod({
        orderNumber,
        listingKey,
        listingId,
        sku,
      }),
      quantity,
      unitPriceCents,
      lineTotalCents,
    });
  }

  // Before Dec 2026 the Amazon importer's shipment updates zeroed ShipStation's
  // order-level amounts, while each item kept its own tax and shipping. When an
  // order-level amount is 0, fall back to the item amounts.
  const itemAmountCents = (field) => rawItems
    .filter((item) => item.adjustment !== true)
    .reduce((sum, item) => sum + Math.max(0, dollarsToCents(item?.[field])), 0);
  const orderShippingCents = Math.max(0, dollarsToCents(order?.shippingAmount));
  const shippingCents = orderShippingCents > 0 ? orderShippingCents : itemAmountCents("shippingAmount");
  const orderTaxCents = Math.max(0, dollarsToCents(order?.taxAmount));
  const taxCents = orderTaxCents > 0 ? orderTaxCents : itemAmountCents("taxAmount");
  const itemsGrossCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const reportedTotalCents = Math.max(
    0,
    dollarsToCents(order?.orderTotal),
    dollarsToCents(order?.amountPaid),
  );
  const grandTotalCents = reportedTotalCents > 0
    ? reportedTotalCents
    : Math.max(0, itemsGrossCents - discountCents) + shippingCents + taxCents;
  const subtotalCents = itemsGrossCents > 0
    ? Math.max(0, itemsGrossCents - discountCents)
    : Math.max(0, grandTotalCents - shippingCents - taxCents);

  const isCanceled = orderStatus === "cancelled" || orderStatus === "canceled";
  const status = isCanceled
    ? "canceled"
    : orderStatus === "shipped"
      ? "shipped"
      : "paid";
  const refundedCents = isCanceled ? subtotalCents : 0;
  const unitCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    marketplace: "amazon",
    externalOrderId,
    orderNumber,
    orderDate,
    status,
    currency: "USD",
    subtotalCents,
    shippingCents,
    discountCents,
    taxCents,
    grandTotalCents,
    refundedCents,
    itemCount: items.length,
    unitCount,
    items,
  };
}
