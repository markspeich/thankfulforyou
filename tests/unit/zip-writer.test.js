import { describe, expect, it } from "vitest";
import yauzl from "yauzl";
import { createZip, crc32 } from "../../src/zip-writer.js";

function readZip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const files = {};
      zip.readEntry();
      zip.on("entry", (entry) => {
        zip.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          const chunks = [];
          stream.on("data", (c) => chunks.push(c));
          stream.on("end", () => {
            files[entry.fileName] = Buffer.concat(chunks).toString("utf8");
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => resolve(files));
      zip.on("error", reject);
    });
  });
}

describe("createZip", () => {
  it("writes files another zip reader can open", async () => {
    const text = "ISO-10303-21;\n".repeat(500);
    const blob = await createZip([
      { name: "4241446592_bat_Raelynn_Black_White.step", data: new TextEncoder().encode(text) },
      { name: "Zoë/second.step", data: new TextEncoder().encode("second") },
    ]);
    const files = await readZip(Buffer.from(await blob.arrayBuffer()));
    expect(files).toEqual({
      "4241446592_bat_Raelynn_Black_White.step": text,
      "Zoë/second.step": "second",
    });
    expect(blob.size).toBeLessThan(text.length);
  });

  it("computes standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});
