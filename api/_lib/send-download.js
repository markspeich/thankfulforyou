/** Sends a file as a plain download, in pieces, so an uploaded page can never run on this address. */
export function sendDownload(res, { name, bytes }) {
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  for (let from = 0; from < bytes.length; from += 256 * 1024) res.write(bytes.subarray(from, from + 256 * 1024));
  return res.end();
}
