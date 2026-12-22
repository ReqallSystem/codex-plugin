// Typed verification derived only from trusted lifecycle results. Never persist bodies.
import { createHash } from 'node:crypto';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = value => Number.isSafeInteger(value) && value > 0;
export function payload(value) {
  for (let i = 0; i < 10; i++) {
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
    else if (!value || typeof value !== 'object') return null;
    else if (value.jsonrpc && value.result) value = value.result;
    else if (value.structuredContent) value = value.structuredContent;
    else if (Array.isArray(value.content)) {
      const texts = value.content.filter(b => b.type === 'text');
      if (texts.length !== 1) return null;
      value = texts[0].text;
    } else if (value.data) value = value.data;
    else return value;
  }
  return null;
}
export function newVerification() {
  return { revision: 0, projectId: null, starts: {}, outcomes: {}, commitments: [], pending: [], sequence: 0, verifiedList: 0, required: {} };
}
export function recordFingerprint(record) {
  return hash([record.id, record.project_id, record.kind, record.status, record.title, record.body]);
}
export function captureWrite(state, callId) {
  if (state.verification && callId) state.verification.starts[callId] ??= state.verification.revision;
}

// Check and Review send just the fields being corrected. Intent selection
// resubmits the verified title and body, even when selecting an existing ID.
export function isMetadataUpdate(input = {}) {
  return validId(input?.id) && input.title === undefined && input.body === undefined
    && (input.kind !== undefined || input.status !== undefined);
}

// A rejected create has no saved ID. Remember only digests and candidate IDs
// so another successful write cannot silently discharge the failed attempt.
function rememberFailure(v, input, error, toolUseId = null) {
  const candidates = Array.isArray(error?.candidates) ? error.candidates.map(c => c?.id).filter(validId) : [];
  const failure = {
    id: validId(input.id) ? input.id : null,
    kind: input.kind ? hash(input.kind) : null,
    title: input.title ? hash(input.title) : null,
    metadata: isMetadataUpdate(input),
    candidates,
    ...(toolUseId ? { toolUseId } : {}),
  };
  v.failedWrites ||= [];
  const signature = f => hash([f.id, f.kind, f.title, f.metadata, f.candidates]);
  if (!v.failedWrites.some(item => signature(item) === signature(failure))) v.failedWrites.push(failure);
  else if (toolUseId) {
    const existing = v.failedWrites.find(item => signature(item) === signature(failure));
    if (existing) {
      existing.toolUseIds = [...new Set([...(existing.toolUseIds || (existing.toolUseId ? [existing.toolUseId] : [])), toolUseId])];
    }
  }
}

function matchesRetry(failure, input, rec) {
  if (!failure.metadata && isMetadataUpdate(input)) return false;
  if (failure.kind && hash(rec.kind) !== failure.kind) return false;
  if (failure.id) return input.id === failure.id && rec.id === failure.id;
  if (input.id === rec.id && failure.candidates.includes(rec.id)) return true;
  return failure.title ? failure.title === hash(input.title ?? rec.title) : !failure.candidates.length;
}

// Standalone link repairs need a readback, never a filler record. Keep this
// reminder within the turn. Links attached to outcomes use the stronger
// complete-page and verification-order checks below.
function requestLinkCheck(state, edge) {
  if (!validId(edge.source_id) || !validId(edge.target_id)
      || !['records', 'projects'].includes(edge.source_table) || !['records', 'projects'].includes(edge.target_table)
      || !['implements', 'blocks', 'tests', 'related', 'parent'].includes(edge.relationship)) return;
  state.linkChecks ||= [];
  if (!state.linkChecks.some(item => hash(item) === hash(edge))) state.linkChecks.push(edge);
}

function reconcileSkippedDreamFailure(state, v, input) {
  if (!v.failedWrites || !input.title || validId(input.id)) return;
  const dreamKind = hash('dream');
  const dreamTitle = hash(input.title);
  const reconciledIds = new Set();
  v.failedWrites = v.failedWrites.filter(f => {
    const matches = f.id === null && !f.metadata && f.kind === dreamKind && f.title === dreamTitle;
    if (matches) {
      if (f.toolUseId) reconciledIds.add(f.toolUseId);
      for (const tid of f.toolUseIds || []) reconciledIds.add(tid);
    }
    return !matches;
  });
  if (reconciledIds.size && Array.isArray(state.evidence)) {
    for (const item of state.evidence) {
      if (reconciledIds.has(item.toolUseId) && isRecordWrite(item.operation) && !item.success) {
        item.skippedDreamDuplicate = true;
      }
    }
  }
  if (!v.failedWrites.length && !v.hasSubstantiveWork && !v.commitments.length && !v.pending.length
      && !Object.keys(v.outcomes).length && !Object.keys(v.corrections || {}).length) {
    v.revision = 0;
  }
}

