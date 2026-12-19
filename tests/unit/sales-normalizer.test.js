import { describe, expect, it } from "vitest";
import {
  etsyMoneyToCents,
  normalizeEtsyReceiptForSales,
  normalizeShipStationOrderForSales,
} from "../../api/_lib/sales-normalizer.js";

describe("Sales normalizer", () => {
  it("converts Etsy Money objects cleanly to cents", () => {
    expect(etsyMoneyToCents({ amount: 1850, divisor: 100, currency_code: "USD" })).toBe(1850);
    expect(etsyMoneyToCents({ amount: 185, divisor: 10 })).toBe(1850);
    expect(etsyMoneyToCents(null)).toBe(0);
  });

  it("normalizes Etsy receipts using Item Subtotal (excluding shipping and tax) and maps line items", () => {
    const normalized = normalizeEtsyReceiptForSales({
      receipt_id: 4256235085,
      create_timestamp: 1765800000,
      is_paid: true,
      is_shipped: true,
      was_canceled: false,
      subtotal: { amount: 3400, divisor: 100, currency_code: "USD" },
      discount_amt: { amount: 300, divisor: 100, currency_code: "USD" },
      total_shipping_cost: { amount: 525, divisor: 100, currency_code: "USD" },
      total_tax_cost: { amount: 280, divisor: 100, currency_code: "USD" },
      grandtotal: { amount: 4205, divisor: 100, currency_code: "USD" },
      transactions: [
        {
          transaction_id: 9001,
          listing_id: 12345,
          sku: "REEL-SKY",
          title: "Custom Name Badge Reel",
          quantity: 2,
          price: { amount: 1850, divisor: 100, currency_code: "USD" },
        },
      ],
    }, {
      resolveProductionMethod: ({ sku }) => (sku === "REEL-SKY" ? "acrylic" : null),
    });

    expect(normalized).toMatchObject({
      marketplace: "etsy",
      externalOrderId: "4256235085",
      status: "shipped",
      subtotalCents: 3400,
      shippingCents: 525,
      discountCents: 300,
      taxCents: 280,
      grandTotalCents: 4205,
      refundedCents: 0,
      itemCount: 1,
      unitCount: 2,
    });
    expect(normalized.items).toEqual([
      {
        externalLineId: "9001",
        listingId: "12345",
        sku: "REEL-SKY",
        listingKey: "sku:REEL-SKY",
        title: "Custom Name Badge Reel",
        productionMethod: "acrylic",
        quantity: 2,
        unitPriceCents: 1850,
        lineTotalCents: 3700,
      },
    ]);
  });

  it("marks canceled Etsy receipts as canceled and skips unpaid non-canceled receipts", () => {
    expect(normalizeEtsyReceiptForSales({
      receipt_id: 111,
      create_timestamp: 1765800000,
      is_paid: false,
      was_canceled: false,
    })).toBeNull();

    const canceled = normalizeEtsyReceiptForSales({
      receipt_id: 222,
      create_timestamp: 1765800000,
      is_paid: true,
      was_canceled: true,
      subtotal: { amount: 1850, divisor: 100 },
      transactions: [],
    });
    expect(canceled.status).toBe("canceled");
    expect(canceled.refundedCents).toBe(1850);
  });

  it("normalizes ShipStation v1 Amazon orders with Item Subtotal minus adjustment discounts", () => {
    expect(normalizeShipStationOrderForSales({
      orderNumber: "111-1234567-1234567",
      orderStatus: "awaiting_payment",
      orderDate: "2026-12-10T15:00:00",
    })).toBeNull();

    const normalized = normalizeShipStationOrderForSales({
      orderId: 55501,
      orderNumber: "111-1234567-1234567",
      orderStatus: "shipped",
      paymentDate: "2026-12-10T15:30:00.000Z",
      orderTotal: 39.44,
      shippingAmount: 4.99,
      taxAmount: 2.55,
      items: [
        {
          orderItemId: 8801,
          sku: "AMZ-NURSE-3D",
          name: "Nurse Stethoscope Badge Reel",
          quantity: 2,
          unitPrice: 16.95,
          adjustment: false,
        },
        {
          orderItemId: 8802,
          sku: "",
          name: "Promotion Discount",
          quantity: 1,
          unitPrice: -2.0,
          adjustment: true,
        },
      ],
    }, {
      resolveProductionMethod: ({ sku }) => (sku === "AMZ-NURSE-3D" ? "printed" : null),
    });

    expect(normalized).toMatchObject({
      marketplace: "amazon",
      externalOrderId: "111-1234567-1234567",
      orderNumber: "111-1234567-1234567",
      status: "shipped",
      subtotalCents: 3190,
      discountCents: 200,
      shippingCents: 499,
      taxCents: 255,
      grandTotalCents: 3944,
      refundedCents: 0,
      itemCount: 1,
      unitCount: 2,
    });
    expect(normalized.items[0]).toMatchObject({
      externalLineId: "8801",
      sku: "AMZ-NURSE-3D",
      listingKey: "sku:AMZ-NURSE-3D",
      productionMethod: "printed",
      quantity: 2,
      unitPriceCents: 1695,
      lineTotalCents: 3390,
    });
  });

  it("falls back to item tax and shipping when ShipStation's order amounts were zeroed", () => {
    const normalized = normalizeShipStationOrderForSales({
      orderNumber: "114-3932763-8445803",
      orderStatus: "shipped",
      orderDate: "2026-12-18T10:00:00",
      orderTotal: 0,
      amountPaid: 0,
      taxAmount: 0,
      shippingAmount: 0,
      items: [
        { orderItemId: 1, sku: "REEL", name: "Badge Reel", quantity: 1, unitPrice: 22.99, taxAmount: 1.84, shippingAmount: 0.5 },
      ],
    });
    expect(normalized).toMatchObject({ subtotalCents: 2299, taxCents: 184, shippingCents: 50, grandTotalCents: 2533 });
  });

  it("uses amount paid when the order total is zero but the payment was restored", () => {
    const normalized = normalizeShipStationOrderForSales({
      orderNumber: "114-3932763-8445803",
      orderStatus: "awaiting_shipment",
      orderDate: "2026-12-18T10:00:00",
      orderTotal: 0,
      amountPaid: 24.83,
      taxAmount: 1.84,
      items: [{ orderItemId: 1, sku: "REEL", name: "Badge Reel", quantity: 1, unitPrice: 22.99, taxAmount: 1.84 }],
    });
    expect(normalized).toMatchObject({ taxCents: 184, grandTotalCents: 2483 });
  });
});
