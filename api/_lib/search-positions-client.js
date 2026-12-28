// DataForSEO looks up Amazon search results for a price per search. It gets only the search words and the
// country: no Amazon sign-in, seller account, or customer data. https://docs.dataforseo.com/v3/merchant/amazon/products/
import { AmazonAdsError } from "./amazon-ads-client.js";

const API = "https://api.dataforseo.com/v3";
const UNITED_STATES = 2840;
export const TASKS_PER_REQUEST = 100;
/** Millionths of a dollar for one search of up to 100 results. */
export const SEARCH_COST_MICROS = 1500;
const OK = 20000;
const CREATED = 20100;
const NO_RESULTS = 40102;
const STILL_WORKING = [40601, 40602];

export const hasSearchPositionsConfig = (env = process.env) => Boolean(env.DATAFORSEO_LOGIN?.trim() && env.DATAFORSEO_PASSWORD?.trim());

const toMicros = (dollars) => (Number.isFinite(dollars) ? Math.round(dollars * 1_000_000) : null);
const reason = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 300) : "");
// They decode "%" and turn "+" into a space.
const encodeKeyword = (keyword) => keyword.replaceAll("%", "%25").replaceAll("+", "%2B");

export function createSearchPositionsClient({ env = process.env, fetchImpl = fetch } = {}) {
  /** An error that is `uncertain` may have reached DataForSEO, so it must not be sent again. */
  async function call(path, body) {
    const login = `${env.DATAFORSEO_LOGIN?.trim()}:${env.DATAFORSEO_PASSWORD?.trim()}`;
    let answer;
    try {
      const response = await fetchImpl(`${API}${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Basic ${Buffer.from(login).toString("base64")}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60_000) });
      answer = await response.json();
    } catch { throw new AmazonAdsError("DataForSEO did not answer.", { uncertain: true }); }
    if (answer?.status_code === OK) return answer;
    if (answer?.status_code === 40100) throw new AmazonAdsError("DataForSEO did not accept the login saved in Vercel.");
    throw new AmazonAdsError(`DataForSEO refused the request. ${reason(answer?.status_message)}`.trim(), { uncertain: !(answer?.status_code >= 40000 && answer.status_code < 50000) });
  }

  return {
    /** What is left to spend, in millionths of a dollar. */
    async getBalance() {
      const balance = toMicros((await call("/appendix/user_data")).tasks?.[0]?.result?.[0]?.money?.balance);
      if (balance === null) throw new AmazonAdsError("DataForSEO did not say how much money is left.");
      return balance;
    },
    /** Orders one paid search per keyword. The answers follow the order of the keywords. */
    async postSearches(keywords) {
      const answer = await call("/merchant/amazon/products/task_post", keywords.map((keyword) => ({ keyword: encodeKeyword(keyword), location_code: UNITED_STATES, language_code: "en_US", depth: 100 })));
      return keywords.map((_, index) => {
        const task = answer.tasks?.[index];
        return task?.status_code === CREATED && task.id ? { taskId: String(task.id), costMicros: toMicros(task.cost) } : { problem: reason(task?.status_message) || "DataForSEO did not accept this search." };
      });
    },
    /** The products in the order Amazon showed them. Null while the search is not ready. */
    async getSearch(taskId) {
      const task = (await call(`/merchant/amazon/products/task_get/advanced/${encodeURIComponent(taskId)}`)).tasks?.[0];
      if (!task || STILL_WORKING.includes(task.status_code)) return null;
      if (task.status_code === NO_RESULTS) return { checkedAt: null, items: [] };
      if (task.status_code !== OK) return { problem: reason(task.status_message) || "DataForSEO could not finish this search." };
      const result = task.result?.[0];
      // Without a list of items nothing is known, which is not the same as not being found.
      if (!Array.isArray(result?.items)) return { problem: "DataForSEO sent no results for this search." };
      const time = Date.parse(String(result.datetime || "").replace(" ", "T").replace(" +00:00", "Z"));
      return {
        checkedAt: Number.isNaN(time) ? null : new Date(time).toISOString(),
        items: result.items.filter(({ type }) => type === "amazon_serp" || type === "amazon_paid").map((item) => ({ isAd: item.type === "amazon_paid", position: item.rank_group, overall: item.rank_absolute, asin: item.data_asin })),
      };
    },
  };
}
