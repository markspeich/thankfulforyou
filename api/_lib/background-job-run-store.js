import { createSupabaseAdminClient } from "./supabase-admin.js";

const VALID_JOB_RUN_STATUSES = new Set([
  "completed",
  "completed_with_issues",
  "failed",
]);

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} is required.`);
  }
  return value.trim();
}

function normalizeTimestamp(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`${name} must be a valid timestamp.`);
  }
  return date;
}

function sanitizeJson(value) {
  if (value == null) return {};
  return JSON.parse(JSON.stringify(value));
}

export async function listWorkspacesForScheduledImport({ supabase } = {}) {
  const client = supabase ?? createSupabaseAdminClient();
  const { data, error } = await client
    .from("workspaces")
    .select("id, name")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return (data || [])
    .filter((row) => typeof row?.id === "string" && row.id.trim())
    .map((row) => ({
      id: row.id.trim(),
      name: typeof row.name === "string" ? row.name : null,
    }));
}

export async function recordBackgroundJobRun({
  jobName,
  workspaceId,
  status,
  startedAt,
  finishedAt,
  durationMs,
  summary = {},
  supabase,
} = {}) {
  const normalizedJobName = requireNonEmptyString(jobName, "jobName");
  const normalizedWorkspaceId = requireNonEmptyString(workspaceId, "workspaceId");
  const normalizedStatus = requireNonEmptyString(status, "status");
  if (!VALID_JOB_RUN_STATUSES.has(normalizedStatus)) {
    throw new TypeError("status must be completed, completed_with_issues, or failed.");
  }

  const started = normalizeTimestamp(startedAt, "startedAt");
  const finished = normalizeTimestamp(finishedAt, "finishedAt");
  const computedDuration = Number.isFinite(Number(durationMs))
    ? Math.max(0, Math.round(Number(durationMs)))
    : Math.max(0, finished.getTime() - started.getTime());

  const client = supabase ?? createSupabaseAdminClient();
  const { data, error } = await client
    .from("background_job_runs")
    .insert({
      job_name: normalizedJobName,
      workspace_id: normalizedWorkspaceId,
      status: normalizedStatus,
      started_at: started.toISOString(),
      finished_at: finished.toISOString(),
      duration_ms: computedDuration,
      summary_json: sanitizeJson(summary),
    })
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return { id: data?.id ?? null };
}
