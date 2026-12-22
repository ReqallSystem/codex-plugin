# Reqall Memory Autopilot For Codex

Reqall has two mandatory goals on non-trivial work:

1. Inject relevant context from prior records before implementation.
2. Persist completed work before ending the turn.

Do this automatically. Do not wait for the user to ask.

## Tools

Use the Reqall MCP tools exposed by the host. Tool names may be displayed
with host-specific prefixes, but they correspond to these operations:

- `reqall:search`
- `reqall:upsert_project`
- `reqall:remember`, `reqall:reconcile` (when available)
- `reqall:upsert_record`
- `reqall:get_record`
- `reqall:list_records`
- `reqall:list_projects`
- `reqall:upsert_link`
- `reqall:list_links`
- `reqall:impact`
- `reqall:recall`, `reqall:unfinished`, `reqall:implications` (when available)
- `reqall:check_project` (when available, on request)
- `reqall:dream_sample` (when available, on request)
- `reqall:sleep_candidates`
- `reqall:sleep_apply`
- `reqall:delete_record` (only if user explicitly asks)
- `reqall:delete_link` (only if user explicitly asks)
- `reqall:delete_project` (only if user explicitly asks)
- `reqall:share_project`
- `reqall:revoke_share`
- `reqall:list_shares`

## Skills

Use the bundled skills when available:

- `reqall:context` - initialize the project and gather relevant context
- `reqall:intend` - record agreed behavior or architecture before implementation
- `reqall:document` - capture one meaningful tool action or work item
- `reqall:persist` - persist all meaningful session outcomes
- `reqall:triage` - classify and prioritize incoming issues or requests
- `reqall:review` - review and update open records
- `reqall:check` - on request, investigate missing links between specs, work and tests
- `reqall:dream` - on request, sample project memory and propose practical and wild dream records
- `reqall:sleep` - run knowledge-graph maintenance

The automatic flow below is still mandatory even when skills are not exposed
by the current host.

## Trigger Policy

Apply the full memory flow for non-trivial requests:

- code edits
- bug fixes
- refactors
- migrations
- architecture or specification decisions
- test or build work

Skip or minimize for trivial requests:

- greetings
- simple Q&A
- formatting-only output
- one-line informational asks

## Lifecycle Hooks And Guardrail

When the plugin hooks are trusted, they enforce this flow automatically:

1. `UserPromptSubmit` starts session/turn/task-isolated state and injects the
   context contract.
2. `PreToolUse` sees every local and MCP tool, treats unknown tools as
   mutating, and denies mutations until successful `upsert_project`, `recall` or `search`,
   and `unfinished` or open `list_records` calls are observed.
3. `PostToolUse` sees the same tool stream and captures concrete Reqall
   tool-call IDs plus mutation/test evidence without storing raw commands or
   results.
4. `SubagentStart` and `SubagentStop` share status and capture notes; the root
   agent remains responsible for final persistence.
5. `Stop` requires a successful current-revision outcome via `remember` or `upsert_record` followed by exact
   `get_record`, outgoing `list_links`, and project `list_records` verification. Links and SLEEP operations are supplemental. It continues an
   incomplete turn at most once.

Do not replace concrete tool evidence with free-form claims. Manual
`mark-context`, `mark-document`, and `mark-persist` commands are diagnostic
only and never satisfy the guardrail, even when they receive a tool-looking
identifier. Only evidence emitted by the trusted `PostToolUse` hook qualifies; trusted
`PreToolUse` captures the work revision before each outcome write.
Use `reqall-guardrail status` or `reqall-guardrail check` for diagnostics.

Before context is complete, Bash uses a conservative read-only allowlist.
Only non-executing repository inspection may proceed. Test runners execute
repository code and are denied along with unknown commands, shell composition,
interpreters, and write-capable commands. Unknown local and MCP tools are also
denied unless they are on the small exact host/read allowlist. The
`functions.exec` wrapper is allowed because Codex emits its nested tool calls
individually for hook enforcement; do not infer safety by parsing wrapper
source.

