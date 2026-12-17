# AGENTS.md

## Project

This project is a website for laying out custom acrylic badge reel designs for an Etsy business.

The core technical challenge is text layout for laser-cut acrylic: arrange text from a chosen font so letters overlap slightly and produce as few disconnected acrylic pieces as possible, ideally one connected piece per text layer.

## Current Phase

The project has moved beyond proof of concept and is now entering an initial production phase.

The geometry pipeline remains the technical foundation of the product. Production work should continue to preserve and strengthen that foundation: real font outlines, overlap analysis, connectedness checks, practical previewing, and vector export suitable for laser cutting.

## Domain Notes

- Badge reel face plates are made from two layers of 1/8 inch acrylic.
- Acrylic pieces are laser cut and solvent-welded together.
- The final face plate is solvent-welded to a badge reel.
- Disconnected text pieces increase production effort and should be minimized.
- Legibility matters as much as connectedness.
- The example design has a backing silhouette and raised text, with text arranged across multiple lines.
- The three primary production fonts are modified Candlepin, modified Skywalk, and Somekind.
- Candlepin and Skywalk have been modified by the business to avoid laser-cutting problems.
- A single design may use more than one font, such as Skywalk for a name and Somekind for credentials.

## Requirements Source Of Truth

Keep project requirements in `docs/requirements.md`.

When the user provides new product, workflow, material, manufacturing, design, or export requirements, update that document as part of the work.

## Engineering Guidance

- Prefer a geometry-first approach as the product moves into production.
- Use real font outlines instead of relying on plain DOM text rendering.
- Keep layout logic separated from UI code so geometry can be tested.
- Represent units explicitly. The manufacturing domain uses inches, while many graphics libraries use pixels, points, or arbitrary units.
- Preserve clean vector output paths for future laser cutting.
- Add tests around geometry behavior once implementation begins, especially connectedness detection and overlap behavior.

## Frontend Guidance

- Build the actual layout tool as the first screen, not a landing page.
- The interface should feel like a calm production workspace.
- The current UI direction is the Production Queue layout: a left-side order queue and a right-side selected-order editor.
- The selected-order editor should place the preview at the top and the controls at the bottom.
- The left-side order queue should support adding orders, selecting an order to edit, and batch export for queued orders with text.
- The selected-order header should hold the primary order actions, including `Save` and `Export This Design`.
- Prioritize practical controls: text entry, font choice, layer preview, overlap adjustment, line spacing, scale, connectedness status, and export when available.
- Font choice should be available per line of text.
- Organize controls as one control group per text line, followed by one global `Backing Border` control.
- Avoid decorative UI that competes with design inspection.
- Use visual previews that clearly distinguish acrylic layers.

## Required Feedback For Every New Feature

- Apply the app-wide operation feedback requirements in `docs/requirements.md` to every new feature without waiting for the user to request error handling or status indicators.
- Show an immediate working dialog for user-initiated API requests and other operations that keep the operator waiting. Identify the operation, show an activity indicator (or real progress when available), and prevent duplicate submissions. Close it on completion and transition to an error dialog on failure; never leave a stuck busy state.
- Show failed operations in a dismissible, keyboard-accessible error dialog with a clear, sanitized cause and actionable next step. Preserve unsaved work and keep relevant inline error context after dismissal. Console logging alone is insufficient.
- Use red text for error messages in dialogs and inline validation; also identify errors in text so color is not the only cue. Keep informational and working states visually distinct from errors.
- Verify pending, success, and failure behavior as part of completing each affected feature, including focus handling and recovery from errors. Reuse established UI patterns where practical.

## Collaboration Notes

- Always do all work on a dedicated git worktree and feature branch, never directly in the main checkout folder (`C:\Users\Mark\CodexProjects\thankfulforyou`). Other agents work in this repository concurrently, so create or switch into a fresh worktree before making edits.
- Ask for clarification when manufacturing constraints affect geometry decisions.
- Capture assumptions explicitly in `docs/requirements.md`.
- Keep changes scoped and avoid unrelated refactors.
- When the user says `finish this worktree`, complete the standard post-feature workflow: merge latest `main` into the current worktree and resolve conflicts, run appropriate verification, commit the worktree changes to the current feature branch, identify and apply any checked-in migrations that the target database still needs, verify the target migration history or schema, merge that feature branch into `main`, push `main`, delete the finished feature branch, and clean up the worktree's local environment. For the cleanup, run `npm run stop:local` and then `npm run supabase:stop:local -- --no-backup` from the finished worktree, and confirm that no Docker containers or volumes for that worktree's Supabase project remain. Remove only the finished worktree's own stack; leave stacks belonging to other worktrees or the main checkout running. Apply required additive production migrations before pushing code that depends on them. A destructive migration still requires explicit confirmation before it is applied.

