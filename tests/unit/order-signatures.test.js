import { describe, expect, it } from "vitest";

import {
  buildPreFontAssetSettingsSignature,
  buildSettingsSignature,
  cachedBuildMatchesResolvedFontAssets,
  getSettingsSignatureCandidates,
} from "../../src/order-signatures.js";

describe("order signatures", () => {
  it("tracks custom notes as saved design edits without invalidating legacy blank-note signatures", () => {
    const settings = { text: "Ada", lines: [] };
    expect(buildSettingsSignature({ ...settings, customNotes: "" })).toBe(buildSettingsSignature(settings));
    expect(buildSettingsSignature({ ...settings, customNotes: "Pack separately\nCheck clasp" }))
      .not.toBe(buildSettingsSignature(settings));
    const oldSignatures = getSettingsSignatureCandidates(settings);
    expect(getSettingsSignatureCandidates({ ...settings, customNotes: "Pack separately" })
      .some((signature) => oldSignatures.includes(signature))).toBe(false);
  });
  it("signs notch fill only when turned off so designs saved before the option keep their signatures", () => {
    const settings = { text: "Ada", lines: [] };
    expect(buildSettingsSignature({ ...settings, notchFill: true })).toBe(buildSettingsSignature(settings));
    expect(buildSettingsSignature({ ...settings, notchFill: false })).not.toBe(buildSettingsSignature(settings));
    const oldSignatures = getSettingsSignatureCandidates(settings);
    expect(getSettingsSignatureCandidates({ ...settings, notchFill: false })
      .some((signature) => oldSignatures.includes(signature))).toBe(false);
  });
  it("signs uppercase text only when turned on so existing designs keep their signatures", () => {
    const settings = { text: "Ada", lines: [] };
    expect(buildSettingsSignature({ ...settings, uppercaseText: false })).toBe(buildSettingsSignature(settings));
    expect(buildSettingsSignature({ ...settings, uppercaseText: true })).not.toBe(buildSettingsSignature(settings));
    const oldSignatures = getSettingsSignatureCandidates(settings);
    expect(getSettingsSignatureCandidates({ ...settings, uppercaseText: true })
      .some((signature) => oldSignatures.includes(signature))).toBe(false);
  });
  it("includes lockTextHeight, horizontalScale, and font bridging policy in the current signature format", () => {
    const signature = buildSettingsSignature({
      text: "Mark\nRN",
      presetId: "preset-c3e8a1d7f520",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          fontId: "skywalk",
          bridgeMm: 0.5,
          lineBridgeMm: 0.5,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1.2,
          verticalScale: 1,
          lockTextHeight: true,
          fontBridgingEnabled: false,
        },
      ],
    });

    expect(JSON.parse(signature)).toMatchObject({
      version: 4,
      lines: [
        {
          horizontalScale: 1.2,
          lockTextHeight: true,
          fontBridgingEnabled: false,
        },
      ],
    });
  });

  it("changes the current settings signature when the selected font bridging policy changes", () => {
    const baseSettings = {
      text: "Ada",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          fontId: "connected-script",
          bridgeMm: 0,
          lineBridgeMm: 0,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1,
          verticalScale: 1,
          lockTextHeight: false,
          fontBridgingEnabled: false,
        },
      ],
    };

    expect(buildSettingsSignature({
      ...baseSettings,
      lines: [{ ...baseSettings.lines[0], fontBridgingEnabled: true }],
    })).not.toBe(buildSettingsSignature(baseSettings));
  });

  it("changes the current settings signature when a stable font id resolves to a new asset", () => {
    const baseSettings = {
      text: "Ada",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          fontId: "candlepin",
          fontAssetFingerprint: "candlepin|1|public/fonts/Candlepin-Laser.otf",
          bridgeMm: 0.5,
          lineBridgeMm: 0.5,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1,
          verticalScale: 1,
          lockTextHeight: false,
        },
      ],
    };

    const replacementSignature = buildSettingsSignature({
      ...baseSettings,
      lines: [{
        ...baseSettings.lines[0],
        fontAssetFingerprint: "candlepin|2|workspaces/primary/fonts/candlepin/v2/Candlepin-Shop.otf",
      }],
    });

    expect(replacementSignature).not.toBe(buildSettingsSignature(baseSettings));
    expect(JSON.parse(replacementSignature).lines[0]).toMatchObject({
      fontId: "candlepin",
      fontAssetFingerprint: "candlepin|2|workspaces/primary/fonts/candlepin/v2/Candlepin-Shop.otf",
    });
  });

  it("keeps the pre-font-asset v4 signature as a compatibility candidate", () => {
    const settings = {
      text: "Ada",
      presetId: "preset-a1f4c8e2b601",
      boundingSizePresetId: "size-2-2x1-5",
      boundingSizePresetFingerprint: "size-2-2x1-5|2.2|1.5|1.6|1.1|1.25",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [{
        fontId: "candlepin",
        fontAssetFingerprint: "candlepin|2|workspaces/primary/fonts/candlepin/v2/Candlepin-Shop.otf",
        bridgeMm: 0.5,
        lineBridgeMm: 0.5,
        offsetXMm: 0,
        fontSizeMm: 34,
        horizontalScale: 1,
        verticalScale: 1,
        lockTextHeight: false,
      }],
    };

    expect(getSettingsSignatureCandidates(settings)).toContain(
      buildPreFontAssetSettingsSignature(settings),
    );
  });

  it("accepts a legacy cached build only while its letter paths match the resolved font asset", () => {
    const build = {
      layout: {
        letters: [{
          character: "A",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
        }],
      },
    };
    const settings = {
      text: "Ada",
      lines: [{
        fontId: "candlepin",
        fontAssetFingerprint: "candlepin|1|public/fonts/Candlepin-Laser.otf",
      }],
    };

    expect(cachedBuildMatchesResolvedFontAssets(build, settings)).toBe(true);
    expect(cachedBuildMatchesResolvedFontAssets(build, {
      ...settings,
      lines: [{
        ...settings.lines[0],
        fontAssetFingerprint: "candlepin|2|workspaces/primary/fonts/candlepin/v2/Candlepin-Shop.otf",
      }],
    })).toBe(false);
  });

  it("accepts a size guide None build with no letters even when leftover text lines remain", () => {
    const settings = {
      text: "Leftover",
      boundingSizePresetId: "none",
      lines: [{ fontId: "candlepin", fontAssetFingerprint: "candlepin|1|public/fonts/Candlepin-Laser.otf" }],
    };
    const build = { layout: { letters: [] }, analysis: {} };
    expect(cachedBuildMatchesResolvedFontAssets(build, settings)).toBe(true);
    expect(cachedBuildMatchesResolvedFontAssets(build, { ...settings, boundingSizePresetId: "size-2-2x1-5" })).toBe(false);
  });

  it("requires corrected font resolution before reusing uploaded-font geometry", () => {
    const fontPath = "https://example.com/fonts/upload.ttf";
    const settings = { lines: [{ fontId: "uploaded", fontAssetFingerprint: `uploaded|1|${fontPath}` }] };
    const build = { layout: { letters: [{ fontId: "uploaded", fontPath }] }, analysis: {} };
    expect(cachedBuildMatchesResolvedFontAssets(build, settings)).toBe(false);
    expect(cachedBuildMatchesResolvedFontAssets({ ...build, analysis: { fontResolutionVersion: 1 } }, settings)).toBe(true);
  });

  it("rejects analyzed legacy text geometry when its font asset cannot be verified from letters", () => {
    expect(cachedBuildMatchesResolvedFontAssets({
      layout: { letters: [] },
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M-1 -1 L11 -1 L11 11 Z",
      },
    }, {
      text: "Saved Linked",
      lines: [{
        fontId: "candlepin",
        fontAssetFingerprint: "candlepin|1|public/fonts/Candlepin-Laser.otf",
      }],
    })).toBe(false);
  });

  it("returns both current and legacy signatures for compatibility", () => {
    const candidates = getSettingsSignatureCandidates({
      text: "Mark",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: false,
      lines: [
        {
          fontId: "candlepin",
          bridgeMm: 0.5,
          lineBridgeMm: 0.5,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1.2,
          verticalScale: 1,
          lockTextHeight: true,
        },
      ],
    });

    expect(candidates).toHaveLength(3);
    expect(JSON.parse(candidates[0])).toMatchObject({
      version: 4,
      lines: [{ horizontalScale: 1.2, lockTextHeight: true, fontBridgingEnabled: true }],
    });
    expect(JSON.parse(candidates[1])).toMatchObject({
      version: 2,
      lines: [{ horizontalScale: 1.2, lockTextHeight: true }],
    });
    expect(JSON.parse(candidates[2])).toMatchObject({
      lines: [
        {
          fontId: "candlepin",
          bridgeMm: 0.5,
          lineBridgeMm: 0.5,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1.2,
          verticalScale: 1,
        },
      ],
    });
    expect(JSON.parse(candidates[2]).lines[0]).not.toHaveProperty("lockTextHeight");
    expect(JSON.parse(candidates[2]).lines[0]).not.toHaveProperty("fontBridgingEnabled");
  });

  it("does not return legacy signature candidates when font bridging is disabled", () => {
    const candidates = getSettingsSignatureCandidates({
      text: "Ada",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          fontId: "connected-script",
          bridgeMm: 0,
          lineBridgeMm: 0,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1,
          verticalScale: 1,
          lockTextHeight: false,
          fontBridgingEnabled: false,
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(JSON.parse(candidates[0])).toMatchObject({
      version: 4,
      lines: [{ fontBridgingEnabled: false }],
    });
  });

  it("returns the pre-guide-fingerprint v2 signature for saved design compatibility", () => {
    const candidates = getSettingsSignatureCandidates({
      text: "Mark",
      presetId: "preset-a1f4c8e2b601",
      boundingSizePresetId: "size-2-2x1-5",
      boundingSizePresetFingerprint: "size-2-2x1-5|2.2|1.5|1.6|1.1|1.25",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          fontId: "candlepin",
          bridgeMm: 0.5,
          lineBridgeMm: 0.5,
          offsetXMm: 0,
          fontSizeMm: 34,
          horizontalScale: 1,
          verticalScale: 1,
          lockTextHeight: false,
        },
      ],
    });

    expect(candidates.map((candidate) => JSON.parse(candidate))).toContainEqual(expect.objectContaining({
      version: 2,
      boundingSizePresetId: "size-2-2x1-5",
      lines: [expect.objectContaining({ lockTextHeight: false })],
    }));
  });

  it("changes the current settings signature when the size guide changes", () => {
    const baseSettings = {
      text: "Mark",
      presetId: "preset-a1f4c8e2b601",
      boundingSizePresetId: "size-2-2x1-5",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [],
    };

    expect(buildSettingsSignature({
      ...baseSettings,
      boundingSizePresetId: "size-other",
    })).not.toBe(buildSettingsSignature(baseSettings));
  });

  it("changes the current settings signature when a size guide keeps its id but changes dimensions", () => {
    const baseSettings = {
      text: "Mark",
      presetId: "preset-a1f4c8e2b601",
      boundingSizePresetId: "size-custom",
      boundingSizePresetFingerprint: "size-custom|3|2|2|1.25|",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [],
    };

    expect(buildSettingsSignature({
      ...baseSettings,
      boundingSizePresetFingerprint: "size-custom|3.25|2|2|1.25|",
    })).not.toBe(buildSettingsSignature(baseSettings));
  });

  it("includes fixed SVG identity and placement controls in the current signature format", () => {
    const baseSettings = {
      text: "Ava",
      presetId: "preset-a1f4c8e2b601",
      boundingSizePresetId: "size-2-2x1-5",
      boundingSizePresetFingerprint: "size-2-2x1-5|2.2|1.5|2.2|1.5|",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          kind: "fixedSvg",
          fixedDesignId: "fixed-design-1",
          fixedDesignName: "Cardiology Heart",
          fixedDesignVersion: 2,
          svgSizeMm: 32,
          offsetXMm: 1.5,
          offsetYMm: -2.5,
        },
      ],
    };

    const parsed = JSON.parse(buildSettingsSignature(baseSettings));
    expect(parsed.lines[0]).toMatchObject({
      kind: "fixedSvg",
      fixedDesignId: "fixed-design-1",
      fixedDesignVersion: 2,
      svgSizeMm: 32,
      offsetXMm: 1.5,
      offsetYMm: -2.5,
    });

    for (const changedLine of [
      { fixedDesignId: "fixed-design-2" },
      { fixedDesignVersion: 3 },
      { svgSizeMm: 36 },
      { offsetXMm: 2 },
      { offsetYMm: -1 },
      { backingBorder: true },
    ]) {
      expect(buildSettingsSignature({
        ...baseSettings,
        lines: [{ ...baseSettings.lines[0], ...changedLine }],
      })).not.toBe(buildSettingsSignature(baseSettings));
    }
  });

  it("includes fixed SVG backing border state in the current signature format", () => {
    const parsed = JSON.parse(buildSettingsSignature({
      text: "",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        {
          kind: "fixedSvg",
          fixedDesignId: "fixed-design-1",
          fixedDesignVersion: 2,
          svgSizeMm: 32,
          offsetXMm: 0,
          offsetYMm: 0,
          backingBorder: true,
        },
      ],
    }));

    expect(parsed.lines[0]).toMatchObject({
      kind: "fixedSvg",
      backingBorder: true,
    });
  });

  it("signs backing-layer fixed SVGs while keeping top-layer signatures unchanged", () => {
    const settings = {
      text: "",
      presetId: "preset-a1f4c8e2b601",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [{ kind: "fixedSvg", fixedDesignId: "fixed-design-1", fixedDesignVersion: 2, svgSizeMm: 32, offsetXMm: 0, offsetYMm: 0 }],
    };
    const legacySignature = buildSettingsSignature(settings);

    expect(buildSettingsSignature({ ...settings, lines: [{ ...settings.lines[0], layer: "top" }] })).toBe(legacySignature);
    const backingSignature = buildSettingsSignature({ ...settings, lines: [{ ...settings.lines[0], layer: "backing" }] });
    expect(backingSignature).not.toBe(legacySignature);
    expect(JSON.parse(backingSignature).lines[0]).toMatchObject({ layer: "backing" });
  });
});
