import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acquireSalesSyncLock,
  releaseSalesSyncLock,
  upsertSalesOrders,
} from "../../api/_lib/sales-metrics-store.js";
import { loadDashboardMetrics } from "../../api/_lib/dashboard-metrics.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";
import { loadEnvFile } from "../../tools/env_file.mjs";

const PRIMARY_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const disposableExternalIds = [];
const disposableUserIds = [];

beforeAll(() => {
  loadEnvFile();
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const allowRemote = process.env.TFY_ALLOW_REMOTE_DB_TESTS === "1";
  if (!allowRemote && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl)) {
    throw new Error(`Refusing to run DB tests against non-local SUPABASE_URL: ${supabaseUrl || "<missing>"}.`);
  }
});

afterAll(async () => {
  const admin = createSupabaseAdminClient();
  if (disposableExternalIds.length) {
    await admin
      .from("sales_orders")
      .delete()
      .eq("workspace_id", PRIMARY_WORKSPACE_ID)
      .in("external_order_id", disposableExternalIds);
  }
  await Promise.all(disposableUserIds.map((userId) => admin.auth.admin.deleteUser(userId)));
});

describe("Sales metrics ledger database integration", () => {
  it("serializes sales_sync_state locks, upserts sales_orders/items idempotently, computes metrics, and enforces RLS", async () => {
    const lockToken = randomUUID();
    const firstLock = await acquireSalesSyncLock({ workspaceId: PRIMARY_WORKSPACE_ID, lockToken });
    expect(firstLock).toBe(true);
    const secondLock = await acquireSalesSyncLock({ workspaceId: PRIMARY_WORKSPACE_ID, lockToken: randomUUID() });
    expect(secondLock).toBe(false);
    await expect(releaseSalesSyncLock({ workspaceId: PRIMARY_WORKSPACE_ID, lockToken })).resolves.toBe(true);

    const extId = `sales-db-test-${randomUUID()}`;
    disposableExternalIds.push(extId);
    const order = {
      marketplace: "etsy",
      externalOrderId: extId,
      orderNumber: extId,
      orderDate: new Date().toISOString(),
      status: "shipped",
      currency: "USD",
      subtotalCents: 3200,
      shippingCents: 450,
      discountCents: 200,
      taxCents: 260,
      grandTotalCents: 3910,
      refundedCents: 0,
      itemCount: 1,
      unitCount: 2,
      items: [
        {
          externalLineId: `line-${extId}`,
          listingId: "listing-db-test",
          sku: "SKU-DB-TEST",
          listingKey: "sku:SKU-DB-TEST",
          title: "DB Test Acrylic Badge Reel",
          productionMethod: "acrylic",
          quantity: 2,
          unitPriceCents: 1700,
          lineTotalCents: 3400,
        },
      ],
    };

    const firstUpsert = await upsertSalesOrders({ workspaceId: PRIMARY_WORKSPACE_ID, orders: [order] });
    expect(firstUpsert).toEqual({ ordersUpserted: 1, itemsUpserted: 1 });
    const secondUpsert = await upsertSalesOrders({ workspaceId: PRIMARY_WORKSPACE_ID, orders: [order] });
    expect(secondUpsert).toEqual({ ordersUpserted: 1, itemsUpserted: 1 });

    // A re-keyed line (ShipStation issues a new orderItemId after an edit) replaces the old row.
    const rekeyed = { ...order, items: [{ ...order.items[0], externalLineId: `line-${extId}-rekeyed` }] };
    await upsertSalesOrders({ workspaceId: PRIMARY_WORKSPACE_ID, orders: [rekeyed] });
    const { data: lineRows, error: lineError } = await createSupabaseAdminClient()
      .from("sales_order_items")
      .select("external_line_id, sales_orders!inner(external_order_id)")
      .eq("sales_orders.external_order_id", extId);
    expect(lineError).toBeNull();
    expect(lineRows.map((row) => row.external_line_id)).toEqual([`line-${extId}-rekeyed`]);
    await upsertSalesOrders({ workspaceId: PRIMARY_WORKSPACE_ID, orders: [order] });

    const metrics = await loadDashboardMetrics({
      workspaceId: PRIMARY_WORKSPACE_ID,
      range: "7d",
      channel: "etsy",
    });
    expect(metrics.kpis.revenueCents).toBeGreaterThanOrEqual(3200);
    expect(metrics.topProducts.some((p) => p.title === "DB Test Acrylic Badge Reel")).toBe(true);

    const url = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: anonError } = await anon.from("sales_orders").select("id").eq("external_order_id", extId);
    expect(anonError).not.toBeNull();
    const { error: anonStateError } = await anon.from("sales_sync_state").select("workspace_id");
    expect(anonStateError).not.toBeNull();

    const admin = createSupabaseAdminClient();
    const email = `sales-member-${randomUUID()}@example.com`;
    const password = `T-${randomUUID()}!`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    expect(createError).toBeNull();
    disposableUserIds.push(created.user.id);
    expect((await admin.from("workspace_memberships").insert({
      workspace_id: PRIMARY_WORKSPACE_ID,
      user_id: created.user.id,
      role: "operator",
    })).error).toBeNull();

    const member = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await member.auth.signInWithPassword({ email, password })).error).toBeNull();
    const { data: visible, error: selectError } = await member
      .from("sales_orders")
      .select("external_order_id, subtotal_cents")
      .eq("external_order_id", extId);
    expect(selectError).toBeNull();
    expect(visible).toEqual([{ external_order_id: extId, subtotal_cents: 3200 }]);
  });
});
