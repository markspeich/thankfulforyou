// Compares the browser keychain builder with the Python reference generator.
// Reference values come from tools/keychain_reference.py.
import { describe, expect, it } from "vitest";
import reference from "../fixtures/keychain-reference.json" with { type: "json" };
import { nodeKeychainBuilder } from "./helpers/keychain-node-libs.js";
import { KEYCHAIN_DESIGN_KEYS, KEYCHAIN_DESIGNS, KeychainFitError, MissingCharacterError, nameLayouts } from "../../src/keychains/keychain-designs.js";

// Designs added in the app only, checked against their sample models below.
const APP_ONLY_DESIGNS = ["nurse_lvn", "dr", "badge_reel_nurse_stethoscope"];

const cases = Object.entries(reference).flatMap(([design, names]) =>
  Object.entries(names).map(([name, expected]) => [design, name, expected]));

describe("keychain designs match the Python generator", () => {
  it("has reference results for every design the Python generator has", () => {
    expect(Object.keys(reference).sort()).toEqual(KEYCHAIN_DESIGN_KEYS.filter((key) => !APP_ONLY_DESIGNS.includes(key)).sort());
  });

  it.each(cases)("%s: %s", async (design, name, expected) => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build(design, name);

    // The fit loop must land on the same font size step as Python.
    expect(result.fontScale).toBeCloseTo(expected.fontScale, 5);
    if (design === "name") expect(result.squeeze).toBeCloseTo(expected.squeeze, 5);

    // Same shape: one solid with the same size and (nearly) the same volume.
    // The name keychain's backing is sampled from letter edges, which can
    // start at the other end of an edge than OpenCascade's text engine does,
    // so its volume is compared to within 0.05%.
    const volumeTolerance = design === "name" ? 0.0005 : 0.00002;
    expect(Math.abs(result.volume - expected.volume) / expected.volume).toBeLessThan(volumeTolerance);
    result.bbox.forEach((v, i) => expect(Math.abs(v - expected.bbox[i])).toBeLessThan(0.02));
  }, 60_000);
});

describe("nurse (LVN) matches the sample LVN.step", () => {
  it("rebuilds the sample name JARED at full size with the sample's volume", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("nurse_lvn", "JARED");
    expect(result.fontScale).toBe(1);
    // LVN.step (with JARED) measured 10719.73 mm3 once turned face-up.
    expect(result.volume).toBeCloseTo(10719.73, 0);
    // Sample size: 103.697 x 49.585 x 5 mm.
    [103.697, 49.585, 5].forEach((v, i) => expect(Math.abs(result.bbox[i] - v)).toBeLessThan(0.02));
  }, 120_000);

  it("shrinks a long name to fit the stem of the L", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("nurse_lvn", "Christopher");
    expect(result.fontScale).toBeLessThan(0.5);
    expect(result.fontScale).toBeGreaterThan(0.4);
  }, 120_000);
});

describe("DR matches the sample DR.step", () => {
  it("rebuilds the sample name on two lines at full size with the sample's volume", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("dr", "Sinclair-Parris");
    expect(result.fontScale).toBe(1);
    // DR.step (with SINCLAIR- / PARRIS) measured 8311.63 mm3 once turned face-up.
    expect(Math.abs(result.volume - 8311.63) / 8311.63).toBeLessThan(0.0002);
    // Sample size: 82.416 x 48.541 x 5 mm.
    [82.416, 48.541, 5].forEach((v, i) => expect(Math.abs(result.bbox[i] - v)).toBeLessThan(0.02));
  }, 120_000);

  it("keeps a single name on one line, larger than the two-line size", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("dr", "Sarah");
    expect(result.fontScale).toBeGreaterThan(0.8);
    expect(result.fontScale).toBeLessThan(1);
  }, 120_000);

  it("splits names at spaces and hyphens only, and only on this design", () => {
    const lines = (design, name) => nameLayouts(KEYCHAIN_DESIGNS[design], name).map((option) => option.lines);
    expect(lines("dr", "Sarah")).toEqual([["Sarah"]]);
    expect(lines("dr", "Sinclair-Parris")).toEqual([["Sinclair-Parris"], ["Sinclair-", "Parris"]]);
    expect(lines("dr", "Mary Ann Lee")).toEqual([["Mary Ann Lee"], ["Mary", "Ann Lee"], ["Mary Ann", "Lee"]]);
    expect(lines("dr", "Sarah -")).toEqual([["Sarah -"]]);
    expect(lines("nurse_rn", "Mary Ann")).toEqual([["Mary Ann"]]);
  });
});

describe("nurse stethoscope badge reel matches the sample Nurse Badge Reel - RN.step", () => {
  it("rebuilds the sample RN at full size with the sample's volume", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("badge_reel_nurse_stethoscope", "RN");
    expect(result.fontScale).toBe(1);
    // The sample (with RN) measured 6626.25 mm3 once turned face-up.
    expect(Math.abs(result.volume - 6626.25) / 6626.25).toBeLessThan(0.0002);
    // Sample size: 63.655 x 45.398 x 5 mm.
    [63.655, 45.398, 5].forEach((v, i) => expect(Math.abs(result.bbox[i] - v)).toBeLessThan(0.02));
  }, 120_000);

  it("shrinks a longer name to fit inside the heart", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("badge_reel_nurse_stethoscope", "Sarah");
    expect(result.fontScale).toBeLessThan(0.6);
    expect(result.fontScale).toBeGreaterThan(0.45);
    [63.655, 45.398, 5].forEach((v, i) => expect(Math.abs(result.bbox[i] - v)).toBeLessThan(0.02));
  }, 120_000);
});

describe("keychain problems the operator can fix", () => {
  it("reports a character the font lacks", async () => {
    const builder = await nodeKeychainBuilder();
    await expect(builder.build("bat", "Zoë☃")).rejects.toBeInstanceOf(MissingCharacterError);
  });

  it("reports a blank name", async () => {
    const builder = await nodeKeychainBuilder();
    await expect(builder.build("bat", "   ")).rejects.toBeInstanceOf(KeychainFitError);
  });

  it("exports a STEP file", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("pt", "Morgan");
    const text = await result.step().text();
    expect(text.startsWith("ISO-10303-21;")).toBe(true);
    expect(text.match(/MANIFOLD_SOLID_BREP/g)).toHaveLength(1);
  }, 60_000);
});
