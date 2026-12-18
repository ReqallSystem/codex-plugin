---
name: check
description: On request, check Reqall links between specs, implementation and tests, investigate gaps and propose evidence-backed repairs for approval.
---

# Check project links

Run only when requested. A passing rule means the graph contains a qualifying
link. It cannot establish implementation quality or a passing test run.

## Read the report

1. Inspect the connected tool schema. If `reqall:check_project` is unavailable,
   say so and stop. Never simulate the server check with record and link lists.
2. Use the explicit operation target or the exact host-bound project. If neither
   exists, use the [context identity contract](../context/SKILL.md#project-identity-contract).
3. Run `reqall:check_project` with `project_id` or, when its schema supports
   it, pass `project_name` directly. If both are supplied they must match.
   Resolve a required missing ID with `reqall:upsert_project`. Pass `rule`
   only if requested.
   Supported rules include `spec_implemented`, `spec_tested`, `spec_unblocked`,
   `work_implements` and `spec_open_implemented`. Report initial per-rule counts.
   Results depend on read access. On a view-only project, report and stop.
   Stop and report any write refusal due to permissions or plan limits.
4. Group findings by record, prioritize `should` over `info`, inspect up to
   ten records and report how many remain. Read each record and its links
   with `get_record` and `list_links`. Read every `blocked_by` record. If
   `blocked_by_total` is larger, page through all incoming `blocks` links.
   Mark only the specific gap named by an open blocker as tracked. Investigate
   any remaining findings on that spec separately.
5. Search the target project. Confirm that the local checkout belongs to that
   project before using its commits or tests. An explicit operation target
   alone cannot establish that match. If uncertain, use verified target
   records, pull requests or recorded runs only. Report unavailable evidence
   and leave the finding unresolved if those sources are insufficient.
   Never infer missing work from a different or unavailable checkout.
   A general test result cannot establish coverage of a specific spec.

## Interpret evidence

For resolved or active specs, look for incoming `implements` and `tests`.
A test can cover the spec directly or via one implementing record. Resolved
todos and issues qualify, as do active or resolved architecture records,
work logs of any status and info, proc or test records unless inactive.
Spec-to-spec links describe hierarchy. Inactive and archived specs are outside
the normal coverage check. Use the server's findings for open specs.

| Finding | Proposal |
| --- | --- |
| Existing evidence record | Link work → spec with `implements`, or test → spec or durable implementation with `tests`. Avoid targeting a temporary work log that SLEEP can remove. |
| Concrete evidence without a record | Create a resolved todo or a test naming the proof and link it. |
| Missing implementation or test | Create an open todo that `blocks` the spec. Leave the real gap visible. |
| Misclassified record | Correct the kind or status by ID. A status change cannot establish coverage. |
| Follow-up mislabelled as a blocker | Verify a new `related` link before removing the approved `blocks` link. |
| Cancelled or superseded spec | Use inactive for cancellation or archived with `related` to the replacement for supersession. |
| Finished open spec | Propose resolved only with linked evidence and if the project closes specs. |
| Ambiguous or correct as written | Explain why and leave it alone. |

## Confirm and verify

- Show evidence, proposed changes, record IDs, destination project and readership.
  Ask once for the proposed batch before writing. Apply only approved changes.
  If duplicate recovery would update an existing record outside the approval,
  show its ID, proposed changes and audience and ask again before writing.
  Leave declined changes untouched. Obtain explicit permission for
  any wider disclosure of private evidence. Never add links solely to clear
  findings. Never delete records. Only use `delete_link` for a specifically
  approved blocker replacement.
- Complete the normal context calls including `search` and open `list_records`
  before mutation. Follow the [write rules](../persist/references/writes.md)
  for attribution, redaction and `duplicate_candidate`. Use `upsert_record` with
  inline links only when supported. Otherwise use `upsert_link`, also for two
  existing records. Check each result. Repair failed links without recreating
  a saved record. For metadata repairs send just the ID, corrected kind or
  status and supported attribution. Follow [persistence verification](../persist/SKILL.md#save-and-verify)
  for exact record, link and project readbacks. For link-only changes read
  the source's outgoing `list_links` through all pages and verify endpoints
  and relationship. Check that a removed link is absent before claiming success.
- Run `check_project` again with the same scope. Report per-rule counts before
  and after, all changed records and links, tracked gaps, declined proposals,
  failures and work left. A declined change stays untouched. Do not write a
  separate record just to log a Check run.
