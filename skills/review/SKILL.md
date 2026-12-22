---
name: review
description: Interactively review and triage open Reqall records for the current project.
---

# Review Open Records

Before writing, follow the [Reqall write rules](../persist/references/writes.md)
for session_id, redaction, record reuse and duplicate_candidate recovery.

Walk through open records for the current project and update them based on
user input.

## Workflow

1. Identify the project and call `reqall:upsert_project`.
   Prefer `reqall:recall` (fallback `reqall:search`) for the requested review scope before changing records.
2. Prefer `reqall:unfinished` for priorities. For exact filters, full enumeration
   or older servers, fetch records with `reqall:list_records` using `project_id` and
   `status: "open"`. Apply a `kind` filter if the user requested one.
3. Present records by kind, title, and status. Call `reqall:get_record` when
   full body details are needed.
4. Identify stale, duplicate, superseded, or still-actionable records.
5. Ask whether each record should be resolved, archived, updated, or linked.
6. Apply content or kind updates with `reqall:remember` (fallback `reqall:upsert_record`). For metadata corrections send
   just the ID and corrected status or kind plus supported attribution.
7. Prefer `reconcile` for approved links and status updates. Otherwise use
   separate record writes and `reqall:upsert_link`. Verify each change.
8. Use destructive deletion only when the user explicitly asks.
9. Summarize records updated, resolved, archived, linked, and still open.

## Helper Command

```bash
reqall-codex-plugin review --scope open
```


## Record and link verification contract

Use only fields and kinds exposed by this host. For inline links on
`remember` (fallback `upsert_record`), set `target_id`, `target_table` (`records` or `projects`),
`relationship`, and explicit `direction`. Outgoing means this record → target;
incoming means target → this record. Cap each inline batch at 20 links.
Check record success and every link result: `created` / `existing` succeed;
`error`, missing results, or mismatched counts mean partial persistence.

Read back saved IDs with `get_record`; check project, body, kind, and status.
Read outgoing `list_links` with explicit `entity_type: records`, following
all pages to `total`; verify both endpoint tables/IDs and relationships.
Also read incoming links when an explicitly requested incoming edge needs proof.
For separate `upsert_link`, supply `source_table`, `source_id`, `target_table`,
`target_id`, and `relationship`; reverse endpoints for incoming links.
After uncertain results, read first and retry only missing links. Never
recreate a saved record after link failure. Repair links, read back, then
perform a successful same-ID recovery write preserving verified
fields; read record and links again. Failures remain pending until recovery.
Finish the persistence batch with project-scoped `list_records` after these
readbacks. A transport success or summary list alone is insufficient.

## Project identity contract

Reuse the exact host-provided project identity throughout recall, work, persistence, and verification. Without a host binding, resolve: trimmed `REQALL_PROJECT_NAME` → network Git `origin` (final two path segments, trailing slash/`.git` removed) → explicitly labelled `project_name`/`project` prompt selection or retained session selection → nearest valid ancestor `.reqall.yml`/`.reqall.yaml` → nearest package identity (`package.json`, `go.mod`, `Cargo.toml` at each directory) → exact cwd-relative path within a known workspace → `.machine/<short-lower-hostname>/<os-user>`. Never infer identity from arbitrary slash tokens or an unconstrained directory basename. Labels accept `:`/`=` and plain, single/double-quoted, or backtick values; first labelled match wins, not synthetic report examples. Environment and network Git override retained selections at the next turn; mid-turn hooks reuse the bound identity. `REQALL_MACHINE_NAME` overrides the whole sanitized lowercase host segment (including deliberate dots); use the OS account, not USER/USERNAME.

Read regular UTF-8 metadata files ≤64 KiB. Reqall YAML supports simple top-level string `project` (preferred) or `name`, matching quotes and trailing comments; reject duplicate keys, malformed quotes, nested/complex values, booleans/null/numbers. Package identity is string `package.json.name` (valid `@scope/name` becomes `scope/name`), complete Go `module`, or simple quoted Cargo `[package] name`. Skip invalid/unreadable values. Automatic identities allow ASCII letters/digits/`_-.` in nonempty slash segments; reject absolute/drive/UNC/backslash/tilde and `.`/`..` segments. Search ancestors through the containing workspace root inclusive, otherwise filesystem root. `REQALL_WORKSPACE_ROOT` (cwd-relative or `~/` supported), else nearest regular `.reqall-workspace`, sets the boundary; resolve symlinks before containment, do not replace an invalid explicit root with a marker, and do not use an empty root-relative identity. Preserve all relative segments. Deliberate manual SLEEP targets override automatic discovery; account preferences may deliberately target `.user`.