A failed context call enters bounded degraded mode only when its trusted
`PostToolUse` result clearly identifies authentication, network, or upstream
service unavailability. The state stores an outage category and digests, not
raw error text. Work may continue, `Stop` does not force a continuation, and
the final response must disclose that Reqall context and persistence did not
run. Ordinary validation or application failures remain blocked. Each new
turn starts fresh, and successful context calls restore the normal persistence
contract.

Lifecycle hooks require a system `node` executable at version 20 or newer. A
marketplace or source plugin install does not install Node or enforce the npm
`engines` field. If the command is missing, the hook command fails and the
host cannot provide automatic enforcement. Standalone Reqall MCP setup does
not require Node. If hooks are unavailable or untrusted, the Phase A and Phase
B workflow below is still mandatory.

## Phase A: Automatic Context Injection

Run this before editing files or running substantial commands.

1. Reuse the authoritative host-provided project identity throughout the turn.
   Without a host binding, follow this policy:

Reuse the exact host-provided project identity throughout recall, work, persistence, and verification. Without a host binding, resolve: trimmed `REQALL_PROJECT_NAME` → network Git `origin` (final two path segments, trailing slash/`.git` removed) → explicitly labelled `project_name`/`project` prompt selection or retained session selection → nearest valid ancestor `.reqall.yml`/`.reqall.yaml` → nearest package identity (`package.json`, `go.mod`, `Cargo.toml` at each directory) → exact cwd-relative path within a known workspace (`REQALL_WORKSPACE_ROOT` or `.reqall-workspace`) → `.machine/<short-lower-hostname>/<os-user>`. Never infer identity from arbitrary slash tokens or an unconstrained directory basename. Labels accept `:`/`=` and plain, single/double-quoted, or backtick values; first labelled match wins, not synthetic report examples. Environment and network Git override retained selections at the next turn; mid-turn hooks reuse the bound identity. `REQALL_MACHINE_NAME` overrides the whole sanitized lowercase host segment (including deliberate dots); use the OS user account, not USER/USERNAME.

Read regular UTF-8 metadata files ≤64 KiB. Reqall YAML supports simple top-level string `project` (preferred) or `name`, matching quotes and trailing comments; reject duplicate keys, malformed quotes, nested/complex values, booleans/null/numbers. Package identity is string `package.json.name` (valid `@scope/name` becomes `scope/name`), complete Go `module`, or simple quoted Cargo `[package] name`. Skip invalid/unreadable values. Automatic identities allow ASCII letters/digits/`_-.` in nonempty slash segments; reject absolute/drive/UNC/backslash/tilde and `.`/`..` segments. Search ancestors through the containing workspace root inclusive, otherwise filesystem root. `REQALL_WORKSPACE_ROOT` (cwd-relative or `~/` supported), else nearest regular `.reqall-workspace`, sets the boundary; resolve symlinks before containment, do not replace an invalid explicit root with a marker, and do not use an empty root-relative identity. Preserve all relative segments. Deliberate manual SLEEP targets override automatic discovery; account preferences may deliberately target `.user`.


Project selection changes apply to future work only; no record migration is performed.

2. Call `reqall:upsert_project` with that exact name and store `project_id`.
3. When the server offers `reqall:recall`, call it with the user task as
   query and the project name. It returns the relevant records with bodies
   and linked records, and nothing when nothing is relevant: say so and
   proceed, do not retry with `search`.
   Otherwise call `reqall:search` using the user task as query and the
   project name as hint.
   When supported by the search schema, pass `include_body: true` and
   `max_body_chars: 2000`. Add `status` (for example `status: "open"`) only
   for lifecycle filters. Omit unsupported fields. Reuse complete hits.
   For relevant hits, call `get_record` only if the body is missing,
   `body_truncated: true` or the flag is absent.
4. When the server offers `reqall:unfinished`, call it with `project_id` to
   surface blocking, blocked, open and unverified work. Otherwise call
   `reqall:list_records` with `project_id` and `status: "open"`.
   If supported, separately list all pages of `kind: "proc"` without a
   status filter. Skip inactive and archived procedures. Read and follow
   applicable procedures within the user's scope. Restore them after resume
   or compaction as needed.
