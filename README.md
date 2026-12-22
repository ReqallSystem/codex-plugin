# Reqall Codex Plugin

Persistent semantic memory and lifecycle guardrails for Codex agents.

Reqall gives Codex a repeatable memory workflow:

1. Gather relevant project context before non-trivial work.
2. Record agreed new behavior or architecture as intent when appropriate.
3. Capture concrete tool, mutation, subagent, and verification evidence.
4. Persist outcomes and reconcile intent before the root turn ends.

## December update

Version 2026.12.4 targets the [Reqall feature list v5](https://github.com/ReqallSystem/plugins/blob/main/doc/FEATURES.md).
Codex chooses each operation independently from the connected MCP schema.

| Task | Preferred tool | Older server |
| --- | --- | --- |
| Task context | `recall` | `search` and missing body reads |
| Priorities and coverage gaps | `unfinished` | Open `list_records` |
| Dependencies and governing records | `implications` | `list_links` and `impact` |
| Save a record and links | `remember` | `upsert_record` with inline links or separate `upsert_link` |
| Apply links and status changes, then check rules | `reconcile` | Separate writes and `check_project` when available |

Use `search` for literal file paths and identifiers even with `recall`.
An empty recall completes the task lookup. Exact verification still uses
`get_record`, `list_links` and `list_records`.

See [EVALUATION.md](EVALUATION.md) for validation boundaries.

- Invoke [**Reqall Dream**](skills/dream/SKILL.md) to sample a diverse
  cross-section of project memory and generate practical improvements,
  counterfactuals (`DREAM:`), and speculative leaps (`WILD:`). On writable
  projects dreams are saved as `dream` records linked `related` to their
  sources (skipping duplicates and never editing existing records); on
  read-only projects they are displayed without writing. Without `dream_sample`,
  the skill says so and stops. SLEEP reviews unreviewed dreams (`promote`,
  `keep_dream`, `discard`), asking confirmation before promoting to `spec` or
  `arch`.

- Invoke [**Reqall Check**](skills/check/SKILL.md) to find specs
  missing implementation or tests, unlinked work and unresolved blockers.
  Codex investigates the evidence, asks before repairs and compares the
  server's counts before and after. Check uses local evidence only for a
  matching checkout. Changing the approved target requires renewed approval.
  A link alone cannot prove a test passed.
  Without either `reconcile` or `check_project`, the skill reports that limitation and stops.
- Context asks Codex to fetch **project procedures** across all
  statuses, skip inactive and archived entries and follow applicable steps.
  Document and Persist maintain one numbered `PROC:` record per action.
  Older servers skip lookup and use `info` when available.
- To **reuse records**, hooks surface recent project outcome IDs and flag
  `duplicate_candidate` failures. The [write rules](skills/persist/references/writes.md)
  explain how to preserve existing details, handle server redaction and
  distinguish an exact duplicate from an unsaved candidate.

## Capability Status

| Feature list v5 | Coverage with trusted hooks |
| --- | --- |
| F1–F2 Install and sign in | Plugin config supplies the connector and hosted MCP declaration. Codex handles sign-in. For self-hosting, configure the MCP endpoint and hook URL separately. |
| F3 Status | Partial. Guardrail status reports local project and work state. Verify access through Codex or a Reqall read. |
| F4–F6 Context, recall and intent | Hooks gate mutations on the three context calls. Skills guide targeted searches, impact checks, procedure lookup and intent selection. |
| F7–F9 Notes, persistence and reconciliation | Hooks track edits and tests and verify outcome readbacks and intent links. Codex chooses meaningful content and maintains procedures. |
| F10–F11 Pending work and noise | Stop checks observed activity and pending writes. Codex must identify decisions and findings from conversation or read-only research. |
| F12–F13 Context loss and delegation | Partial. Hooks restore intent and outcome IDs and mark delegated results for root review. No automatic pre-compaction write. |
| F14 Updates | Automatic polling with an explicit API key. OAuth-only sessions use available subscription tools through the context skill. |
| F15–F19 Triage, Review, SLEEP, Check and Dream | Agent-guided workflows. Check, Dream and SLEEP require explicit invocation and server support; `dream_sample` is allowlisted read-only and speculative `dream` writes never mask substantive code work. |

The plugin uses Codex lifecycle hooks from the default `hooks/hooks.json`
location. No `hooks` field is required in `.codex-plugin/plugin.json`.

The hook layer now provides:

- `SessionStart` and `UserPromptSubmit` context-contract injection
- intent ID recovery on `SessionStart` with `source: compact` or `resume`
- all-tool `PreToolUse` mutation gating until Reqall context is complete
- `PostToolUse` capture of successful Reqall operation IDs, edits, and tests
- `SubagentStart` and `SubagentStop` context sharing and result notes
- `Stop` enforcement of root-owned final persistence, with a one-continuation
  loop limit
- session/turn/task-isolated, atomic guardrail state under `PLUGIN_DATA`

Codex requires users to review and trust non-managed plugin hooks. After
installing or updating the plugin, open `/hooks`, review the Reqall commands,
trust them, and start a new session.

## What Is Included

- `.codex-plugin/plugin.json` - Codex plugin manifest
- `.app.json` - registered Reqall connector for interactive login
- `.mcp.json` - Codex plugin MCP server declaration
- `hooks/hooks.json` and `scripts/reqall-hook.mjs` - lifecycle automation
- `skills/` - context, intent, documentation, persistence, triage, review, Check, Dream, and SLEEP
  workflows with `agents/openai.yaml` metadata
- `AGENTS.md` - host-independent workflow policy
- `scripts/reqall-guardrail.mjs` - guardrail diagnostics and manual controls
- `scripts/reqall-codex-plugin.mjs` - workflow checklist helpers
- `config.toml.example` - standalone MCP configuration

## Install

The lifecycle hooks require a system Node.js 20 or newer on `PATH`. Check it
before installing:

```bash
node --version
```

Marketplace and source installs do not bundle Node or enforce the npm
`engines` declaration. Without a suitable `node` command, the hook process
fails to start and Codex cannot apply the lifecycle guardrail; review the hook
error and disclose that automation is unavailable. The standalone MCP setup
in the next section is Node-free.

Install from the Reqall marketplace:

```bash
codex plugin marketplace add ReqallSystem/plugins
codex plugin add reqall@reqall-plugins
```

Connect the bundled Reqall app when Codex prompts for authentication. After
installation, review the hooks with `/hooks` and start a new session so Codex
loads the plugin's skills, MCP tools, and trusted hook definition.

Use Codex's plugin commands to inspect or refresh the installation:

```bash
codex plugin list
codex plugin marketplace upgrade reqall-plugins
codex plugin add reqall@reqall-plugins
```

## Authentication

The preferred plugin path is the registered connector in `.app.json`, where
Codex owns interactive login and reauthentication.

The HTTP declaration retains the optional `REQALL_API_KEY` bearer-token
override. Current Codex also supports native MCP OAuth when no explicit
credential resolves. Reqall does not need a Claude-specific `headersHelper`
or credential-file reader in its Codex hooks.

The plugin supplies both a registered app connector and its MCP server
declaration, so a separate `codex mcp add` is not needed for a normal plugin
installation. For a standalone Codex CLI configuration without the plugin,
use native OAuth:

```bash
codex mcp add reqall --url https://www.reqall.net/mcp
codex mcp login reqall
```

For hosts or self-managed environments that need an API-key fallback, set
`REQALL_API_KEY` and use `bearer_token_env_var` rather than interpolating a raw
Authorization header:

```bash
codex mcp add reqall --url https://www.reqall.net/mcp --bearer-token-env-var REQALL_API_KEY
```

Equivalent `config.toml`:

```toml
[mcp_servers.reqall]
url = "https://www.reqall.net/mcp"
bearer_token_env_var = "REQALL_API_KEY"
```


Project detection follows the Project identity contract below.
For self-hosted Reqall, substitute the deployment's HTTPS MCP endpoint.

## Lifecycle Contract

For a non-trivial turn, successful tool calls must provide these concrete
milestones:

1. Context: `upsert_project`, `recall` or `search`, and `unfinished` or open `list_records`.
2. Persistence: an outcome via `remember` or `upsert_record` after the latest observed work.
   Open spec/arch intent writes do not replace an outcome. `reconcile`, `upsert_link`
   and `sleep_apply` are supplemental and cannot replace the work-item record.
3. Verification: exact `get_record` and complete outgoing `list_links` for
   every current-revision outcome, followed by project-scoped `list_records`.
   Written/selected commitments need `implements` or an open todo `blocks`
   edge; consulted records alone are not commitments. Partial saves stay pending
   until successful same-ID recovery and fresh readback.

`reqall:intend` reuses or creates a spec/arch only for agreed behavior or
architecture. At persistence, link completed outcomes with `implements`,
tests with `tests`, and remaining gaps with `blocks`. Skills use `work`,
`info`, `proc`, and inline `links` when the host exposes those schema features.
Older connectors keep using the supported issue/todo/arch/spec/test kinds.

`PostToolUse` stores the Codex tool-call ID, normalized operation, timestamp,
success flag, and hashes of the input/result. User prompts are represented by
a one-way task digest. Raw prompts, shell commands, and tool results are not
stored. Free-form evidence strings cannot satisfy the guardrail.
Spec/arch IDs and kinds from structured Reqall results are retained as bounded
intent hints; record titles and bodies are not stored locally. Structured
error envelopes and still-running shell commands are not successful evidence.
Tools from unrelated MCP servers cannot satisfy Reqall milestones.

A narrow allowlist of non-executing repository inspection commands is
available before context. Test runners execute repository code and are not on
that allowlist. Unknown Bash commands, shell composition, interpreters, file
edits, Reqall write/delete/share operations, and the stateful
`sleep_candidates` audit are denied by default until context is complete.
Every local and MCP tool passes through the hook; unknown tool names default
to mutating, with only a small exact host/read allowlist. Reqall context and
read operations remain available so the agent can satisfy the contract.

Codex emits nested calls made through `functions.exec` as individual tool
events. The wrapper itself is therefore allowlisted, while each nested tool is
classified independently; the hook does not attempt to parse JavaScript
wrapper source. Its completion-only `functions.wait` companion is also safe;
tools that can write to a running process remain gated. Shell classification
accepts both the legacy `command` input
used by Bash-style tools and the current unified `exec_command` `cmd` input,
including the known `functions.exec_command` namespace. Unknown namespaces
remain default-deny even when their final segment resembles a safe host tool.

At `Stop`, observed work or an incomplete record write can trigger one
continuation. Reading and consulting specs alone stay quiet. The root owns
final persistence. A delegated report can prompt a one-time review without
creating a persistent obligation. Actual worker edits and tests still count.
A second incomplete stop reports the gap and ends the turn.
Set `REQALL_PERSIST_INTERVAL_MIN` to a positive number to space ordinary work
reminders across turns (default 0, no throttle). Pending intent and partial
saves still prompt. Set `REQALL_IDLE_PERSIST_INTERVAL_MIN` to enable occasional
chat-only decision reminders (default 0, disabled).

If a trusted `PostToolUse` result for a context operation clearly reports an
authentication, network, or upstream service outage, the current turn enters
bounded degraded mode. The hook records only an outage category, operation,
tool-call ID, and digests. It allows work to continue and lets `Stop` finish
without a continuation, while requiring the final response to disclose that
Reqall context and persistence did not run. Validation errors and ordinary
tool failures do not qualify. A new turn retries normally; if all context calls
later succeed in the same turn, normal persistence enforcement resumes.

## Guardrail State

Installed hooks write to:

```text
${PLUGIN_DATA}/reqall-guardrail/
```

When `PLUGIN_DATA` is unavailable, the CLI uses the safe project-local
fallback `.reqall/codex-guardrail/`, which is ignored by this repository.
State files are keyed by session plus turn/task, written atomically, protected
by short-lived cross-process locks, and rejected after eight hours by default.
Events carrying a turn ID never fall back to a different turn's current state,
so delayed tool results cannot complete a newer task's milestones.
Set `REQALL_GUARDRAIL_MAX_AGE_MS` only when a different bounded freshness
window is required.

After compaction or resume, the session's existing contract and intent IDs
are restored through `SessionStart`. Compaction hooks do not perform memory
writes or block compaction. New user tasks start fresh context evidence. Unfinished verification and
partial-save IDs survive in project-specific session buckets; successfully
verified work does not carry over. Retrieve related intent when continuing.

## Helper CLI

From a source checkout:

```bash
node ./scripts/reqall-codex-plugin.mjs project
node ./scripts/reqall-codex-plugin.mjs context --task "fix flaky auth retry"
node ./scripts/reqall-codex-plugin.mjs pre-edit --file src/auth.ts --task "fix flaky auth retry"
node ./scripts/reqall-codex-plugin.mjs document --tool edit --files src/auth.ts,tests/auth.test.ts --summary "tightened retry backoff"
node ./scripts/reqall-codex-plugin.mjs persist --task "fix flaky auth retry" --tests "npm test"
node ./scripts/reqall-codex-plugin.mjs review --scope open
node ./scripts/reqall-codex-plugin.mjs check --rule spec_tested
```

The helper prints a workflow checklist. The Check skill runs the server
report. The separate `reqall-guardrail check` command diagnoses local evidence.

After the current scoped package is published, the same commands are available
without a checkout using an explicit package selector:

```bash
npx --package @reqall/codex-plugin reqall-codex-plugin project
```

Marketplace installation does not add npm binaries to the user's `PATH`.
Bundled hooks therefore invoke the checked-in handler through `${PLUGIN_ROOT}`.

## Manual Guardrail Diagnostics

The hooks normally begin tasks and capture qualifying evidence automatically.
CLI mark commands are diagnostic only: a caller can fabricate their arguments,
so their entries never satisfy `check`. Only trusted `PostToolUse` hook
evidence qualifies.

```bash
node ./scripts/reqall-guardrail.mjs begin --task "fix auth retry" --session session-1 --turn turn-1
node ./scripts/reqall-guardrail.mjs mark-context --tool mcp__reqall__upsert_project --tool-use-id call-1 --session session-1 --turn turn-1
node ./scripts/reqall-guardrail.mjs mark-context --tool mcp__reqall__search --tool-use-id call-2 --session session-1 --turn turn-1
node ./scripts/reqall-guardrail.mjs mark-context --tool mcp__reqall__list_records --tool-use-id call-3 --session session-1 --turn turn-1
node ./scripts/reqall-guardrail.mjs status --session session-1 --turn turn-1
node ./scripts/reqall-guardrail.mjs check --session session-1 --turn turn-1
```

`check` exit codes are `0` for a complete contract or explicitly reported
degraded mode, `10` missing task, `11` missing context, `12` missing
persistence, and `13` stale state. Degraded output never says that the
guardrail passed; it directs the caller to disclose the unavailable memory
work. Mark commands return `14` for missing or invalid diagnostic metadata.

## Development

Requires Node.js 20 or newer.

```bash
npm test
npm pack --dry-run --cache /tmp/reqall-npm-cache
python <plugin-creator>/scripts/validate_plugin.py .
```

## Publish

```bash
npm publish --access public
```

## Project subscriptions (2026.9.10)

After trusted project binding, hooks subscribe once using
`session_id` as subscriber and poll only that project. Subscription state is
session-scoped, separate from task evidence. Project switches release the old
cursor before subscribing the new project. `SessionEnd` attempts cleanup within
its three-second budget; failed cleanup retains the cursor for retry on a later
session hook. Abrupt process termination cannot guarantee cleanup.

Automatic polling uses the existing optional `REQALL_API_KEY`. It never reads
Codex OAuth files. OAuth-only installations use the connected subscription tools
explicitly through the context skill; automatic polling/cleanup is unavailable
without a hook credential. Set `REQALL_SUBSCRIPTIONS=0` to disable automatic
polling. Set `REQALL_URL` to the self-hosted server base URL for hooks, which
append `/mcp`. An explicit `REQALL_MCP_URL` takes precedence as the full MCP endpoint
(loopback HTTP is also accepted). Redirects are refused to protect credentials.
Point the hooks and Codex MCP connection at the same server. These environment
variables only affect hook polling. A different server may use the same project
ID for unrelated records.

Polls request five events, use `ack: false` / `ack_cursor` on supporting servers,
and retain excess events locally for following turns. Rendered context contains
record/event IDs and actions, not record bodies or titles. Unknown subscription
tools disable polling once per session; transient failures retry next turn.
Old servers that ignore acknowledgement fields retain at-most-once semantics
on a lost response. Notifications are background context: fetch before relying
on them. Hooks supply a bounded `codex:<session>` label for writes whose
schema accepts `session_id`. The subscriber remains the raw session ID.
Only self events with that label or the exact legacy session ID are suppressed.
Ambiguous events remain visible, so older servers can echo this session's writes.

## Verified persistence (2026.9.10)

PreToolUse snapshots the work revision before outcome writes. Trusted results
retain record fingerprints, IDs, statuses and directed edges; Stop checks the
complete current batch. New observed work invalidates older batches. A selected
commitment is a same-ID intent upsert including the verified title and body.
Kind and status corrections alone cannot select intent or account for an
unrelated edit. Failed writes and mismatched returned statuses require recovery
even when a previous outcome passed verification.
CLI status/check are diagnostic, not acknowledgement overrides. State format 4
starts fresh when upgrading from earlier guardrail formats; upgrade in a new
thread after persisting active work.

Blocked/unexecuted calls and failed atomic edits are not work. Executed shell
commands with nonzero exits still count because they may have written files.
Plain `cat` is read-only; compounds, redirects and substitutions remain gated.
Git-only operational persistence noise is mitigated by the narrow bookkeeping contract below (tracked #4982).

## Project identity contract

Reuse the exact host-provided project identity throughout recall, work, persistence, and verification. Without a host binding, resolve: trimmed `REQALL_PROJECT_NAME` → network Git `origin` (final two path segments, trailing slash/`.git` removed) → explicitly labelled `project_name`/`project` prompt selection or retained session selection → nearest valid ancestor `.reqall.yml`/`.reqall.yaml` → nearest package identity (`package.json`, `go.mod`, `Cargo.toml` at each directory) → exact cwd-relative path within a known workspace → `.machine/<short-lower-hostname>/<os-user>`. Never infer identity from arbitrary slash tokens or an unconstrained directory basename. Labels accept `:`/`=` and plain, single/double-quoted, or backtick values; first labelled match wins, not synthetic report examples. Environment and network Git override retained selections at the next turn; mid-turn hooks reuse the bound identity. `REQALL_MACHINE_NAME` overrides the whole sanitized lowercase host segment (including deliberate dots); use the OS account, not USER/USERNAME.

Read regular UTF-8 metadata files ≤64 KiB. Reqall YAML supports simple top-level string `project` (preferred) or `name`, matching quotes and trailing comments; reject duplicate keys, malformed quotes, nested/complex values, booleans/null/numbers. Package identity is string `package.json.name` (valid `@scope/name` becomes `scope/name`), complete Go `module`, or simple quoted Cargo `[package] name`. Skip invalid/unreadable values. Automatic identities allow ASCII letters/digits/`_-.` in nonempty slash segments; reject absolute/drive/UNC/backslash/tilde and `.`/`..` segments. Search ancestors through the containing workspace root inclusive, otherwise filesystem root. `REQALL_WORKSPACE_ROOT` (cwd-relative or `~/` supported), else nearest regular `.reqall-workspace`, sets the boundary; resolve symlinks before containment, do not replace an invalid explicit root with a marker, and do not use an empty root-relative identity. Preserve all relative segments. Deliberate manual SLEEP targets override automatic discovery; account preferences may deliberately target `.user`.


## Git-only bookkeeping

A routine request to commit/push existing work does not itself create new durable
knowledge. Successful standalone `git add`, `git commit`, and `git push` calls
remain context-gated, but their trusted evidence is operational: they do not
advance the work revision, invalidate verified outcomes, or promote a trivial
turn to substantive work. Do not create duplicate records or a memory footer
solely for these operations; useful commit references may update an existing
substantive record.

This exemption is deliberately narrow. Failed calls, compound shell commands,
Git aliases/global options, merge/rebase, tests, edits and unknown tools retain
conservative classification. Substantive requests still require persistence,
as do findings or decisions discovered during bookkeeping. Pending outcomes and
selected commitments survive Git-only follow-up turns and must be reconciled.
The classifier sees tool calls, not hidden Git-hook side effects: report and
persist substantive edits or verification performed by a Git hook. Tracker
administration is not automatically exempted by this mitigation.