### Subagent Budget Management

- For implementation work, generally delegate well-bounded tasks to subagents when delegation is likely to save time or context without adding disproportionate coordination cost.
- Prefer a model that balances capability and cost for implementation subagents; use `gpt-5.6-terra` at `medium` reasoning by default when available, and choose a cheaper or stronger model only when the task clearly warrants it.
- Do not delegate trivial edits, tightly coupled work, or tasks that the primary agent can complete more efficiently itself.
- Give every subagent a narrow scope, concrete deliverable, relevant context, verification command or acceptance criteria, and an explicit stop condition. Require the subagent to report blockers instead of expanding scope.
- Limit initial delegation to the smallest useful number of agents and parallelize only independent work. Avoid duplicate investigation and do not allow subagents to spawn additional agents unless the primary agent explicitly authorizes it.
- Use checkpoints: review each subagent's findings, diff, and verification evidence before assigning follow-up work or integrating changes. Interrupt or redirect agents that repeat failed approaches, exceed scope, or continue without useful progress.
- The primary agent owns the plan, watches both its own work and delegated work for unnecessary effort, integrates changes, resolves conflicts, and runs final end-to-end verification.
- Do not spend additional tokens merely to exhaust a budget. Stop delegating once the requested outcome is verified, and report any material tradeoff caused by choosing a cheaper model or narrower verification.

Reusable delegation prompt:

> Implement the bounded task below using the existing project conventions. Stay strictly within scope and do not perform speculative refactors or unrelated cleanup. Do not spawn additional agents. First inspect only the files needed to understand the task, then make the smallest complete change. Run the specified verification and report: files changed, verification results, assumptions, and blockers. Stop and return control if requirements are ambiguous, the task expands beyond scope, verification fails repeatedly, or further work would require a materially different approach. Task: `<task>`. Scope: `<files or subsystem>`. Acceptance criteria: `<criteria>`. Verification: `<command or check>`.

## Standard Local App Startup

### Local Supabase Shorthand

When the user says `local up`, treat it as shorthand for:

`Initialize this worktree's local Supabase environment, start the local app server, then open the built-in Codex browser and log in with the test operator. Follow AGENTS.md exactly and report the app URL, test user, test password, and Supabase Studio URL.`

For `local up`, do not run raw `supabase start`, edit `supabase/config.toml`, or guess ports.

Run from the repository root:

`npm run prepare:local`

This command:

- Generates this worktree's git-ignored Supabase workdir under `.local/supabase/<worktree-id>`.
- Starts the isolated local Supabase stack.
- Resets schema and seed data.
- Initializes `test.operator@example.com`.
- Prints the app URL, test password, and Supabase Studio URL.

After that, start the app with:

`npm run start:local`

After the server is started and verified, open the built-in Codex browser to the printed app URL and log in with:

- Test user: `test.operator@example.com`
- Test password: `TestOperator123!`

Embedded browsers (the Claude app's browser pane, Codex's browser) may block a page's requests to any origin but its own, which breaks sign-in against local Supabase on its separate port. So `tools/dev_server.mjs` relays a loopback Supabase under the app's own origin at `/supabase/*` and `/app-config.js` hands the browser that same-origin URL; server-side code still uses the real `SUPABASE_URL`. Set `SUPABASE_BROWSER_PROXY=0` to turn it off. If sign-in in a browser pane fails with "Failed to fetch", check that `window.__APP_CONFIG__.supabaseUrl` ends in `/supabase` (restart the dev server if not).

Whenever reporting a started server, include:

- App URL.
- Test user: `test.operator@example.com`.
- Test password: `TestOperator123!`.
- Local Supabase Studio URL.

