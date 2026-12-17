import { describe, expect, it, vi } from "vitest";
import {
  applyGlueNeededShipStationTags,
  GLUE_NEEDED_TAG,
  orderItemNeedsGlue,
  shipmentOptionsNeedGlue,
} from "../../api/_lib/glue-needed-tags.js";
import { ShipStationError } from "../../api/_lib/shipstation-client.js";

function createSupabaseMock({ rows = [], error = null } = {}) {
  const inCalls = [];
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(async (column, values) => {
      inCalls.push({ column, values });
      if (error) return { data: null, error };
      const wanted = new Set(values);
      return {
        data: rows.filter((row) => wanted.has(row.order_number)),
        error: null,
      };
    }),
  };
  return {
    from: vi.fn(() => builder),
    builder,
    inCalls,
  };
}

function createShipStationClientMock({ pending = [], processing = [], other = [] } = {}) {
  return {
    iterateShipments: vi.fn(async function* ({ shipmentStatus } = {}) {
      if (shipmentStatus === "pending") yield* pending;
      else if (shipmentStatus === "processing") yield* processing;
      else yield* other;
    }),
    addShipmentTag: vi.fn().mockResolvedValue(undefined),
    removeShipmentTag: vi.fn().mockResolvedValue(undefined),
  };
}

describe("orderItemNeedsGlue", () => {
  it("matches canonical heavy-duty badge reel types on the row and source_json", () => {
    expect(orderItemNeedsGlue({ badge_reel_type_id: "heavy-duty-belt-clip" })).toBe(true);
    expect(orderItemNeedsGlue({ badge_reel_type_id: "heavy-duty-carabiner" })).toBe(true);
    expect(orderItemNeedsGlue({ source_json: { badgeReelTypeId: "heavy-duty-belt-clip" } })).toBe(true);
    expect(orderItemNeedsGlue({ source_json: { badgeReelTypeId: "heavy-duty-carabiner" } })).toBe(true);
  });

  it("does not match non-heavy-duty canonical badge reel types", () => {
    expect(orderItemNeedsGlue({ badge_reel_type_id: "swivel-alligator" })).toBe(false);
    expect(orderItemNeedsGlue({ badge_reel_type_id: "mri-safe" })).toBe(false);
    expect(orderItemNeedsGlue({ badge_reel_type_id: "belt-clip" })).toBe(false);
  });

  it("matches unrecognized raw heavy-duty badge reel values in variations and personalizationResponses", () => {
    expect(orderItemNeedsGlue({
      badge_reel_type_id: null,
      source_json: {
        variations: [{ property_id: "515", formatted_name: "Badge Reel", formatted_value: "Heavy Duty Metal Belt Clip" }],
      },
    })).toBe(true);

    expect(orderItemNeedsGlue({
      badge_reel_type_id: null,
      source_json: {
        personalizationResponses: [{ name: "Badge Reel Type", value: "Belt Clip-Heavy Duty" }],
      },
    })).toBe(true);

    expect(orderItemNeedsGlue({
      badge_reel_type_id: null,
      source_json: {
        variations: [{ property_id: "515", formatted_name: "Reel Style", formatted_value: "Heavy-Duty Retractable" }],
      },
    })).toBe(true);
  });

  it("matches mirror colors case-insensitively across row columns, source fields, and color/pattern variations", () => {
    expect(orderItemNeedsGlue({ imported_color: "Mirror Gold" })).toBe(true);
    expect(orderItemNeedsGlue({ text_color: "Silver MIRROR" })).toBe(true);
    expect(orderItemNeedsGlue({ source_json: { colorName: "rose mirror" } })).toBe(true);
    expect(orderItemNeedsGlue({ source_json: { textColorName: "Mirror Rose Gold" } })).toBe(true);
    expect(orderItemNeedsGlue({
      source_json: {
        variations: [{ property_id: "200", formatted_name: "Pattern", formatted_value: "Pink Mirror" }],
      },
    })).toBe(true);
    expect(orderItemNeedsGlue({
      source_json: {
        personalizationResponses: [{ name: "Heart Color", value: "Silver Mirror" }],
      },
    })).toBe(true);
  });

  it("does not falsely match free-text personalization, file URLs, or listing titles", () => {
    expect(orderItemNeedsGlue({
      imported_color: "Black",
      text_color: "White",
      badge_reel_type_id: "swivel-alligator",
      source_json: {
        listingTitle: "Heavy Duty Mirror Acrylic Nurse Badge Reel",
        variations: [
          { property_id: "54", formatted_name: "Personalization", formatted_value: "Heavy Duty Mirror RN" },
        ],
        personalizationResponses: [
          { kind: "text", name: "Name", value: "Heavy Duty Mirror" },
          { kind: "file", name: "Reel Color", value: "https://example.com/heavy-duty-mirror.png" },
        ],
      },
    })).toBe(false);
  });
});

