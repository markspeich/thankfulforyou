async function request(options, accessToken, fallback) {
  const response = await fetch("/api/amazon-ads", { ...options, headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || fallback), { status: response.status });
  return payload;
}

export const fetchAmazonAds = ({ accessToken = null } = {}) => request({}, accessToken, "Unable to load Amazon Ads.");
export const runAmazonAdsAction = ({ accessToken = null, ...payload }) => request({ method: "POST", body: JSON.stringify(payload) }, accessToken, "Unable to update Amazon Ads.");
