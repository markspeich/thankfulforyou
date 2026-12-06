import { spawnCommand } from "../../tools/supabase_env.mjs";
import {
  computeSupabaseWorktreePorts,
  resolveSupabaseWorktreeId,
} from "../../tools/supabase_worktree_config.mjs";

// Finds this worktree's local Supabase Postgres container by the host port it publishes.
// The Supabase CLI truncates long project ids (to 40 characters) in container names and
// the com.supabase.cli.project label, so an exact label match fails for long worktree
// names. Each worktree's db port is unique and only one container can publish it.
export function getLocalDatabaseContainerId({ cwd = process.cwd() } = {}) {
  const dbPort = computeSupabaseWorktreePorts(resolveSupabaseWorktreeId(cwd)).db;
  const result = spawnCommand("docker", [
    "ps",
    "--filter", `publish=${dbPort}`,
    "--filter", "name=supabase_db_",
    "--format", "{{.ID}}",
  ], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`docker ps failed while looking for the local Supabase database: ${result.stderr || result.stdout}`);
  }
  const ids = result.stdout.trim().split(/\s+/).filter(Boolean);
  if (ids.length !== 1 || !/^[a-f0-9]+$/i.test(ids[0])) {
    throw new Error(
      `Expected one running supabase_db_ container publishing port ${dbPort}, found ${ids.length}. `
      + "Run `npm run prepare:local` or `npm run supabase:start:local` for this worktree.",
    );
  }
  return ids[0];
}
