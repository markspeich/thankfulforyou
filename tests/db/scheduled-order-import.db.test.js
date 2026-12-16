import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importAmazonOrderItemsTransactional } from "../../api/_lib/amazon-import-store.js";
import {
  listWorkspacesForScheduledImport,
  recordBackgroundJobRun,
} from "../../api/_lib/background-job-run-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";
import { loadEnvFile } from "../../tools/env_file.mjs";

const PRIMARY_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

const disposableOrderItemIds = [];
const disposableJobRunIds = [];
const disposableUserIds = [];

function scheduledAmazonItem(id, text = "Clara\nRN") {
  return {
    id,
    text,
    source: {
      marketplace: "amazon",
      orderNumber: `ORDER-${id}`,
      buyerName: "Clara Barton",
      listingId: `LISTING-${id}`,
      transactionId: `TX-${id}`,
      colorName: "Black",
      quantity: 1,
    },
    settings: {
      backingMm: 3.1,
      lines: [
        { fontId: "skywalk", fontSizeMm: 18 },
        { fontId: "somekind", bridgeMm: 0.6 },
      ],
    },
  };
}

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
  if (disposableJobRunIds.length) {
    await admin.from("background_job_runs").delete().in("id", disposableJobRunIds);
  }
  if (disposableOrderItemIds.length) {
    await admin
      .from("order_items")
      .delete()
      .eq("workspace_id", PRIMARY_WORKSPACE_ID)
      .in("id", disposableOrderItemIds);
  }
  await Promise.all(disposableUserIds.map((userId) => admin.auth.admin.deleteUser(userId)));
});

describe("Scheduled order import database integration", () => {
  it("allows service_role Amazon imports with null userId and deduplicates re-imports", async () => {
    const id = `amazon-order-item:${randomUUID()}`;
    disposableOrderItemIds.push(id);

    const first = await importAmazonOrderItemsTransactional({
      workspaceId: PRIMARY_WORKSPACE_ID,
      userId: null,
      items: [scheduledAmazonItem(id, "Scheduled Original")],
    });
    expect(first).toEqual({
      importedOrderItemIds: [id],
      existingOrderItemIds: [],
    });

    const second = await importAmazonOrderItemsTransactional({
      workspaceId: PRIMARY_WORKSPACE_ID,
      userId: null,
      items: [scheduledAmazonItem(id, "Scheduled Duplicate")],
    });
    expect(second).toEqual({
      importedOrderItemIds: [],
      existingOrderItemIds: [id],
    });

    const admin = createSupabaseAdminClient();
    const [{ data: orderItem, error: orderError }, { data: design, error: designError }] = await Promise.all([
      admin.from("order_items").select("id, updated_by").eq("id", id).single(),
      admin.from("designs").select("design_text, updated_by").eq("order_item_id", id).single(),
    ]);
    expect(orderError).toBeNull();
    expect(designError).toBeNull();
    expect(orderItem).toEqual({ id, updated_by: null });
    expect(design).toEqual({ design_text: "Scheduled Original", updated_by: null });
  });

  it("lists workspaces, records background_job_runs, and enforces workspace RLS", async () => {
    const workspaces = await listWorkspacesForScheduledImport();
    expect(workspaces.some((workspace) => workspace.id === PRIMARY_WORKSPACE_ID)).toBe(true);

    const startedAt = new Date("2026-12-16T19:00:00.000Z");
    const finishedAt = new Date("2026-12-16T19:00:03.250Z");
    const recorded = await recordBackgroundJobRun({
      jobName: "scheduled_order_import",
      workspaceId: PRIMARY_WORKSPACE_ID,
      status: "completed",
      startedAt,
      finishedAt,
      summary: {
        etsy: { status: "completed", imported: 1, existing: 0, customizationNeeded: 0, failed: 0 },
        amazon: { status: "completed", importedItems: 0, existingItems: 0, failed: 0 },
        productionTags: { status: "completed", checkedOrders: 1, taggedOrders: 1, untaggedOrders: 0 },
      },
    });
    expect(recorded.id).toBeTruthy();
    disposableJobRunIds.push(recorded.id);

    const url = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    const anon = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: anonError } = await anon.from("background_job_runs").select("id").eq("id", recorded.id);
    expect(anonError).not.toBeNull();

    const admin = createSupabaseAdminClient();
    const memberEmail = `bg-job-member-${randomUUID()}@example.com`;
    const memberPassword = `T-${randomUUID()}!`;
    const { data: createdMember, error: memberCreateError } = await admin.auth.admin.createUser({
      email: memberEmail,
      password: memberPassword,
      email_confirm: true,
    });
    expect(memberCreateError).toBeNull();
    disposableUserIds.push(createdMember.user.id);

    const { error: membershipError } = await admin.from("workspace_memberships").insert({
      workspace_id: PRIMARY_WORKSPACE_ID,
      user_id: createdMember.user.id,
      role: "operator",
    });
    expect(membershipError).toBeNull();

    const memberClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInError } = await memberClient.auth.signInWithPassword({
      email: memberEmail,
      password: memberPassword,
    });
    expect(signInError).toBeNull();

    const { data: visibleRows, error: selectError } = await memberClient
      .from("background_job_runs")
      .select("id, job_name, status, duration_ms")
      .eq("id", recorded.id);
    expect(selectError).toBeNull();
    expect(visibleRows).toEqual([
      {
        id: recorded.id,
        job_name: "scheduled_order_import",
        status: "completed",
        duration_ms: 3250,
      },
    ]);

    const { error: memberInsertError } = await memberClient
      .from("background_job_runs")
      .insert({
        job_name: "scheduled_order_import",
        workspace_id: PRIMARY_WORKSPACE_ID,
        status: "completed",
        started_at: startedAt.toISOString(),
        finished_at: finishedAt.toISOString(),
        duration_ms: 100,
      });
    expect(memberInsertError).not.toBeNull();
  });
});
