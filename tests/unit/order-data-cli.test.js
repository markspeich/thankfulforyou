import { describe, expect, it } from "vitest";

import { buildProductionSqlArgs, parseArgs } from "../../tools/db_admin/order_data.mjs";

describe("Order data admin CLI", () => {
  it("parses a plain production count", () => {
    expect(parseArgs(["orders:count", "--target=production"])).toMatchObject({ command: "orders:count", target: "production", dryRun: true, confirm: "" });
  });

  it("refuses a second command so a count can never become a purge", () => {
    expect(() => parseArgs(["orders:count", "--target=production", "orders:purge"])).toThrow("Only one command");
    expect(() => parseArgs(["orders:purge", "orders:count"])).toThrow("Only one command");
  });

  it("refuses purge flags on a count", () => {
    expect(() => parseArgs(["orders:count", "--target=production", "--execute"])).toThrow("read-only");
    expect(() => parseArgs(["orders:count", "--target=production", "--confirm=oezjskcygvfyezvoulzw"])).toThrow("read-only");
  });

  it("runs production reads in a read-only transaction", () => {
    expect(buildProductionSqlArgs("select 1;", { readOnly: true })).toContain("--read-only");
    expect(buildProductionSqlArgs("delete from x;", { readOnly: false })).not.toContain("--read-only");
  });
});
