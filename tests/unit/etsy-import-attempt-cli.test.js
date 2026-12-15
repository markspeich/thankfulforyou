import { describe, expect, it } from "vitest";

import { buildProductionQuery, parseArgs } from "../../tools/db_admin/etsy_import_attempts.mjs";

describe("Etsy import attempts admin CLI", () => {
  it("requires exact workspace and order identifiers plus an explicit safe target", () => {
    expect(parseArgs(["--workspace-id=workspace-1", "--order-number=1001", "--target=local"])).toEqual({ workspaceId: "workspace-1", orderNumber: "1001", target: "local" });
    expect(() => parseArgs(["--target=local"])).toThrow("--order-number");
    expect(() => parseArgs(["--order-number=1001", "--target=local"])).toThrow("--workspace-id");
    expect(() => parseArgs(["--workspace-id=workspace-1", "--order-number=1001", "--target=staging"])).toThrow("--target");
    expect(() => parseArgs(["--workspace-id=workspace-1", "--order-number=1001", "--target=local", "--execute"])).toThrow("Unsupported");
  });

  it("uses both exact identifiers in the production read-only query", () => {
    expect(buildProductionQuery({ workspaceId: "workspace-1", orderNumber: "1001" }))
      .toContain("where workspace_id = 'workspace-1' and order_number = '1001'");
  });
});

describe("Etsy import attempts admin CLI input checks", () => {
  it("rejects identifiers that could carry SQL", () => {
    expect(() => parseArgs(["--workspace-id=workspace-1", "--order-number=1001'; delete from x; --", "--target=production"])).toThrow("--order-number");
    expect(() => parseArgs(["--workspace-id=w' or '1'='1", "--order-number=1001", "--target=production"])).toThrow("--workspace-id");
    expect(() => buildProductionQuery({ workspaceId: "workspace-1", orderNumber: "x" })).toThrow("Invalid");
  });

  it("accepts Amazon order ids", () => {
    expect(parseArgs(["--workspace-id=workspace-1", "--order-number=111-2222222-3333333", "--target=local"]).orderNumber).toBe("111-2222222-3333333");
  });
});