export function isDuplicateCandidate(data) {
  const error = data?.error ?? data;
  return [error?.code, error?.action, data?.code, data?.action].includes('duplicate_candidate');
}

export function isRecordWrite(operation) {
  return operation === 'remember' || operation === 'upsert_record';
}

const inverse = new Map([
  ['implemented_by', 'implements'], ['tested_by', 'tests'],
  ['blocked_by', 'blocks'], ['part_of', 'parent'],
]);

// Both intent tools accept semantic labels. list_links always returns stored edges.
function canonicalEdge(input) {
  const { source_id, source_table = 'records', target_id, target_table = 'records' } = input;
  const relationship = inverse.get(input.relationship)
    ?? (input.relationship === 'contains' ? 'parent' : input.relationship);
  return inverse.has(input.relationship) || input.direction === 'incoming'
    ? { source_id: target_id, source_table: target_table, target_id: source_id, target_table: source_table, relationship }
    : { source_id, source_table, target_id, target_table, relationship };
}

function observeLink(state, edge, success) {
  const v = state.verification;
  const source = edge.source_table === 'records' && v.outcomes[edge.source_id];
  const target = edge.target_table === 'records' && v.outcomes[edge.target_id];
  if (!success || (source?.revision !== v.revision && target?.revision !== v.revision)) {
    requestLinkCheck(state, edge);
  }
  if (!success) return;
  // Retain both endpoints across revisions, but verify a separate edge once
  // at its current source (see verificationFailure).
  for (const [id, out] of [[edge.source_id, source], [edge.target_id, target]]) {
    if (!out) continue;
    v.required[id] ||= [];
    if (!v.required[id].some(e => hash(e) === hash(edge))) v.required[id].push(edge);
  }
  if (source) source.links = null;
  if (target) target.incoming = null;
}

function observeReconcile(state, input, data, success) {
  const v = state.verification;
  const links = Array.isArray(input.links) ? input.links : [];
  const updates = Array.isArray(input.status_updates) ? input.status_updates : [];
  if (!links.length && !updates.length) return;
  // A batch can partially succeed. Keep proof obligations even for missing results.
  for (const [index, link] of links.entries()) {
    const edge = canonicalEdge(link);
    const result = data?.links_applied?.[index];
    const applied = success && data?.links_applied?.length === links.length
      && ['created', 'existing'].includes(result?.action) && !result.error
      && Object.keys(edge).every(key => result[key] === edge[key]);
    observeLink(state, edge, applied);
  }
  for (const [index, { id, status }] of updates.entries()) {
    if (!validId(id) || !['open', 'resolved', 'inactive', 'active', 'archived'].includes(status)) continue;
    const result = data?.status_updates_applied?.[index];
    const applied = success && data?.status_updates_applied?.length === updates.length
      && result?.id === id && result.status === status && !result.error
      && ['updated', 'unchanged'].includes(result.action);
    state.statusChecks = (state.statusChecks || []).filter(item => item.id !== id);
    state.statusChecks.push({ id, status });
    const out = v.outcomes[id];
    if (out) {
      out.readAt = 0;
      if (applied) out.status = status;
    }
  }
}

