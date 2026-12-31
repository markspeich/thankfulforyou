import { runAuthenticatedRequest } from "./authenticated-request.js";

const KINDS = ["acrylic", "printed"];

/**
 * Units in each production batch, for the menu. The server answers for both batches; a batch that
 * is loaded in this browser sets its own number, so it follows changes on that page at once.
 */
export function createBatchUnitCounts({ fetchCounts, onCount, getAccessToken, onAccessToken = () => {} }) {
  const version = { acrylic: 0, printed: 0 };
  let latestRequest = 0;
  let isCounting = false;
  let countedAt = 0;

  return {
    /** The number of a batch that was just read or changed in this browser. */
    setLocal(kind, units) {
      version[kind] += 1;
      onCount(kind, units);
    },
    // Runs on every page of the app, so a failure keeps the last numbers and never interrupts other work.
    async refresh({ maxAgeMs = 0 } = {}) {
      if (!getAccessToken() || (maxAgeMs && (isCounting || Date.now() - countedAt < maxAgeMs))) return;
      latestRequest += 1;
      const request = latestRequest;
      const versions = { ...version };
      isCounting = true;
      try {
        const counts = await runAuthenticatedRequest((accessToken) => fetchCounts(accessToken), { accessToken: getAccessToken(), onAccessToken });
        if (request !== latestRequest) return;
        for (const kind of KINDS) {
          // A batch changed on its page while this was loading already shows the newer number.
          if (version[kind] === versions[kind] && Number.isInteger(counts?.[kind])) onCount(kind, counts[kind]);
        }
        countedAt = Date.now();
      } catch { /* The next check tries again. */ }
      finally { if (request === latestRequest) isCounting = false; }
    },
    reset() {
      latestRequest += 1;
      isCounting = false;
      countedAt = 0;
      for (const kind of KINDS) {
        version[kind] += 1;
        onCount(kind, 0);
      }
    },
  };
}
