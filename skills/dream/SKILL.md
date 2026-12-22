---
name: dream
description: On request, sample a diverse cross-section of Reqall project memory and save practical improvements, counterfactuals, and speculative leaps as dream records.
---

# Dream — Generative Memory Review

Run only when requested. Review a diverse sample of this project's memory and
generate 3–6 proposals spanning practical improvements, counterfactual
end-states, and wild, almost-hallucinatory leaps. Dreams are saved as `dream`
records (excluded from normal search, recall, listing, and dependency views)
and reviewed later in SLEEP.

## Sample and verify

1. Inspect the connected tool schema. If `reqall:dream_sample` is unavailable,
   say so and stop. Never simulate a dream sample from `list_records`.
2. Use the exact host-bound project for sampling and saving; if no host
   binding exists, resolve it with the [context identity contract](../context/SKILL.md#project-identity-contract).
   If the user names an explicit target project that differs from the
   host-bound project, you may still sample it with `dream_sample`, but do not
   mix context from the bound project with writes to another project — display
   the dreams without writing unless the session is bound to that target
   (for example via `REQALL_PROJECT_NAME` or a matching session binding).
3. Call `reqall:dream_sample` with `project_name`, plus `prompt` if the user
   provided a seed topic or question, and `include_other_projects: true`
   **only** if the user explicitly asked for cross-project wildcards (default
   is `false`, and the server skips it on shared or public targets). Do **not**
   call `upsert_project` first — `dream_sample` resolves without creating a
   project.
4. If `stats.project_record_count < 3`, say there isn't enough project memory
   to dream on yet and stop.
5. Inspect every sampled record, its `sample_reason`, its 1-hop `links`, and
   `existing_dreams`. Avoid repeating anything already in `existing_dreams` or
   tracked by a linked `todo` or `issue`. **Before claiming a contradiction,
   proposing an edit, or citing details from a shortened excerpt on any record
   with `body_truncated: true`, call `reqall:get_record` on it first.**

## Generate 3–6 proposals

- **Practical (`DREAM:` prefix, 2–4 records):**
  - Stale or contradicting memory: a live `arch` or `spec` conflicting with an
    open `issue` or newer `proc`, with a concrete proposed update.
  - Counterfactual end-state: simulate *"what does the system look or behave
    like once this `todo` or `issue` is resolved?"* and name the follow-on
    simplification or capability.
  - Missing synthesis: an `orphan` + `hub`, or `proc` + `spec`, that imply a
    cleaner abstraction or missing invariant.
- **Speculative / liminal (`WILD:` prefix, 1–2 records):**
  - Assumption inversion: invert a core assumption in a sampled `arch`/`spec`.
  - Unexpected collision: fuse two unrelated sampled records (or a
    `cross_project` wildcard) into a novel feature or architecture jump.
  - Constraint removal: imagine the biggest recurring bottleneck in the sample
    vanished — what would you build instead?
  - Even wild dreams must cite the exact sampled record IDs that sparked them
    and state *what would have to be true* for the idea to work.

## Save or display

- Check `project.can_write`:
  - If `project.can_write` is `false`, present the dreams directly in your
    reply without writing and note that the project is
    read-only (or writes are disabled).
  - If `project.can_write` is `true` and the sampled project matches the
    session's bound project:
    1. Complete the normal context calls (`upsert_project`, `recall` or
       `search`, and `unfinished` or open `list_records`) before mutating so
       the guardrail allows writes.
    2. Follow the [write rules](../persist/references/writes.md) for
       `codex:<session>` attribution and automatic redaction. Auto-save each
       dream via `reqall:remember` (fallback `reqall:upsert_record`) with `project_id: project.id` (and
       `project_name` when supported), `kind: "dream"`, `status: "open"`,
       `title` (`DREAM: ...` or `WILD: ...`), a concise structured `body`
       (`Sparked by`, `Proposal`, `Why it matters`, and for `WILD:` `What would
       have to be true`), and inline `links` (when supported; otherwise
       `upsert_link`) using `relationship: "related"` and explicit `direction:
       "outgoing"` to each inspiring record with `linkable: true` (cite any
       non-linkable inspirations in the body text instead).
    3. **Duplicate handling for dreams:** for `action: "deduplicated"`, compare
       the returned `kind`, `status`, and `links` with the request. If it
       matched an existing `open` or SLEEP-kept `active` dream, keep it as-is
       (never reopen an `active` dream back to `open`) and note any status or
       link difference; never modify a non-`dream` record. For
       `duplicate_candidate`, **skip saving that dream** (do **not** pass
       `allow_duplicate: true` and do not overwrite the existing dream) and
       note which existing record it matched.
    4. Check every inline link result (`created`/`existing`/`error`); repair an
       `error` with `reqall:upsert_link` without recreating the record. Follow
       [persistence verification](../persist/SKILL.md#save-and-verify) for
       exact record, link, and project readbacks on saved dreams.
- Report sampled counts (by `sample_reason`, seed prompt if used, and whether
  cross-project wildcards were skipped), list every saved (or displayed) dream
  with its ID, tier, title, and inspiring source IDs, and note any skipped
  duplicates or link errors.

## Guardrails

- **Never edit existing non-`dream` records during Dream.** Propose changes as
  `dream` records linked `related` to the target.
- **Only use `related` links** from a `dream` (`implements`, `tests`, `blocks`,
  and `parent` are rejected on dreams).
- **Never pull private material into a shared or public project.**
  Cross-project wildcards stay off by default and are never used on shared or
  public targets.
- **No fabricated record IDs.** Cite only IDs returned by `dream_sample` or
  verified via `get_record`.
