import assert from 'node:assert/strict';
import test from 'node:test';
import { newVerification, captureWrite, observeVerification, verificationFailure } from '../scripts/lib/reconciliation.mjs';

function harness() {
  const state = { project: 'org/repo', verification: newVerification() }; let n = 0;
  function call(operation, input, data, { success = true, start = true, beforePost } = {}) {
    const id = `call-${++n}`;
    if (['remember', 'upsert_record'].includes(operation) && start) captureWrite(state, id);
    beforePost?.();
    observeVerification(state, { operation, toolUseId: id, success, source: 'PostToolUse' }, input, { structuredContent: { ok: success, data } });
  }
  const record = (id = 10, kind = 'todo', status = 'resolved') => ({ id, project_id: 7, kind, status, title: `Record ${id}`, body: 'Durable outcome' });
  const write = (rec = record(), options = {}, input = {}) => call('upsert_record', input, { record: rec }, options);
  function read(rec = record(), links = []) {
    call('get_record', { id: rec.id }, { record: rec });
    call('list_links', { entity_id: rec.id, entity_type: 'records', direction: 'outgoing' }, { links, total: links.length });
    call('list_records', { project_id: 7 }, { records: [rec] });
  }
  call('upsert_project', { name: 'org/repo' }, { project: { id: 7, name: 'org/repo' } });
  return { state, call, record, write, read, failure: () => verificationFailure(state.verification) };
}
const edge = (source, target, relationship = 'implements') => ({ source_id: source, source_table: 'records', target_id: target, target_table: 'records', relationship });
test('exact readbacks enforce every current batch record, project and field digest', () => {
  const h = harness(); h.write(); assert.match(h.failure(), /get_record/);
  h.read({ ...h.record(), body: 'Different' }); assert.match(h.failure(), /get_record/);
  h.read(); assert.equal(h.failure(), '');
  h.write(h.record(11)); assert.match(h.failure(), /#11/);
  h.read(h.record(11)); assert.equal(h.failure(), '');
  h.call('get_record', { id: 11 }, { record: { ...h.record(11), project_id: 9 } });
  assert.match(h.failure(), /#11/);
});
test('consultation is not commitment; selected/written intent requires a real directed coverage edge', () => {
  const h = harness(); const spec = h.record(20, 'spec', 'open');
  h.call('get_record', { id: 20 }, { record: spec }); h.write(); h.read(); assert.equal(h.failure(), '');
  h.write(spec); h.write(); h.read(); assert.match(h.failure(), /intent/);
  h.read(h.record(), [edge(10, 20, 'tests')]); assert.match(h.failure(), /intent/);
  h.read(h.record(), [{ ...edge(10, 20), target_table: 'projects' }]); assert.match(h.failure(), /intent/);
  h.read(h.record(), [edge(10, 20)]); assert.equal(h.failure(), '');
});
test('only open todo blocks can reconcile gaps; resolved selected intent cannot self-acknowledge', () => {
  const h = harness(); h.write(h.record(20, 'arch', 'open'));
  h.write(h.record(20, 'arch', 'resolved')); h.read(h.record(20, 'arch', 'resolved'));
  assert.match(h.failure(), /current work/);
  h.write(); h.read(h.record(), [edge(10, 20, 'blocks')]); assert.match(h.failure(), /intent/);
  const gap = h.record(10, 'todo', 'open'); h.write(gap); h.read(gap, [edge(10, 20, 'blocks')]); assert.equal(h.failure(), '');
});
test('work during a write invalidates its captured revision; fresh outcomes can supersede old batches', () => {
  const h = harness(); h.write(h.record(), { beforePost: () => h.call('mutation', {}, {}) });
  h.read(); assert.match(h.failure(), /current work/);
  h.write(h.record(11)); h.read(h.record(11)); assert.equal(h.failure(), '');
  h.call('test', {}, {}, { success: false }); assert.match(h.failure(), /current work/);
  h.write(h.record(12), { start: false }); h.read(h.record(12)); assert.match(h.failure(), /current work/);
});
test('partial inline save requires same-id recovery, not just repaired edges or a different record', () => {
  const h = harness(); const rec = h.record();
  h.call('upsert_record', { links: [edge(10, 20)] }, { record: rec, links: [{ action: 'error' }] });
  h.read(); h.write(h.record(11)); h.read(h.record(11)); assert.match(h.failure(), /same-ID/);
  h.call('upsert_link', { source_id: 10, target_id: 20 }, {}); assert.match(h.failure(), /same-ID/);
  h.write(); h.read(h.record(), [edge(10, 20)]); assert.equal(h.failure(), '');
});
test('missing inline results and excessive batches are partial; list pagination must be complete', () => {
  const h = harness(); h.call('upsert_record', { links: [edge(10, 20)] }, { record: h.record() });
  assert.match(h.failure(), /partial/); h.write();
  h.call('get_record', { id: 10 }, { record: h.record() });
  const args = { entity_id: 10, entity_type: 'records', direction: 'outgoing' };
  h.call('list_links', args, { links: [edge(10, 20)], total: 2 }); assert.match(h.failure(), /list_links/);
  h.call('list_links', { ...args, offset: 1 }, { links: [edge(10, 21)], total: 2 });
  h.call('list_records', { project_id: 7 }, {}); assert.equal(h.failure(), '');
  h.call('upsert_link', { source_id: 10, source_table: 'records', target_id: 22, target_table: 'records', relationship: 'related' }, {}); assert.match(h.failure(), /list_links/);
});
test('standalone resolved architecture is an outcome and no raw body enters state', () => {
  const h = harness(); const rec = h.record(10, 'arch'); h.write(rec); h.read(rec);
  assert.equal(h.failure(), ''); assert.doesNotMatch(JSON.stringify(h.state), /Durable outcome|Record 10/);
});

test('requested incoming and outgoing links survive partial recovery and require exact readback', () => {
  const h = harness();
  const links = [{ target_id: 21, target_table: 'records', relationship: 'related', direction: 'incoming' }];
  h.call('upsert_record', { links }, { record: h.record(), links: [{ action: 'error' }] });
  h.write(); h.read(); assert.match(h.failure(), /required link/);
  h.call('list_links', { entity_id: 10, entity_type: 'records', direction: 'incoming' }, { links: [edge(21, 10, 'related')], total: 1 });
  h.call('list_records', { project_id: 7 }, {}); assert.equal(h.failure(), '');
});

test('test-to-release link needs one source readback, not a reverse edge or record rewrites', () => {
  const h = harness(); const release = h.record(10); const verification = h.record(11, 'test');
  h.write(release); h.write(verification);
  h.read(release); h.read(verification);
  h.call('upsert_link', edge(11, 10, 'tests'), {});
  assert.match(h.failure(), /outgoing list_links.*#11/);
  // Complete but empty cannot prove a requested edge.
  h.read(verification);
  assert.match(h.failure(), /list_links outgoing for records#11; expected records#11 --tests--> records#10/);
  h.read(verification, [edge(11, 10, 'tests')]);
  assert.equal(h.failure(), '');
  assert.deepEqual(h.state.verification.outcomes[10].links, []);
  assert.equal(h.state.verification.outcomes[10].incoming, null);
});

test('a link from an untracked source still requires target incoming proof', () => {
  const h = harness(); h.write(); h.read();
  h.call('upsert_link', edge(21, 10, 'tests'), {});
  assert.match(h.failure(), /list_links incoming for records#10; expected records#21 --tests--> records#10/);
  h.call('list_links', { entity_id: 10, entity_type: 'records', direction: 'incoming' }, { links: [edge(21, 10, 'tests')], total: 1 });
  h.call('list_records', { project_id: 7 }, {});
  assert.equal(h.failure(), '');
});

test('project and record IDs with the same number still require incoming proof', () => {
  const h = harness(); h.write(); h.read();
  const link = { ...edge(10, 10, 'related'), source_table: 'projects' };
  h.call('upsert_link', link, {});
  assert.match(h.failure(), /list_links incoming for records#10; expected projects#10/);
  h.call('list_links', { entity_id: 10, entity_type: 'records', direction: 'incoming' }, { links: [link], total: 1 });
  h.call('list_records', { project_id: 7 }, {});
  assert.equal(h.failure(), '');
});

test('stale source cannot discharge a current target link requirement', () => {
  const h = harness(); h.write(); h.write(h.record(11, 'test'));
  h.call('upsert_link', edge(11, 10, 'tests'), {});
  h.call('mutation', {}, {}); h.write(); h.read();
  assert.match(h.failure(), /list_links incoming for records#10/);
});

test('explicit inline incoming proof remains required even when the source proves the edge', () => {
  const h = harness();
  h.call('upsert_record', { links: [{ target_id: 11, target_table: 'records', relationship: 'tests', direction: 'incoming' }] },
    { record: h.record(), links: [{ action: 'created' }] });
  h.write(h.record(11, 'test'));
  h.call('upsert_link', edge(11, 10, 'tests'), {});
  h.read(); h.read(h.record(11, 'test'), [edge(11, 10, 'tests')]);
  assert.match(h.failure(), /list_links incoming for records#10/);
  h.call('list_links', { entity_id: 10, entity_type: 'records', direction: 'incoming' }, { links: [edge(11, 10, 'tests')], total: 1 });
  h.call('list_records', { project_id: 7 }, {});
  assert.equal(h.failure(), '');
});

test('Check can close an existing spec without creating intent or erasing a selected commitment', () => {
  for (const status of ['resolved', 'inactive', 'archived']) {
    const h = harness();
    const closed = h.record(20, 'spec', status);
    h.write(closed, {}, { id: 20, status });
    h.read(closed);
    assert.equal(h.failure(), '');
    h.write(h.record(20, 'spec', 'open'));
    h.write(closed, {}, { id: 20, status });
    h.read(closed);
    assert.match(h.failure(), /current work/);
  }
});

test('kind and active status repairs are verified without selecting new intent', () => {
  for (const [kind, status, fields] of [
    ['spec', 'active', { status: 'active' }],
    ['spec', 'resolved', { kind: 'spec' }],
    ['arch', 'active', { kind: 'arch', status: 'active' }],
  ]) {
    const h = harness();
    const rec = h.record(20, kind, status);
    h.write(rec, {}, { id: 20, ...fields });
    assert.deepEqual(h.state.verification.commitments, []);
    assert.match(h.failure(), /get_record/);
    h.read(rec);
    assert.equal(h.failure(), '');
    h.write(rec, {}, rec);
    assert.deepEqual(h.state.verification.commitments, [20]);
    h.write(rec, {}, { id: 20, ...fields });
    assert.deepEqual(h.state.verification.commitments, [20]);
    assert.match(h.failure(), /current work/);
  }
});

test('metadata alone cannot cover work or supply the implementing record for a commitment', () => {
  for (const op of ['mutation', 'test']) {
    const h = harness();
    h.call(op, {}, {});
    const rec = h.record(20, 'spec', 'resolved');
    h.write(rec, {}, { id: 20, status: 'resolved' });
    h.read(rec);
    assert.match(h.failure(), /metadata/);
    h.write(); h.read();
    assert.equal(h.failure(), '');
  }
  const h = harness();
  h.write(h.record(20, 'spec', 'open'));
  h.write(h.record(), {}, { id: 10, status: 'resolved' });
  h.read(h.record(), [edge(10, 20)]);
  assert.match(h.failure(), /intent/);
});

test('deduplication with an unexpected status requires an explicit same-ID correction', () => {
  const h = harness();
  const inactive = h.record(20, 'proc', 'inactive');
  const active = { ...inactive, status: 'active' };
  const create = { kind: 'proc', status: 'active', title: active.title };
  h.call('upsert_record', create, { action: 'deduplicated', record: inactive });
  h.read(inactive);
  assert.match(h.failure(), /status.*20/);
  h.write(h.record(21)); h.read(h.record(21));
  assert.match(h.failure(), /status.*20/);
  h.write(inactive, {}, { id: 20 }); h.read(inactive);
  assert.match(h.failure(), /status.*20/);
  h.write(active, {}, create); h.read(active);
  assert.match(h.failure(), /status.*20/);
  h.write(active, {}, { id: 20, status: 'active' });
  assert.match(h.failure(), /get_record/);
  h.read(active);
  assert.equal(h.failure(), '');
});

test('failed writes remain outstanding after prior verification and unrelated subsequent writes', () => {
  const h = harness();
  h.write(); h.read();
  const attempt = { project_id: 7, kind: 'test', title: 'Private failed test', body: 'confidential data' };
  h.call('upsert_record', attempt, { error: { code: 'duplicate_candidate', candidates: [{ id: 99 }] } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  assert.doesNotMatch(JSON.stringify(h.state), /Private failed test|confidential data/);
  h.write(h.record(11, 'test')); h.read(h.record(11, 'test'));
  assert.match(h.failure(), /unconfirmed/);
  const candidate = h.record(99, 'test');
  h.write(candidate, {}, { id: 99, body: 'Merged evidence' });
  assert.match(h.failure(), /get_record/);
  h.read(candidate);
  assert.equal(h.failure(), '');

  h.call('upsert_record', { id: 99, body: 'new details' }, {}, { success: false });
  h.write(h.record(12, 'test')); h.read(h.record(12, 'test'));
  assert.match(h.failure(), /unconfirmed/);
  h.write(candidate, {}, { id: 99, body: 'new details' }); h.read(candidate);
  assert.equal(h.failure(), '');
});

test('an earlier verified outcome survives a correction of that same record without hiding a later edit', () => {
  const h = harness();
  h.call('mutation', {}, {});
  const active = h.record(10, 'work', 'active');
  h.write(active); h.read(active);
  const done = { ...active, status: 'resolved' };
  h.write(done, {}, { id: 10, status: 'resolved' });
  h.read(done);
  assert.equal(h.failure(), '');
  h.call('mutation', {}, {});
  h.write(active, {}, { id: 10, status: 'active' });
  h.read(active);
  assert.match(h.failure(), /metadata/);
});

test('name-only writes still require exact readback even after a complete search hit', () => {
  const h = harness();
  const record = h.record();
  h.write(record, {}, { project_name: 'org/repo', kind: record.kind, title: record.title, body: record.body });
  h.call('search', { include_body: true }, { results: [{ ...record, body_truncated: false }] });
  assert.match(h.failure(), /get_record/);
  h.read();
  assert.equal(h.failure(), '');
});

test('speculative dreams cannot cover substantive work or commitments, and skipped duplicate dreams do not block', () => {
  const h = harness();
  // A dream-only run where every attempt returns duplicate_candidate leaves no pending write failures.
  h.call(
    'upsert_record',
    { project_id: 7, kind: 'dream', title: 'DREAM: existing' },
    { error: { code: 'duplicate_candidate', candidates: [{ id: 30 }] } },
    { success: false },
  );
  assert.deepEqual(h.state.verification.failedWrites ?? [], []);

  const dream = h.record(30, 'dream', 'open');
  h.write(dream, {}, { project_id: 7, kind: 'dream', status: 'open', title: dream.title, body: dream.body });
  h.read(dream);
  assert.equal(h.failure(), '');
  // Skipped duplicate_candidate after a saved dream also leaves verification clean.
  h.call(
    'upsert_record',
    { project_id: 7, kind: 'dream', title: 'DREAM: existing 2' },
    { error: { code: 'duplicate_candidate', candidates: [{ id: 30 }] } },
    { success: false },
  );
  assert.equal(h.failure(), '');

  // A failed dream create whose retry returns duplicate_candidate reconciles only that bound-project failure.
  h.call('upsert_record', { project_id: 7, kind: 'dream', title: 'DREAM: flaky' }, { error: { code: 'timeout' } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  // Another project's duplicate_candidate (by id or project_name) must not clear the bound project's failure.
  h.call('upsert_record', { project_id: 99, kind: 'dream', title: 'DREAM: flaky' }, { error: { action: 'duplicate_candidate', candidates: [{ id: 88 }] } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  h.call('upsert_record', { project_name: 'other/repo', kind: 'dream', title: 'DREAM: flaky' }, { error: { action: 'duplicate_candidate', candidates: [{ id: 89 }] } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  h.call('upsert_record', { project_id: 7, kind: 'dream', title: 'DREAM: flaky' }, { error: { action: 'duplicate_candidate', candidates: [{ id: 30 }] } }, { success: false });
  assert.deepEqual(h.state.verification.failedWrites ?? [], []);
  assert.equal(h.failure(), '');

  // Deduplicating onto a SLEEP-kept active dream does not require reopening it to open.
  const kept = h.record(32, 'dream', 'active');
  h.call('upsert_record', { project_id: 7, kind: 'dream', status: 'open', title: kept.title, body: kept.body }, { action: 'deduplicated', record: kept });
  h.read(kept);
  assert.equal(h.failure(), '');

  // Deduplicating a dream create onto an existing non-dream record reconciles a prior failed attempt without converting it or selecting intent.
  const existingSpec = h.record(33, 'spec', 'open');
  h.call('upsert_record', { project_id: 7, kind: 'dream', title: existingSpec.title }, { error: { code: 'timeout' } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  h.call('upsert_record', { project_id: 7, kind: 'dream', status: 'open', title: existingSpec.title, body: existingSpec.body }, { action: 'deduplicated', record: existingSpec });
  assert.deepEqual(h.state.verification.commitments, []);
  assert.deepEqual(h.state.verification.pending, []);
  assert.equal(h.failure(), '');

  // An unsuccessful or link-incomplete non-dream deduplication stays recorded as an explicit failure.
  h.call('upsert_record', { project_id: 7, kind: 'dream', status: 'open', title: existingSpec.title, body: existingSpec.body, links: [edge(33, 10, 'related')] }, { action: 'deduplicated', record: existingSpec }, { success: true });
  assert.match(h.failure(), /unconfirmed/);
  h.call('upsert_record', { project_id: 7, kind: 'dream', status: 'open', title: existingSpec.title, body: existingSpec.body }, { action: 'deduplicated', record: existingSpec });
  assert.equal(h.failure(), '');

  // Cross-turn carry-over of a failed dream-only create clears carry-only revision when skipped on the next turn.
  const carry = harness();
  carry.call('upsert_record', { project_id: 7, kind: 'dream', title: 'DREAM: carry' }, { error: { code: 'timeout' } }, { success: false });
  carry.state.verification.revision = 1;
  carry.call('upsert_record', { project_id: 7, kind: 'dream', title: 'DREAM: carry' }, { error: { code: 'duplicate_candidate', candidates: [{ id: 30 }] } }, { success: false });
  assert.equal(carry.state.verification.revision, 0);
  assert.deepEqual(carry.state.verification.failedWrites ?? [], []);

  // A non-dream failure targeting the bound project_id with a mistyped project_name is still remembered.
  h.call('upsert_record', { project_id: 7, project_name: 'wrong/name', kind: 'todo', title: 'TASK: mistyped' }, { error: { code: 'project_mismatch' } }, { success: false });
  assert.match(h.failure(), /unconfirmed/);
  h.write(h.record(34, 'todo', 'resolved'), {}, { project_id: 7, kind: 'todo', title: 'TASK: mistyped', body: 'ok' });
  h.read(h.record(34, 'todo', 'resolved'));
  assert.equal(h.failure(), '');

  // After a code mutation, a dream write alone cannot satisfy persistence.
  h.call('mutation', {}, {});
  const dream2 = h.record(31, 'dream', 'open');
  h.write(dream2, {}, { project_id: 7, kind: 'dream', status: 'open', title: dream2.title, body: dream2.body });
  h.read(dream2);
  assert.match(h.failure(), /metadata|dream/);
  h.write();
  h.read();
  assert.equal(h.failure(), '');
});

test('remember normalizes inverse labels and preserves explicit incoming proof', () => {
  for (const [label, stored] of Object.entries({
    implemented_by: 'implements', tested_by: 'tests', blocked_by: 'blocks', part_of: 'parent',
  })) {
    const h = harness();
    const link = { target_id: 21, relationship: label };
    h.call('remember', { links: [link] }, { record: h.record(), links: [
      { ...link, action: 'existing', relationship: stored, direction: 'incoming', target_table: 'records' },
    ] });
    h.read();
    assert.match(h.failure(), /incoming/);
    h.call('list_links', { entity_type: 'records', entity_id: 10, direction: 'incoming' },
      { links: [edge(21, 10, stored)], total: 1 });
    h.call('list_records', { project_id: 7 }, {});
    assert.equal(h.failure(), '');
  }
});

test('reconcile applies canonical edges and status without relaxing exact body or intent proof', () => {
  const h = harness();
  h.call('remember', {}, { record: h.record(20, 'spec', 'open') });
  h.call('remember', {}, { record: h.record(10, 'todo', 'open') });
  h.read(h.record(10, 'todo', 'open'));
  assert.match(h.failure(), /intent/);
  const change = { id: 10, status: 'resolved' };
  h.call('reconcile', { project_id: 7, links: [
    { source_id: 20, target_id: 10, relationship: 'implemented_by' },
  ], status_updates: [change] }, {
    links_applied: [{ ...edge(10, 20), action: 'created' }],
    status_updates_applied: [{ ...change, action: 'updated' }], rules: [],
  });
  assert.match(h.failure(), /get_record/);
  h.read({ ...h.record(), body: 'unexpected' }, [edge(10, 20)]);
  assert.match(h.failure(), /get_record/);
  h.read();
  assert.match(h.failure(), /required link/);
  h.read(h.record(), [edge(10, 20)]);
  assert.equal(h.failure(), '');
  assert.deepEqual(h.state.statusChecks, []);
});

test('partial reconciliation retains missing proofs and cannot replace a record write', () => {
  const h = harness();
  h.call('reconcile', { project_id: 7, links: [edge(10, 20, 'contains')],
    status_updates: [{ id: 10, status: 'resolved' }] }, {
    links_applied: [{ ...edge(10, 20, 'parent'), action: 'error' }], rules: [],
  });
  assert.match(h.failure(), /current work/);
  assert.deepEqual(h.state.linkChecks, [edge(10, 20, 'parent')]);
  h.read(h.record(10, 'todo', 'open'));
  assert.equal(h.state.statusChecks.length, 1);
  h.read(h.record(), [edge(10, 20, 'parent')]);
  assert.deepEqual(h.state.statusChecks, []);
  assert.deepEqual(h.state.linkChecks, []);
});
