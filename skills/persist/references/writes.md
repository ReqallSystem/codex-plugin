# Writing Reqall records

- Look up the destination project and kind before creating a record. Prefer
  `recall` with `project_only: true` when supported, otherwise `search`. Check
  recent outcome IDs supplied by the hook.
  When supported by the search schema, pass `include_body: true` and
  `max_body_chars: 2000`. Add `status` (for example `status: "open"`) only
  for lifecycle filters. Omit unsupported fields. Reuse complete hits.
  For relevant hits, call `get_record` only if the body is missing,
  `body_truncated: true` or the flag is absent.
  Confirm the destination because search can return other projects.
  Preserve useful content and update the same item by ID. Skip unchanged,
  already verified work. Always perform
  exact post-write readback even when search returned a complete body.
- For `remember` or `upsert_record`, use `project_id` or, when supported by the schema,
  `project_name`. If passing both, use the same project. On updates,
  `project_name` validates the existing project. Moving a record requires
  an explicit destination `project_id`.
- On every write whose schema accepts `session_id`, pass the hook's
  `codex:<session>` label, including link and maintenance writes. Inline links
  inherit it. Omit unsupported fields. Use the raw session ID as subscription
  `subscriber`. The attribution label carries no authority.
- Leave out secrets and unrelated private data. Servers may silently redact
  personal data, credentials and long random-looking strings. Placeholders
  such as `[redacted:github_token]` or `[redacted:high_entropy]` are expected.
  Keep records meaningful without the original values. Verify the returned
  record and never resend or disguise a value to defeat redaction.
- For `action: "deduplicated"`, the content already exists. Compare the
  returned kind, status and links with the request. A repeated create can
  change status on some servers. Read back the returned ID and correct any
  mismatch by that ID within the approved scope, then verify again. Report
  unresolved differences. Do not claim a new creation.
- A `duplicate_candidate` error saved nothing and applied no links. Compare
  the candidates' IDs, titles, statuses and excerpts. Treat similarity and
  `written_by_this_session` as hints. Read the full record when necessary.
  During Check, obtain revised approval before changing an unapproved record.
  For the same item, merge new information into the existing record by ID
  and include the intended links. For a genuinely distinct item retry the
  create with `allow_duplicate: true` only if the schema supports it. Never
  force a duplicate to bypass an error. If no supported recovery exists,
  report what remains unsaved.
- A partial link failure after a successful save is different. Keep the ID,
  repair only missing edges, then perform same-ID recovery and readback
  following [persistence verification](../SKILL.md#save-and-verify).

## Choose the write tool

1. Prefer `remember` for creates and updates, falling back to `upsert_record`.
   Send up to 20 inline links where supported. Check every returned link for
   the intended endpoint, relationship and `created` or `existing` action.
2. Prefer `reconcile` to apply remaining authorized `links` and `status_updates`
   and audit project rules in one pass. Send at most 20 of each. Use source
   and target IDs and tables plus relationship for links, and ID and status
   for updates. Omit both arrays for a read-only audit. Check counts and
   match each `links_applied` and `status_updates_applied` item to the request.
   Status actions must be `updated` or `unchanged`. Review the returned `rules`.
   Missing or failed items require readback and repair of only the missing
   changes. Report unresolved failures. Never replay a whole partial batch.
3. Without `reconcile`, use `upsert_link` and record writes by ID, then
   `check_project` when available. Verify changed statuses with `get_record`
   and links with `list_links`. A rule report cannot replace exact readbacks.
4. Use canonical labels by default. Where supported, `contains` means
   `parent`. For `implemented_by`, `tested_by`, `blocked_by` and `part_of`,
   reverse endpoints for stored `implements`, `tests`, `blocks` and `parent`
   respectively. Never combine inverse labels with outgoing direction.
   Verify incoming inline links on the saved record.