Format the test user and test password as separate fenced `text` code blocks in server-start responses so each credential can be copied independently from the chat UI when supported.

When the user asks to start the app, start a server, or initialize the app, follow this exact local workflow unless they explicitly ask for remote:

1. Read `AGENTS.md` and `docs/requirements.md` if they have not already been read this turn.
2. When the worktree needs its own local Supabase environment prepared or refreshed, run `npm run prepare:local` from the repository root. This reusable command generates the per-worktree Supabase workdir, starts that isolated stack, resets local schema and seed data, initializes the test operator/workspace/batch, and prints the local Supabase env.
3. Start the local dev server from the repository root with `npm run start:local`.
4. In Windows Codex worktrees, prefer a visible persistent PowerShell window for the server:
   `Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit','-Command','cd "<repo root>"; npm run start:local')`
5. Do not use detached hidden server launches or redirected-log background launches for the dev server unless the user explicitly asks for a background-only server.
6. Read the printed `Badge reel layout tool: http://localhost:...` line and use that exact URL.
7. Verify the server with `(Invoke-WebRequest -UseBasicParsing '<printed URL>/').StatusCode`.
8. If `localhost` resolves to IPv6 and fails in scripted checks, retry verification with `http://127.0.0.1:<port>`.
9. For `local up`, open the built-in Codex browser to the verified app URL, sign in as `test.operator@example.com` with password `TestOperator123!`, and confirm the authenticated app loads.
10. For `Initialize app`, run `npm run initialize:local` when the local Supabase stack is already prepared; run `npm run prepare:local` when the worktree needs the full local stack start/reset/init sequence.
11. Verify initialization by signing in as `test.operator@example.com` and calling `<printed URL>/api/batch-session` with the access token.
12. Whenever starting or reporting a local server, include the server URL, the test login `test.operator@example.com`, the test password `TestOperator123!`, and the local Supabase Studio URL for this worktree.
13. Report the server URL, HTTP status, operator, workspace, batch, test login, test password, and Supabase Studio URL.
14. In the final server-start report, place the test login and test password in separate fenced `text` code blocks so each credential has its own copy affordance where the chat UI supports it.

- When the user says `start a server`, start the local dev server unless they explicitly ask for remote.
- To start the local dev server in this worktree, run `npm run start:local` from the repository root.
- To prepare or refresh this worktree's isolated local Supabase environment, run `npm run prepare:local` from the repository root.
- To start the remote-backed dev server, run `npm run start:remote` only when the user explicitly asks for remote.
- Use `npm run start:local` or `npm run start:remote` as the canonical dev entrypoints for this app instead of invoking `node` directly with a guessed script.
- `npm run start:local` and `npm run start:remote` first run through `tools/run_with_supabase_env.mjs`, which selects the requested Supabase environment before launching the dev server.
- `npm run prepare:local` runs through `tools/prepare_local_env.mjs`, which uses the generated per-worktree Supabase workdir instead of rewriting the tracked `supabase/config.toml`.
- Plain `npm start` is an alias for the per-worktree local startup path and should resolve Supabase settings through `tools/run_with_supabase_env.mjs --env local`, not through `.env.local`.
- Keep `C:\Users\Mark\CodexProjects\thankfulforyou\.env.local.shared` out of git. It is only a machine-local seed for explicitly remote Supabase workflows that need missing `.env.local` secrets, especially `SUPABASE_SERVICE_ROLE_KEY`.
- The dev server should consume Supabase settings injected by `npm run start:local`, `npm run start:remote`, or another explicit wrapper. It should not load `.env.local` implicitly during local startup.
- Do not use `npm run start:remote`, `tools/run_with_supabase_env.mjs --env remote`, `.env.local`, or Vercel env pulls as proof that a command is targeting the live production database. Worktree env files can point at local Supabase.
- For order-data database administration, use the explicit admin scripts:
  - `npm run db:local:orders:count`
  - `npm run db:local:orders:purge -- --dry-run`
  - `npm run db:local:orders:purge -- --execute`
  - `npm run db:prod:orders:count`
  - `npm run db:prod:orders:purge -- --dry-run`
  - `npm run db:prod:orders:purge -- --execute --confirm=oezjskcygvfyezvoulzw`
