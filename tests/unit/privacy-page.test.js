import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("privacy policy page", () => {
  it("is served at /privacy and copied into the build", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(config.rewrites).toContainEqual({ source: "/privacy", destination: "/privacy.html" });
    expect(readFileSync("tools/build_static.mjs", "utf8")).toContain('"privacy.html"');
  });

  it("stands alone, without the app's sign-in or any script", () => {
    const html = readFileSync("privacy.html", "utf8");
    expect(html).toContain("<h1>Privacy Policy</h1>");
    expect(html).not.toMatch(/<script|<form/i);
  });
});