describe("shipmentOptionsNeedGlue", () => {
  it("matches ShipStation item options for heavy-duty reel or mirror color and ignores unrelated fields", () => {
    expect(shipmentOptionsNeedGlue({
      items: [
        { name: "Badge Reel", options: [{ name: "Badge Reel", value: "Heavy Duty Carabiner" }] },
      ],
    })).toBe(true);

    expect(shipmentOptionsNeedGlue({
      items: [
        { name: "Badge Reel", options: [{ name: "Reel Type", value: "Heavy-Duty Clip" }] },
      ],
    })).toBe(true);

    expect(shipmentOptionsNeedGlue({
      items: [
        { name: "Badge Reel", options: [{ name: "Color", value: "Gold Mirror" }] },
      ],
    })).toBe(true);

    expect(shipmentOptionsNeedGlue({
      items: [
        { name: "Badge Reel", options: [{ name: "Pattern", value: "Mirror Pink" }] },
      ],
    })).toBe(true);

    expect(shipmentOptionsNeedGlue({
      items: [
        {
          name: "Heavy Duty Mirror Badge Reel",
          sku: "HEAVY-DUTY-MIRROR",
          options: [
            { name: "CustomizedURL", value: "https://example.com/heavy-duty-mirror.zip" },
            { name: "Personalization", value: "Heavy Duty Mirror" },
            { name: "Color", value: "Teal Glitter" },
            { name: "Badge Reel", value: "Swivel Alligator" },
          ],
        },
      ],
    })).toBe(false);
  });
});