- Production order-data admin scripts are guarded to the live Supabase project ref `oezjskcygvfyezvoulzw`; they re-link the Supabase CLI before running SQL and destructive production runs require the project ref confirmation token.
- Prefer the Supabase CLI over the Supabase dashboard or a browser for hosted project work. The user's PC is already logged in to the CLI (token in Windows Credential Manager as `Supabase CLI:supabase`). For hosted settings the CLI has no single command for, such as Auth Site URL, redirect URLs, or email templates, call the Management API (`https://api.supabase.com/v1/projects/oezjskcygvfyezvoulzw/config/auth`) with that CLI token, read the values back afterward, and never print the token. Never run `supabase config push` against production: `supabase/config.toml` holds local-only values such as `site_url = "http://127.0.0.1:3000"`.
- Before and after any destructive database operation, report counts for `order_items`, `batch_items`, `designs`, `design_lines`, `design_analysis_cache`, and `production_batches.active_order_item_id` references.
- When a change adds or modifies any database-dependent behavior, create a checked-in Supabase migration file as part of the same work before considering the feature complete. This includes new or changed tables, columns, constraints, indexes, triggers, functions, RLS policies, grants, storage buckets, storage policies, seed data required by deployed code, or API/client code that reads or writes a schema shape not already present in production.
- Create migration files with the Supabase migration command from the repository root, for example `npx supabase migration new <descriptive_name>`, then edit the generated SQL file. If the migration command is unavailable or fails, stop and ask the user how to proceed instead of inventing a migration filename by hand.
- After creating a migration file, verify it locally with the local Supabase workflow where practical, such as `npm run prepare:local` or the relevant local database test command, so a fresh database receives the schema the code expects.
- Before deploying work that includes a schema migration outside the `finish this worktree` workflow, explicitly tell the user the migration file path and prompt them to have the agent apply/run that file against the target database. For production, name the live project ref `oezjskcygvfyezvoulzw`, state whether the migration is additive or destructive, and ask before applying it.
- `finish this worktree` authorizes applying required additive checked-in migrations to the production project `oezjskcygvfyezvoulzw` as part of the finish workflow; report each migration path and apply it before pushing dependent code. Destructive migrations always require a separate explicit confirmation, even during `finish this worktree`.
- Do not rely on deployed code, Vercel environment variables, or a local reset as evidence that production has the matching schema. After applying a migration, verify production migration history or the production schema before continuing the finish workflow.
- When shared queue auth or shared queue API routes must work from Codex, start the chosen dev server command with escalated/network permissions. A sandboxed dev server can serve the frontend but fail Supabase token verification, which appears to the user as an expired shared queue session.
- The dev server port is determined by `tools/dev_port.mjs`. Do not hardcode or guess a worktree URL from `AGENTS.md`.
- Each worktree should keep stable app server ports in `.local/dev-server.json`; once assigned, reuse the role-specific port whenever starting the server in that worktree unless `PORT` is explicitly set.
- Manual/operator testing servers use the default `DEV_SERVER_PORT_ROLE=user` port for the worktree.
- Agent automated testing servers, including Playwright and `npm run test:e2e`, use `DEV_SERVER_PORT_ROLE=test`, which is the adjacent paired port for the same worktree.
- Dev-server startup should fail clearly if the assigned role port is occupied instead of silently moving to an unexpected port.
- To stop this worktree's local dev server, run `npm run stop:local` from the repository root. Do not stop servers by killing every process whose command line contains `tools/dev_server.mjs`, because that can stop servers from other worktrees.
- After starting the server, read the printed `Badge reel layout tool: http://localhost:...` line and use that exact URL.
- The dev server startup banner prints the server URL, test login, test password, and local Supabase Studio URL. Include those values in the response whenever you start or restart the server for the user.
- If the URL is needed before launch, compute it from the helper with `node --input-type=module -e "import { resolveDevBaseUrl } from './tools/dev_port.mjs'; console.log(resolveDevBaseUrl())"`.
- If a different port is needed, set it explicitly in PowerShell with `$env:PORT = "4801"` and then run the chosen startup command.
- Keep the dev server running in a foreground or other persistent terminal session. In this Windows Codex worktree setup, detached hidden launches can exit early and leave the browser unable to connect.
- Do not assume `node_modules` must already exist before launching the dev server. In this repo, the HTTP dev server can start without an install, though tests and other tooling may still require dependencies.
- After launch, verify the server with a quick HTTP request instead of trusting process startup alone.

