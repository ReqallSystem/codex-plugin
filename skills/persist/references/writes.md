# Writing Reqall records

- Search the destination project and kind before creating a record. Check
  recent outcome IDs supplied by the hook. Read matches with `get_record`,
  preserve their useful content and update the same item by ID. Skip unchanged
  work that is already verified.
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