describe("applyGlueNeededShipStationTags", () => {
  it("tags matching pending and processing shipments once per shipment, including multi-item orders", async () => {
    const client = createShipStationClientMock({
      pending: [
        { shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [], items: [] },
        { shipment_id: "se-2", shipment_status: "pending", shipment_number: "1002", tags: [], items: [] },
      ],
      processing: [
        {
          shipment_id: "se-3",
          shipment_status: "processing",
          amazon_order_id: "111-2222222-3333333",
          tags: [],
          items: [{ name: "Topper", options: [{ name: "Color", value: "Rose Mirror" }] }],
        },
      ],
    });
    const supabase = createSupabaseMock({
      rows: [
        { id: "item-1a", order_number: "1001", badge_reel_type_id: "swivel-alligator", imported_color: "Black" },
        { id: "item-1b", order_number: "1001", badge_reel_type_id: "heavy-duty-belt-clip", imported_color: "Pink" },
        { id: "item-2", order_number: "1002", badge_reel_type_id: "mri-safe", imported_color: "White" },
      ],
    });

    const result = await applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client,
      supabase,
    });

    expect(result).toEqual({
      tagName: GLUE_NEEDED_TAG,
      checkedShipments: 3,
      alreadyTaggedShipments: 0,
      taggedShipments: 2,
      failedShipments: 0,
    });
    expect(client.addShipmentTag.mock.calls.map(([arg]) => arg)).toEqual([
      { shipmentId: "se-1", tagName: GLUE_NEEDED_TAG, signal: undefined },
      { shipmentId: "se-3", tagName: GLUE_NEEDED_TAG, signal: undefined },
    ]);
    expect(client.removeShipmentTag).not.toHaveBeenCalled();
  });

  it("skips already-tagged shipments case-insensitively and skips DB lookup when nothing is untagged", async () => {
    const client = createShipStationClientMock({
      pending: [
        { shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [{ name: "glue needed" }], items: [] },
      ],
      processing: [
        { shipment_id: "se-2", shipment_status: "processing", shipment_number: "1002", tags: ["Glue Needed"], items: [] },
      ],
    });
    const supabase = createSupabaseMock();

    const result = await applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client,
      supabase,
    });

    expect(result).toEqual({
      tagName: GLUE_NEEDED_TAG,
      checkedShipments: 2,
      alreadyTaggedShipments: 2,
      taggedShipments: 0,
      failedShipments: 0,
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(client.addShipmentTag).not.toHaveBeenCalled();
    expect(client.removeShipmentTag).not.toHaveBeenCalled();
  });

  it("ignores cancelled shipments and never removes existing Glue Needed tags", async () => {
    const client = createShipStationClientMock({
      pending: [
        {
          shipment_id: "se-cancelled",
          shipment_status: "cancelled",
          shipment_number: "1001",
          tags: [],
          items: [{ options: [{ name: "Color", value: "Mirror Gold" }] }],
        },
        {
          shipment_id: "se-keep",
          shipment_status: "pending",
          shipment_number: "1002",
          tags: [{ name: "Glue Needed" }],
          items: [],
        },
      ],
    });
    const supabase = createSupabaseMock({
      rows: [{ id: "item-1", order_number: "1001", imported_color: "Mirror Gold" }],
    });

    const result = await applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client,
      supabase,
    });

    expect(result).toEqual({
      tagName: GLUE_NEEDED_TAG,
      checkedShipments: 1,
      alreadyTaggedShipments: 1,
      taggedShipments: 0,
      failedShipments: 0,
    });
    expect(client.addShipmentTag).not.toHaveBeenCalled();
    expect(client.removeShipmentTag).not.toHaveBeenCalled();
  });

  it("chunks order_number lookups into batches of 100", async () => {
    const pending = Array.from({ length: 205 }, (_, index) => ({
      shipment_id: `se-${index + 1}`,
      shipment_status: "pending",
      shipment_number: `ORD-${index + 1}`,
      tags: [],
      items: [],
    }));
    const client = createShipStationClientMock({ pending });
    const supabase = createSupabaseMock({
      rows: [{ id: "item-205", order_number: "ORD-205", badge_reel_type_id: "heavy-duty-carabiner" }],
    });

    const result = await applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client,
      supabase,
    });

    expect(supabase.inCalls.map((call) => call.values.length)).toEqual([100, 100, 5]);
    expect(result.taggedShipments).toBe(1);
    expect(client.addShipmentTag).toHaveBeenCalledTimes(1);
    expect(client.addShipmentTag).toHaveBeenCalledWith({
      shipmentId: "se-205",
      tagName: GLUE_NEEDED_TAG,
      signal: undefined,
    });
  });

  it("fails closed with 503 when ShipStation is unconfigured and avoids writes on discovery or DB errors", async () => {
    await expect(applyGlueNeededShipStationTags({ workspaceId: "ws-1", env: {} })).rejects.toMatchObject({
      statusCode: 503,
      expose: true,
    });

    const failingDiscoveryClient = createShipStationClientMock();
    failingDiscoveryClient.iterateShipments = async function* () {
      yield { shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [], items: [] };
      throw new Error("upstream-secret");
    };
    await expect(applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client: failingDiscoveryClient,
      supabase: createSupabaseMock(),
    })).rejects.toMatchObject({ statusCode: 502, expose: true });
    expect(failingDiscoveryClient.addShipmentTag).not.toHaveBeenCalled();

    const dbClient = createShipStationClientMock({
      pending: [{ shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [], items: [] }],
    });
    const failingSupabase = createSupabaseMock({ error: new Error("db timeout") });
    await expect(applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client: dbClient,
      supabase: failingSupabase,
    })).rejects.toThrow("db timeout");
    expect(dbClient.addShipmentTag).not.toHaveBeenCalled();
  });

  it("isolates individual addShipmentTag failures without leaking raw bodies and continues remaining shipments", async () => {
    const client = createShipStationClientMock({
      pending: [
        { shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [], items: [] },
        { shipment_id: "se-2", shipment_status: "pending", shipment_number: "1002", tags: [], items: [] },
      ],
    });
    const tagError = new ShipStationError("request_failed", {
      statusCode: 422,
      rawResponseBody: "raw-customer-secret-payload",
    });
    client.addShipmentTag
      .mockRejectedValueOnce(tagError)
      .mockResolvedValueOnce(undefined);
    const supabase = createSupabaseMock({
      rows: [
        { id: "item-1", order_number: "1001", imported_color: "Mirror Gold" },
        { id: "item-2", order_number: "1002", badge_reel_type_id: "heavy-duty-belt-clip" },
      ],
    });
    const logError = vi.fn();

    const result = await applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client,
      supabase,
      logError,
    });

    expect(result).toEqual({
      tagName: GLUE_NEEDED_TAG,
      checkedShipments: 2,
      alreadyTaggedShipments: 0,
      taggedShipments: 1,
      failedShipments: 1,
    });
    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logError.mock.calls[0])).not.toContain("raw-customer-secret-payload");
  });

  it("propagates ShipStationError aborted immediately during discovery and writes", async () => {
    const discoveryAbortedClient = createShipStationClientMock();
    discoveryAbortedClient.iterateShipments = async function* () {
      throw new ShipStationError("aborted");
    };
    await expect(applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client: discoveryAbortedClient,
    })).rejects.toMatchObject({ name: "ShipStationError", code: "aborted" });

    const writeAbortedClient = createShipStationClientMock({
      pending: [
        { shipment_id: "se-1", shipment_status: "pending", shipment_number: "1001", tags: [], items: [] },
        { shipment_id: "se-2", shipment_status: "pending", shipment_number: "1002", tags: [], items: [] },
      ],
    });
    writeAbortedClient.addShipmentTag.mockRejectedValueOnce(new ShipStationError("aborted"));
    const supabase = createSupabaseMock({
      rows: [
        { id: "item-1", order_number: "1001", imported_color: "Mirror Gold" },
        { id: "item-2", order_number: "1002", imported_color: "Mirror Silver" },
      ],
    });

    await expect(applyGlueNeededShipStationTags({
      workspaceId: "ws-1",
      client: writeAbortedClient,
      supabase,
    })).rejects.toMatchObject({ name: "ShipStationError", code: "aborted" });
    expect(writeAbortedClient.addShipmentTag).toHaveBeenCalledTimes(1);
  });
});
