export async function fetchDashboardMetrics({
  range = "30d",
  startDate = null,
  endDate = null,
  channel = "all",
  accessToken,
  signal,
  fetchImpl = fetch,
} = {}) {
  if (!accessToken) {
    throw Object.assign(new Error("Authentication required."), { statusCode: 401 });
  }

  const params = new URLSearchParams({
    range: String(range || "30d"),
    channel: String(channel || "all"),
  });
  if (range === "custom" && startDate && endDate) {
    params.set("startDate", String(startDate));
    params.set("endDate", String(endDate));
  }

  const response = await fetchImpl(`/api/dashboard-metrics?${params.toString()}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    signal,
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = typeof payload?.error === "string" && payload.error.trim()
      ? payload.error.trim()
      : "Unable to load dashboard metrics.";
    throw Object.assign(new Error(message), { statusCode: response.status });
  }

  return payload;
}