5. If touching a specific file or component, perform an additional `search`
   for the literal path or exact identifier before editing.
6. Apply the same search options and body checks to pre-edit lookups.
7. If changing existing tracked behavior, call `reqall:implications` when
   the server offers it. Otherwise call `reqall:list_links` and
   `reqall:impact`.
   Use `direction: "semantic"` on `impact` when supported by its schema
   so specs traverse `implemented_by`, `tested_by`, `blocks` and `contains`,
   and list `related` records one hop out without following them further.
   Otherwise omit direction.
8. Proceed with implementation using this context.
   For agreed new behavior or architecture, first reuse or create a spec/arch
   with `reqall:intend`. Skip intent records for routine fixes and chores.

## Incremental Documentation

After meaningful edits, build/deploy commands, migrations, configuration
changes, or verification:

1. Note touched files and behavior changes.
2. Capture completed work, verification evidence, and unresolved risks.
3. Draft Reqall-ready records while the details are fresh.
4. Reuse these notes during final persistence.

Skip read-only, no-op, and formatting-only actions.

## Phase B: Automatic Persistence

Run this before the final user-facing answer.

1. Enumerate distinct work items completed in the turn. Include procedures
   established, corrected or retired, even if no code changed.
2. For each meaningful item, prefer `reqall:remember` (fallback `reqall:upsert_record`) with appropriate
   `kind`, `status`, `title`, and `body`.
3. Include clear links inline where supported. Prefer `reconcile` for remaining
   links and authorized status updates plus the rule audit. Inspect each
   applied result and returned rules. Otherwise use separate `upsert_link`
   and record writes and check with `check_project` when available.
4. If verification was run, persist test/build evidence as `kind: "test"`.
5. Persist unresolved follow-ups as open records.
6. Run `reqall:list_records` to sanity-check persisted/open items.
7. In the final response, briefly report what was persisted and any
   remaining open follow-ups.

Never rely on the user to remind you to persist.

Reconcile agreed intent with the actual outcomes: `implements` for completed
work, `tests` for verification, and an open follow-up linked with `blocks`
for remaining gaps. Use `work`, `info`, `proc`, and inline `links` only if the host's
Reqall tool schema supports them; otherwise retain the defaults below.
The final outcome write must follow the latest mutation/test, and verification
must follow the latest record write. An open spec/arch intent write alone is
not final persistence.

## Classification Defaults

- Bug fixed -> `kind: "issue"`, `status: "resolved"`
- New unfixed bug -> `kind: "issue"`, `status: "open"`
- Completed implementation -> `kind: "todo"`, `status: "resolved"`
- Follow-up task -> `kind: "todo"`, `status: "open"`
- Architecture decision -> `kind: "arch"`, `status: "resolved"`
- New or updated spec -> `kind: "spec"`, `status: "open"`
- New test scenario -> `kind: "test"`, `status: "open"`
- Agreed architecture awaiting implementation -> `kind: "arch"`, `status: "open"`
- Temporary progress -> `kind: "work"`, active until resolved
- Lasting reference -> `kind: "info"`, active
- Recurring procedure -> `kind: "proc"`, active until inactive
- Speculative Dream proposal (on request only) -> `kind: "dream"`, `status: "open"` (kept as `active` in SLEEP)
- Test/build evidence -> `kind: "test"`, `status: "resolved"` when final,
  or `status: "active"` when ongoing
- Trivial/no-op -> skip

## Title Conventions

- Issues: `BUG:`, `TASK:`, `BLOCKER:`
- Specs/architecture: `SPEC:`, `ARCH:`, `API:`, `AUTH:`, `DATA:`, `UI:`
- Procedures and progress logs use `PROC:` and `WORK:`
- Dreams use `DREAM:` (practical/counterfactual) and `WILD:` (speculative leap)
- Features/refactors: `FEAT:`, `REFACTOR:`
- Verification: `TEST:`