export function observeVerification(state, entry, input = {}, result) {
  const v = state.verification;
  if (!v || entry.source !== 'PostToolUse') return;
  const seq = ++v.sequence;
  const op = entry.operation;
  if (['mutation', 'test'].includes(op) || (op === 'sleep_apply' && entry.success)) {
    v.revision++;
    v.hasSubstantiveWork = true;
    return;
  }
  const data = payload(result);
  if (op === 'upsert_project' && entry.success && data?.project?.name === state.project
      && input.name === state.project && validId(data.project.id)) v.projectId = data.project.id;
  if (op === 'list_records' && entry.success && input.project_id === v.projectId) v.verifiedList = seq;
  if (op === 'upsert_link') observeLink(state, canonicalEdge(input), entry.success);
  if (op === 'reconcile') {
    observeReconcile(state, input, data, entry.success);
    return;
  }
  if (op === 'list_links' && entry.success && state.linkChecks?.length && Array.isArray(data?.links)) {
    state.linkChecks = state.linkChecks.filter(edge => {
      const side = input.direction === 'incoming' ? 'target' : 'source';
      if (edge[side + '_table'] !== input.entity_type || edge[side + '_id'] !== input.entity_id) return true;
      return !data.links.some(link => Object.keys(edge).every(key => link?.[key] === edge[key]));
    });
  }
  if (op === 'list_links' && !entry.success && v.outcomes[input.entity_id]) v.outcomes[input.entity_id].links = null;
  if (op === 'list_links' && entry.success && input.entity_type === 'records' && ['outgoing', 'incoming'].includes(input.direction)) {
    const out = v.outcomes[input.entity_id];
    if (!out || !Array.isArray(data?.links)) return;
    const field = input.direction === 'incoming' ? 'incoming' : 'links';
    const pageField = `${field}Pages`;
    const offset = input.offset ?? 0;
    out[field] = null;
    if (offset === 0) out[pageField] = [];
    const pages = out[pageField] || [];
    if (offset !== pages.length) return;
    if (!data.links.every(l => validId(l.source_id) && validId(l.target_id)
        && (input.direction === 'outgoing' ? l.source_table === 'records' && l.source_id === input.entity_id
          : l.target_table === 'records' && l.target_id === input.entity_id) && !l.error)) return;
    pages.push(...data.links.map(l => ({ source_id: l.source_id, source_table: l.source_table,
      target_id: l.target_id, target_table: l.target_table, relationship: l.relationship })));
    out[pageField] = pages;
    out[field] = data.has_more || !Number.isInteger(data.total) || data.total !== pages.length ? null : pages;
    out[`${field}At`] = seq;
  }
  if (op !== 'get_record' && !isRecordWrite(op)) return;
  const rec = data?.record;
  const same = validId(rec?.id) && rec.project_id === v.projectId && typeof rec.kind === 'string' && typeof rec.status === 'string'
    && typeof rec.title === 'string' && typeof rec.body === 'string';
  if (op === 'get_record') {
    const out = v.outcomes[input.id];
    if (entry.success && validId(rec?.id) && rec.id === input.id && state.statusChecks) {
      state.statusChecks = state.statusChecks.filter(item => item.id !== rec.id || item.status !== rec.status);
    }
    if (out) {
      // Status can change independently via reconcile. Keep all other fields pinned.
      const original = { ...rec, status: out.originalStatus ?? out.status };
      out.readAt = entry.success && same && rec.id === input.id && rec.status === out.status
        && recordFingerprint(original) === out.fingerprint ? seq : 0;
    }
    return;
  }
  const revision = v.starts[entry.toolUseId];
  delete v.starts[entry.toolUseId];
  const error = data?.error ?? data;
  const duplicate = isDuplicateCandidate(data);
  if (!same || (input.id !== undefined && input.id !== rec.id) || duplicate) {
    const projectId = input.project_id ?? rec?.project_id;
    const inProject = projectId == null || projectId === v.projectId;
    const nameMatches = input.project_name == null || input.project_name === state.project;
    // Speculative dreams intentionally skip duplicate_candidate without retrying;
    // reconcile only matching bound-project failed create attempts for the same title.
    if (duplicate && input.kind === 'dream') {
      if (inProject && nameMatches) reconcileSkippedDreamFailure(state, v, input);
      return;
    }
    if (inProject) rememberFailure(v, input, error, entry.toolUseId);
    return;
  }
  const expected = input.links;
  const links = data.link_results ?? data.links;
  const linksOk = !Array.isArray(expected) || (expected.length <= 20 && Array.isArray(links)
    && links.length === expected.length && links.every(l => ['created', 'existing'].includes(l.action) && !l.error && l.ok !== false));
  // A dream create deduplicating onto an existing non-dream record must be
  // skipped without converting the existing record or selecting it as intent.
  if (data.action === 'deduplicated' && input.kind === 'dream' && !validId(input.id) && rec.kind !== 'dream') {
    if (entry.success && linksOk) {
      reconcileSkippedDreamFailure(state, v, input);
      entry.skippedDreamDuplicate = true;
    } else {
      entry.skippedDreamDuplicate = false;
      rememberFailure(v, input, error, entry.toolUseId);
    }
    return;
  }
  if (Array.isArray(expected)) {
    v.required[rec.id] ||= [];
    v.explicitIncoming ||= {};
    for (const e of expected) {
      const edge = canonicalEdge({ ...e, source_id: rec.id, source_table: 'records' });
      if (!v.required[rec.id].some(old => hash(old) === hash(edge))) v.required[rec.id].push(edge);
      if (e.direction === 'incoming' || inverse.has(e.relationship)) {
        v.explicitIncoming[rec.id] ||= [];
        if (!v.explicitIncoming[rec.id].includes(hash(edge))) v.explicitIncoming[rec.id].push(hash(edge));
      }
    }
  }
  const metadata = isMetadataUpdate(input);
  const commitment = v.commitments.includes(rec.id) || (!metadata &&
    (rec.kind === 'spec' || (rec.kind === 'arch' && rec.status !== 'resolved')));
  // A deduplicated record can have the right text but the wrong status.
  // Readback of the server's own response cannot prove the requested change.
  // Exception: a deduplicated dream already kept `active` by SLEEP must not be reopened to `open`.
  const keptDreamDedup = data.action === 'deduplicated' && rec.kind === 'dream' && input.kind === 'dream'
    && rec.status === 'active' && input.status === 'open';
  const requested = v.corrections?.[rec.id] || {};
  for (const field of ['status', 'kind']) {
    if (field === 'status' && keptDreamDedup) continue;
    if (input[field] !== undefined && input[field] !== rec[field]) requested[field] = hash(input[field]);
  }
  const mismatch = (v.corrections?.[rec.id] && input.id !== rec.id)
    || Object.entries(requested).some(([field, digest]) => hash(rec[field]) !== digest);
  if (mismatch) {
    v.corrections ||= {};
    v.corrections[rec.id] = requested;
  }
  if (!entry.success || !linksOk || mismatch) {
    if (!v.pending.includes(rec.id)) v.pending.push(rec.id);
    if (commitment && !v.commitments.includes(rec.id)) v.commitments.push(rec.id);
    delete v.outcomes[rec.id];
    v.revision++;
    return;
  }
  if (v.corrections) delete v.corrections[rec.id];
  if (revision !== undefined && v.failedWrites) {
    v.failedWrites = v.failedWrites.filter(failure => !matchesRetry(failure, input, rec));
  }
  v.pending = v.pending.filter(id => id !== rec.id);
  if (commitment) {
    if (!v.commitments.includes(rec.id)) v.commitments.push(rec.id);
    v.revision++;
    delete v.outcomes[rec.id];
  } else {
    const prior = v.outcomes[rec.id];
    const maintenance = rec.kind === 'dream'
      || (metadata && !(prior && !prior.maintenance && prior.revision === revision && prior.kind === rec.kind));
    v.outcomes[rec.id] = { revision: revision ?? -1, writtenAt: seq, fingerprint: recordFingerprint(rec),
      maintenance, kind: rec.kind, originalStatus: rec.status, status: rec.status, readAt: 0, links: null, linksAt: 0, incoming: null, incomingAt: 0 };
  }
}
export function verificationFailure(v) {
  if (!v?.projectId) return 'exact project binding is missing';
  if (v.failedWrites?.length) return `${v.failedWrites.length} unconfirmed remember or upsert_record attempt(s) require matching recovery`;
  const corrections = Object.keys(v.corrections || {});
  if (corrections.length) return `returned kind or status differs from request, verify and correct by same ID: ${corrections.join(', ')}`;
  if (v.pending.length) return `partial saves require same-ID recovery: ${v.pending.join(', ')}`;
  const current = Object.entries(v.outcomes).filter(([, o]) => o.revision === v.revision);
  if (!current.length) return 'remember or upsert_record outcomes must cover the current work revision (PreToolUse snapshot required)';
  if (v.hasSubstantiveWork && current.every(([, out]) => out.maintenance)) {
    return 'metadata corrections or speculative dreams alone cannot cover substantive work. Save the actual outcome';
  }
  const covered = new Set();
  for (const [id, out] of current) {
    if (!(out.readAt > out.writtenAt) || !out.links || !(out.linksAt > out.writtenAt)) return `get_record and complete outgoing list_links readback required for #${id}`;
    if (v.verifiedList <= Math.max(out.writtenAt, out.readAt, out.linksAt)) return 'list_records verification must follow exact record/link readbacks';
    for (const expected of v.required[id] || []) {
      const incoming = expected.target_table === 'records' && expected.target_id === Number(id)
        && !(expected.source_table === 'records' && expected.source_id === Number(id));
      // Separate writes register both endpoints. The source's required edge
      // and exact readback suffice; inline incoming requests remain explicit.
      const sourceOwnsProof = incoming && expected.source_table === 'records'
        && !v.explicitIncoming?.[id]?.includes(hash(expected))
        && current.some(([sourceId]) => Number(sourceId) === expected.source_id)
        && v.required[expected.source_id]?.some(e => hash(e) === hash(expected));
      if (sourceOwnsProof) continue;
      const candidates = incoming ? out.incoming : out.links;
      if (!candidates?.some(e => hash(e) === hash(expected))) return `required link readback missing: list_links ${incoming ? 'incoming' : 'outgoing'} for records#${id}; expected ${expected.source_table}#${expected.source_id} --${expected.relationship}--> ${expected.target_table}#${expected.target_id}`;
      if (incoming && (!(out.incomingAt > out.writtenAt) || v.verifiedList <= out.incomingAt)) return `incoming list_links verification required for #${id}`;
    }
    if (out.maintenance) continue;
    for (const link of out.links) {
      if (link.target_table === 'records' && (link.relationship === 'implements'
          || (link.relationship === 'blocks' && out.kind === 'todo' && out.status === 'open'))) covered.add(link.target_id);
    }
  }
  const gaps = v.commitments.filter(id => !covered.has(id));
  return gaps.length ? `intent requires implements or open todo blocks coverage: ${gaps.join(', ')}` : '';
}
