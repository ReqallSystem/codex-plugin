# Feature list v5 review — 2026-12-22

Version 2026.12.4 follows `../plugins/doc/FEATURES.md` and the sibling server's
`mcp/intent.ts` and `lib/record-writes.ts`. The connected schema exposed only
primitive tools. The suite uses local fixtures for intent tools, including
inverse links, partial results, status readbacks and read-only audits.
Live validation of all five together remains open.

# Feature list v3 review — 2026-12-16

Compared the December feature list in `../plugins` with changes since the
October project naming update in `../claude-plugin`. The Codex source version
is 2026.12.2. The [README](README.md#capability-status) describes coverage
and which steps depend on agent judgment or server support.

The local suite exercises real Codex hook subprocesses with fixture inputs.
It covers read-only Check, procedure lookup separate from open work, duplicate
recovery guidance, redacted readbacks, session labels, project isolation,
status-only closures and bounded reminders. Package checks cover skill
metadata and relative references. The Check helper prints instructions only.

The follow-up to the local Claude review replays read-only delegation across
turns, worker writes, declined approval requests, metadata maintenance and
standalone link repair. Regression cases also cover failed writes after
verification, JSON text errors, mismatched duplicate statuses, echoed session
labels and SLEEP summary reuse. The mismatched status is a compatibility
fixture. The sibling server source updates an explicitly requested status
on exact repeats.

The connected tool schema during this review lacked `check_project`, `proc`,
`info`, `allow_duplicate` and write attribution. Before a release, exercise
Check on a supporting server with an open blocker, a missing test and a
declined correction. Confirm the report changes only for approved repairs.
Also verify procedure recall after compaction and update a stale step by ID.
No live installation or publication was performed.

---

# Hermes port — 2026-09-10

Prepared source version 2026.9.10 from the Hermes evaluation. Implemented typed
persistence verification through trusted Codex tool events, execution-aware
activity, explicit prompt fallback, tightened skill contracts and optional-key
subscriptions. No install, marketplace, publication or host credential changes.

The current [official hook reference](https://learn.chatgpt.com/docs/hooks)
supports command SessionEnd hooks with a maximum three-second timeout. Cleanup
uses that event; Stop remains the per-turn persistence gate. MCP tool hooks do
not emit nested lifecycle events and cannot implement this evidence ledger.

Subscriptions use existing explicit credentials only. OAuth-only automatic
polling and exact self-session filtering need additional host/server support.
The checked server source (`../reqall_net/server/src/mcp/subscriptions.ts` and
`lib/project-events.ts`) provides acknowledgement cursors but only account-level
actor identity. Keep ambiguous events rather than suppressing concurrent edits.
Offline fixtures validate the client contract; they are not a live auth or
production server compatibility claim. Unknown tools disable the feature once
per session; older servers ignoring ack fields retain at-most-once delivery.

State format 4 retains only typed metadata/fingerprints and event IDs/actions.
Unfinished reconciliation carries across turns in project-specific buckets;
context evidence remains isolated. Run live install/login/compaction/end tests
before release. The existing Git-only persistence-noise issue remains open.

Verification for 2026.9.10: all 58 regression tests pass, including real hook
processes against an isolated loopback MCP server. All seven skills and the
plugin manifest validate; npm pack dry-run includes both new runtime modules;
git diff --check passes. Nested hook tests stall under this machine's sandbox
process isolation, so the successful suite ran outside that sandbox with
subscription credentials disabled except for the explicit loopback fixture.

---

# Reqall Codex plugin evaluation — 2026-09-04

The plugin retains a suitable Codex integration architecture. This audit
updates the source to **2026.9.1**, with the fixes below. It compares the
checked-out Claude plugin **2026.9.2**, installed Codex **0.153.2**, current
official documentation, and the **0.153.3** release notes. That hotfix lists
model catalog and async-question guidance changes, rather than a new plugin
contract. Runtime verification here uses 0.153.2; it is not a claim of a full
end-to-end run on 0.153.3.

## Findings and fixes

| Finding | Result |
| --- | --- |
| Plugin manifest and lockfile advertised 2026.8.0 while npm advertised 2026.9.0 | All release metadata now agrees on 2026.9.1; regression test prevents drift. |
| Any MCP server with a matching operation suffix could satisfy context/persistence | Require a Reqall namespace; preserve legacy bare names and connector/plugin prefixes. |
| Structured failures could be counted as success | Check structuredContent and JSON text envelopes; running shell handles do not qualify as completed success. |
| A prior write and list could satisfy Stop after later edits/tests | Require an outcome after the latest work and verification after the latest successful record write. |
| No equivalent to Claude's agreed-intent workflow | Add a small intend skill; reuse spec/arch, link outcomes and unresolved gaps, skip routine chores. |
| Compaction restored only a generic instruction | Restore saved contract and bounded intent IDs on SessionStart compact/resume without resetting evidence. |
| Newer Reqall kinds and inline relationships absent from skills | Use work/info/inline links only when the current host schema supports them; retain compatible fallback kinds. |
| Review skill omitted a context milestone | Search for the review scope before any record mutation. |

Intent tracking uses only successful structured spec/arch results. It retains
IDs and kinds, not record bodies or titles. Tracking a read is a hint that a
record may matter; the agent must still read its criteria and determine which
intent belongs to the task. New user tasks do not inherit old evidence or IDs.

## Current Codex capabilities and Claude comparison

The existing default hook path and synchronous handlers remain appropriate.
Codex offers MCP tool hooks, but those calls do not emit lifecycle callbacks
and require an already-connected server. Adopting them would bypass the
evidence contract rather than improve it. Async handlers can finish out of
order, so context, evidence capture, and final checks stay synchronous.

Compaction recovery belongs in SessionStart with source compact. PreCompact
and PostCompact cannot inject model context; blocking compaction would stop
work. Claude's ExitPlanMode-specific trigger is therefore not copied:
agreed intent is guided by the prompt contract and skill. Codex currently
skips prompt/agent handler types. [Official hook reference](https://learn.chatgpt.com/docs/hooks).

The registered Reqall app remains the interactive connection. Native HTTP
MCP OAuth and the optional bearer environment override remain supported;
no Claude credential-file helper is needed. The current host's Reqall schema
exposes six record kinds and separate upsert_link calls, even though the
Claude reference describes newer work/info/inline-link capabilities.
[Official MCP reference](https://learn.chatgpt.com/docs/extend/mcp).

Skills retain Codex SKILL.md plus agents/openai.yaml metadata. Existing
explicit-only policies remain unchanged. The new intend skill allows
implicit invocation and uses a schema-aware workflow. No Claude userConfig,
allowed-tools list, model pin, or plugin agent file is copied into Codex.
[Build plugins](https://learn.chatgpt.com/docs/build-plugins),
[build skills](https://learn.chatgpt.com/docs/build-skills).

## Verification

- `npm test`: 39 passing tests, including intent recovery/isolation,
  structured failures, unrelated MCP tools, persistence ordering, and package
  metadata/reference checks. Child-process tests run outside the restricted
  Codex sandbox because its process isolation caused the baseline to stall.
- Plugin manifest validation with the installed plugin-creator validator.
- All seven skills pass the installed skill-creator validator. Package
  dry-run includes the new skill and audit document; whitespace checks pass.
- Local CLI confirms plugin marketplace upgrade/add/list and current MCP
  authentication options. [Latest release notes](https://learn.chatgpt.com/docs/changelog).

## Release and remaining boundaries

These are source changes, not a publication or replacement of the installed
Reqall cache. Release through the existing Reqall marketplace, refresh its
snapshot, reinstall, review `/hooks`, and start a new thread to pick up the
updated skills and scripts. No marketplace configuration was edited.

An isolated live install/login/compaction evaluation on the target Codex
release remains a release check. The deterministic suite invokes real hook
processes with fixture events; it does not prove model compliance or live
OAuth behavior. Hosted tool paths can bypass hooks, and digest-only evidence
cannot prove that every meaningful outcome was represented accurately.
Model-driven evaluation cases should cover normal work, intent reuse,
compaction, tool failure, interruption/resume, and unavailable Reqall.

## Subscription parity follow-up — 2026-09-12 (#5403)

Rechecked with installed `codex-cli 0.154.0`. `codex mcp --help` exposes
configuration/login commands, but no command for invoking a connected MCP tool.
The [official hook reference](https://learn.chatgpt.com/docs/hooks) documents
MCP tool hooks on existing connections, without nested lifecycle events, and
explicitly excludes `SessionEnd`. No supported command-hook OAuth bridge was
identified. Do not read host OAuth storage, spawn an agent to borrow its
credentials, or replace trusted persistence hooks with MCP tool hooks.
The current session's Reqall connector exposes no subscribe/poll/unsubscribe
tools; that observation is session-specific, not a claim about every host.

Read-only inspection of `../reqall_net/server/src/mcp/subscriptions.ts` found
`eventSchema` and `serializeEvent` return event IDs, project IDs and `actor`
(`self` means the account), but no originating session or request identity.
Current event IDs alone cannot identify which session caused a write. Local
source inspection is not verification of the production deployment.

Completed local safeguard: suppress only an event with both `actor: self` and
an exact nonempty session-ID match. Retain missing/unknown/other actor identity,
other sessions' writes and later writes to the same record. Never infer ownership
from record IDs. This is forward-compatible defensive filtering; it does not
make today's server emit session attribution.

Requirements to unblock full parity (proposed upstream contracts):

- Host transport: a supported bounded invocation channel from command hooks to
  the existing authenticated connection, including advisory SessionEnd cleanup,
  or a server-managed expiring lease with an explicitly agreed cleanup lifecycle.
  It must preserve project/session binding and fail without affecting core
  context/persistence. This is not available through the inspected CLI surface.
- Server attribution: bind an originating session/request identity to each
  successful mutation and propagate it through event creation/serialization.
  Alternatively, return the exact event IDs caused by a successful mutation so
  trusted PostToolUse can correlate them. Cover link/SLEEP/move operations and
  multi-event writes; never equate account identity with a session.
- Connector exposure: advertise subscription tools and their acknowledgement
  fields to OAuth clients. Capability detection must preserve older-server
  fallback behavior.
- Integration acceptance: two sessions on one account editing the same record
  must see each other's changes; own writes are suppressed only with exact
  evidence. Test project switching, retries, lost responses/acknowledgements,
  compaction, cleanup failure, and abrupt termination. Run the live OAuth
  evaluation in #4832 before claiming parity or release readiness.

The explicit-key transport remains available. Full #5403 is still open pending
these host/server dependencies; no server, host configuration, or installed
plugin was modified in this evaluation.