## Procedures and writes

Keep one procedure per recurring action, written as numbered steps or
pseudocode. Search first, correct steps by ID, and set obsolete procedures
inactive. Fall back to info if supported, otherwise keep the steps in an
appropriate outcome. Standing rules belong in project instructions.

For `remember` or `upsert_record`, use `project_id` or, when supported by the schema,
`project_name`. If passing both, use the same project. On updates,
`project_name` validates the existing project. Moving a record requires
an explicit destination `project_id`.

Look up matches before creating any record. Prefer project-scoped `recall`
when supported and fall back to `search`. Use the supplied `codex:<session>` label
on every write whose schema accepts `session_id`. Inspect `duplicate_candidate`
with get_record. No record or links were saved. Merge the same item by ID,
preserving its details. Only retry a distinct item with `allow_duplicate: true`
when supported. Compare deduplicated results with the requested kind, status
and links. Correct mismatches by ID within the approved scope and verify.
Omit secrets and unrelated private data. Accept automatic
redaction, including `[redacted:high_entropy]`, without trying to restore it.
See [write rules](skills/persist/references/writes.md).

## Check on request

Use [Check](skills/check/SKILL.md) only when requested. Use
`project_id` or, when its schema supports it, `project_name` for a read-only audit.
Prefer `reconcile` without links or status updates, falling back to
`check_project`. If neither is available, say so and stop.
Investigate evidence and blockers, show the
proposed changes and audience, and ask before writing. Only apply approved
changes. Confirm the checkout matches the target before using local evidence.
Ask again if recovery would change an unapproved record.
Never invent a link or write a filler record. Use the post-write `reconcile` rules or rerun the same check
and report counts before and after. Use review for open-record triage.

## Dream on request

Use [Dream](skills/dream/SKILL.md) only when requested. Call `dream_sample`
without calling `upsert_project` first; if `dream_sample` is unavailable, say
so and stop. Never request `include_dreams: true` outside Dream and SLEEP.
When `project.can_write` is `true`, complete normal context calls before
saving `dream` records with `related`-only links; skip `duplicate_candidate`
without passing `allow_duplicate: true`, never edit non-`dream` records, and
never pull cross-project material into shared or public projects. Speculative
`dream` writes do not cover substantive code edits or satisfy intent commitments.

## Safety

- Prefer status transitions (`open` -> `resolved` or `archived`) over
  deletion.
- Use destructive record, link, or project deletion only on explicit user
  request.
- Share or revoke project access only when the user's request authorizes that
  permission change.
- If Reqall MCP is unavailable, continue the user task and state clearly
  that automatic context or persistence could not run.

## Verified persistence additions (2026.9.10)

Consulted spec/arch reads are hints, not commitments. Select agreed existing
intent with a same-ID record write including its verified title, body, kind and
status. A kind or status correction alone selects no new intent and cannot
cover an unrelated edit. Written commitments
require outcome → intent `implements` or open gap todo → intent `blocks` edges.
Every current-revision outcome needs exact record and complete outgoing link
readback; inspect all pages. Then list records scoped to the project.
Empty complete link lists are valid. Separate links need proof at their current
outcome source, or incoming proof at the target when that source is not current.
Explicit inline incoming requests retain incoming verification. Missing reads
require reads, not new records or invented links. Capture substantive discoveries
during recovery; mechanical verification alone does not establish useful coverage.
Check every inline link result (`created` / `existing`); errors, missing entries,
or count mismatches are partial saves. Use explicit direction/endpoint tables
and at most 20 inline links, only when the host exposes them. Never recreate a
saved record after a link failure: repair, read back, recover via same-ID record write,
and verify again. Pending work survives turns in project-isolated session state.

Automatic subscriptions use an explicitly configured REQALL_API_KEY and release
on SessionEnd. OAuth-only sessions use exposed tools explicitly. Account-level
actor=self is insufficient for own-session filtering; retain ambiguous updates.
SLEEP may expose work_review candidates and promote/discard; use only supported
operations and preserve durable knowledge.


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