### Testing And Port Isolation

- `npm run test:db:local` resets the worktree database. Never run it against an operator workspace containing imported listings, OAuth connections, or other user work. For existing local environments, run database tests through `tools/run_with_supabase_env.mjs --env local -- node node_modules/vitest/vitest.mjs run --config vitest.db.config.js <test-file>` without resetting. Tests must create and clean up only their own disposable records. Read test runner scripts before invoking them; delegate this restriction explicitly.

- Automated tests that start or target the web app must follow the same per-worktree port discipline as manual dev-server startup.
- Use `npm run test:e2e` for local browser/e2e tests. That script runs `tools/run_playwright.mjs`, resolves this checkout's dev-server URL, and exports `PLAYWRIGHT_BASE_URL` and `PORT` for the test process.
- Use `npm run test:e2e:raw` or direct `npx playwright test` only when you explicitly need to bypass the safe runner, and only after setting `PLAYWRIGHT_BASE_URL` and `PORT` yourself.
- Before running Playwright, e2e tests, or any test that may start `tools/dev_server.mjs`, resolve this worktree's URL with:
  `node --input-type=module -e "import { resolveDevBaseUrl } from './tools/dev_port.mjs'; console.log(resolveDevBaseUrl())"`
- Pass that resolved URL to browser/e2e test commands with `PLAYWRIGHT_BASE_URL` instead of letting a test process guess or bind a shared/default port.
- If verifying from a different checkout or worktree, resolve and use that checkout's own `tools/dev_port.mjs` result. Do not reuse a URL printed by another worktree.
- Do not run `npm test`, `npm run test:e2e`, `npx playwright test`, or ad hoc Playwright scripts from a different checkout unless you have first resolved and exported that checkout's own test URL.
- Never stop or kill a process merely because it owns the port a test wanted. First determine whether that process belongs to the current worktree. If it belongs to another worktree, leave it running and choose this worktree's resolved test URL or set an explicit non-conflicting `PORT` for the current command.
- If a test fails with `EADDRINUSE`, treat it as a test setup error, not as permission to kill the port holder. Resolve the current worktree URL, set `PLAYWRIGHT_BASE_URL`/`PORT` consistently for the retry, and report the collision.
- When the user says `Initialize app`, initialize local app test data unless they explicitly ask for remote: create or update the local Supabase test operator `test.operator@example.com` with password `TestOperator123!`, ensure `Primary Workspace` exists with id `11111111-1111-4111-8111-111111111111`, ensure the operator has an `operator` membership in that workspace, ensure `Primary Batch` exists with id `22222222-2222-4222-8222-222222222222`, and refresh that batch's `updated_at` so it is the current active batch returned by `/api/batch-session`.
- For `Initialize app`, run commands through `node tools/run_with_supabase_env.mjs --env local -- ...` by default so local Supabase URL and keys are used. Verify initialization by signing in as the test operator and calling the running local server's `/api/batch-session` endpoint with the access token; report the resolved operator, workspace, and batch.
- Remember that the geometry API routes depend on Python. A running frontend server does not guarantee that export and analysis requests will succeed.
- Prefer bash commands and examples over PowerShell unless PowerShell is absolutely necessary for the task or environment.
- In this Windows worktree environment, `git` commands that touch worktree metadata such as `merge`, `add`, `commit`, and conflict resolution staging may require escalated permissions because `.git/worktrees/...` lockfiles can be blocked otherwise.
- Do not assume `bash` is available here. The bundled `bash` path may route to WSL, and this machine currently has no installed WSL distribution.
- In PowerShell, do not use `&&` as a command separator. Run git steps as separate commands or use a PowerShell-safe alternative.
- When referring to stash entries in PowerShell, quote refs like `"stash@{0}"` so brace parsing does not corrupt the argument.
- If adding dependencies, choose well-maintained libraries that handle font parsing, vector geometry, boolean operations, or SVG export reliably.
