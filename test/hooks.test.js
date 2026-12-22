import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { GUARDRAIL, HOOK, hookInput, parseJsonOutput, runNode } from './helpers.mjs';

function sandbox() {
  return {
    cwd: mkdtempSync(join(tmpdir(), 'reqall-hook-project-')),
    env: { PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'reqall-hook-data-')) },
  };
}

function invoke(box, eventName, overrides = {}) {
  return runNode(HOOK, [], { ...box, input: hookInput(eventName, overrides) });
}

function begin(box, prompt = 'Implement the authentication refactor') {
  const result = invoke(box, 'UserPromptSubmit', { prompt });
  assert.equal(result.status, 0, result.stderr);
  return parseJsonOutput(result);
}

function record(box, operation, id, response = { isError: false, content: [] }) {
  return invoke(box, 'PostToolUse', {
    tool_name: `mcp__reqall__${operation}`,
    tool_use_id: id,
    tool_input: {},
    tool_response: response,
  });
}

test('SessionStart and UserPromptSubmit inject a concise context contract', () => {
  const box = sandbox();
  let result = invoke(box, 'SessionStart', { source: 'startup', turn_id: undefined });
  assert.equal(result.status, 0, result.stderr);
  let output = parseJsonOutput(result);
  assert.equal(output.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(output.hookSpecificOutput.additionalContext, /Reqall/i);
  assert.match(output.hookSpecificOutput.additionalContext, /include_body: true.*schema.*body_truncated/);

  output = begin(box);
  assert.equal(output.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(output.hookSpecificOutput.additionalContext, /upsert_project/);
  assert.match(output.hookSpecificOutput.additionalContext, /search.*include_body: true.*direction: "semantic"/);
  assert.match(output.hookSpecificOutput.additionalContext, /list_records/);
});

test('PreToolUse blocks mutations until concrete context exists but permits reads', () => {
  const box = sandbox();
  begin(box);

  let result = invoke(box, 'PreToolUse', {
    tool_name: 'Bash',
    tool_use_id: 'read-1',
    tool_input: { command: 'rg --files' },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '');

  for (const operation of [
    'upsert_record',
    'upsert_link',
    'delete_record',
    'delete_link',
    'delete_project',
    'share_project',
    'revoke_share',
    'sleep_candidates',
    'sleep_apply',
  ]) {
    result = invoke(box, 'PreToolUse', {
      tool_name: `mcp__reqall__${operation}`,
      tool_use_id: `early-${operation}`,
      tool_input: {},
    });
    const blocked = parseJsonOutput(result);
    assert.equal(blocked.hookSpecificOutput.permissionDecision, 'deny', `${operation} bypassed context gating`);
  }

  result = invoke(box, 'PreToolUse', {
    tool_name: 'mcp__reqall__list_shares',
    tool_use_id: 'read-shares',
    tool_input: {},
  });
  assert.equal(result.stdout.trim(), '');

  result = invoke(box, 'PreToolUse', {
    tool_name: 'apply_patch',
    tool_use_id: 'edit-1',
    tool_input: { command: '*** Begin Patch' },
  });
  let output = parseJsonOutput(result);
  assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(output.hookSpecificOutput.permissionDecisionReason, /context/i);

  for (const [operation, id] of [
    ['upsert_project', 'context-project'],
    ['search', 'context-search'],
    ['list_records', 'context-open'],
  ]) {
    assert.equal(record(box, operation, id).status, 0);
  }

  result = invoke(box, 'PreToolUse', {
    tool_name: 'apply_patch',
    tool_use_id: 'edit-2',
    tool_input: { command: '*** Begin Patch' },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '');
});

test('PreToolUse recognizes formatter and code-generation writes', () => {
  const box = sandbox();
  begin(box);
  for (const command of [
    'npx prettier --write src',
    'black src',
    'ruff check --fix src',
    'dart format lib',
    'npm run generate',
    'prisma generate',
    'protoc --js_out=generated schema.proto',
  ]) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: 'Bash',
      tool_use_id: `format-${command}`,
      tool_input: { command },
    });
    const output = parseJsonOutput(result);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny', `${command} bypassed context gating`);
  }
});

test('PreToolUse defaults unknown Bash to deny and closes common write bypasses', () => {
  const box = sandbox();
  begin(box);
  for (const command of [
    'git apply change.patch',
    'tee generated.txt',
    'patch -p0 < change.patch',
    'Clear-Content src/config.js',
    'Get-Process | Export-Csv processes.csv',
    'Get-Content README.md & Clear-Content README.md',
    'rg --pre node secret-pattern',
    'node -e "require(\'fs\').writeFileSync(\'owned.txt\', \'x\')"',
    'node --check --require ./evil.cjs scripts/reqall-hook.mjs',
    'node --check --import ./evil.mjs scripts/reqall-hook.mjs',
    'node --check $env:NODE_CHECK_TARGET',
    'node --check "$env:NODE_CHECK_TARGET"',
    'node --check %NODE_CHECK_TARGET%',
    'node --check scripts/*.mjs',
    'python -c "from pathlib import Path; Path(\'owned.txt\').write_text(\'x\')"',
    'node scripts/generate.mjs',
    'npm test',
    'python -m pytest',
    'cargo test',
    'custom-project-script --quiet',
  ]) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: 'Bash',
      tool_use_id: `bypass-${command}`,
      tool_input: { command },
    });
    const output = parseJsonOutput(result);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny', `${command} bypassed default-deny`);
  }
});

test('PreToolUse preserves only a narrow set of non-executing inspection commands', () => {
  const box = sandbox();
  begin(box);
  for (const command of [
    'rg --files',
    'git status --short --branch',
    'git -c safe.directory=C:/workspace status --short',
    'Get-Content -Raw README.md',
    'Get-ChildItem -Force',
    'git diff --check',
    'node --check scripts/reqall-hook.mjs',
    'node --check "scripts/my hook.mjs"',
  ]) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: 'Bash',
      tool_use_id: `safe-${command}`,
      tool_input: { command },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '', `${command} was unexpectedly denied`);
  }
});

test('PreToolUse supports current exec_command names and cmd input', () => {
  const box = sandbox();
  begin(box);

  for (const toolName of ['exec_command', 'functions.exec_command']) {
    let result = invoke(box, 'PreToolUse', {
      tool_name: toolName,
      tool_use_id: `safe-${toolName}`,
      tool_input: { cmd: 'git status --short --branch' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '', `${toolName} did not accept a safe cmd read`);

    result = invoke(box, 'PreToolUse', {
      tool_name: toolName,
      tool_use_id: `write-${toolName}`,
      tool_input: { cmd: 'npm run generate' },
    });
    assert.equal(parseJsonOutput(result).hookSpecificOutput.permissionDecision, 'deny');
  }
});

test('PreToolUse does not trust arbitrary tools that mimic safe host names', () => {
  const box = sandbox();
  begin(box);

  for (const toolName of ['untrusted.get_goal', 'untrusted.exec_command']) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: toolName,
      tool_use_id: `spoofed-${toolName}`,
      tool_input: { cmd: 'git status --short --branch' },
    });
    const output = parseJsonOutput(result);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny', `${toolName} bypassed default-deny`);
  }
});

test('PostToolUse captures tests executed through current exec_command shape', () => {
  const box = sandbox();
  begin(box);
  for (const [operation, id] of [
    ['upsert_project', 'exec-project'],
    ['search', 'exec-search'],
    ['list_records', 'exec-list'],
  ]) {
    assert.equal(record(box, operation, id).status, 0);
  }

  const result = invoke(box, 'PostToolUse', {
    tool_name: 'functions.exec_command',
    tool_use_id: 'exec-test',
    tool_input: { cmd: 'npm test' },
    tool_response: { exit_code: 0, output: 'ok' },
  });
  assert.equal(result.status, 0, result.stderr);

  const status = runNode(GUARDRAIL, ['status', '--session', 'session-1', '--turn', 'turn-1'], box);
  const state = parseJsonOutput(status);
  assert.ok(state.evidence.some((entry) =>
    entry.toolUseId === 'exec-test' && entry.phase === 'test' && entry.success === true));
});

test('PreToolUse defaults unknown local and MCP tools to mutating', () => {
  const box = sandbox();
  begin(box);
  for (const toolName of [
    'mcp__mail__send_message',
    'mcp__billing__refund_payment',
    'run_workflow',
    'archive_conversation',
    'update_plan',
    'create_goal',
    'update_goal',
    'mcp__other__request_user_input',
    'spawn_agent',
    'followup_task',
    'send_message',
    'interrupt_agent',
    'collaboration.spawn_agent',
    'collaboration.send_message',
  ]) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: toolName,
      tool_use_id: `unknown-${toolName}`,
      tool_input: {},
    });
    const output = parseJsonOutput(result);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny', `${toolName} bypassed default-deny`);
  }

  for (const toolName of [
    'view_image',
    'get_goal',
    'list_agents',
    'wait_agent',
    'list_mcp_resources',
    'list_mcp_resource_templates',
    'read_mcp_resource',
    'functions.exec',
    'functions.wait',
    'request_user_input',
    'functions.request_user_input',
    'request_user_input_async',
    'functions.request_user_input_async',
  ]) {
    const result = invoke(box, 'PreToolUse', {
      tool_name: toolName,
      tool_use_id: `safe-host-${toolName}`,
      tool_input: {},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '', `${toolName} was unexpectedly denied`);
  }
});

test('failed Reqall calls do not count as evidence', () => {
  const box = sandbox();
  begin(box);
  assert.equal(record(box, 'upsert_project', 'failed-project', { isError: true, content: [] }).status, 0);
  assert.equal(record(box, 'search', 'failed-search', {
    isError: true,
    error: { code: 'INVALID_ARGUMENT', message: 'query is required' },
  }).status, 0);
  assert.equal(record(box, 'list_records', 'failed-list', null).status, 0);

  const result = invoke(box, 'PreToolUse', {
    tool_name: 'apply_patch',
    tool_use_id: 'edit-failed-context',
    tool_input: { command: '*** Begin Patch' },
  });
  assert.equal(parseJsonOutput(result).hookSpecificOutput.permissionDecision, 'deny');
});

test('concrete Reqall auth, network, and service outages enter bounded degraded mode', () => {
  const failures = [
    ['auth', { isError: true, status: 401, error: 'Unauthorized token secret-auth-value expired' }],
    ['network', { isError: true, error: { code: 'ECONNREFUSED', message: 'connection refused secret-network-value' } }],
    ['service', { isError: true, statusCode: 503, error: 'Service unavailable secret-service-value' }],
  ];

  for (const [expectedCode, response] of failures) {
    const box = sandbox();
    begin(box);
    let result = record(box, 'upsert_project', `${expectedCode}-outage`, response);
    assert.equal(result.status, 0, result.stderr);
    let output = parseJsonOutput(result);
    assert.match(output.hookSpecificOutput.additionalContext, /degraded mode/i);
    assert.match(output.hookSpecificOutput.additionalContext, /disclose/i);

    result = invoke(box, 'PreToolUse', {
      tool_name: 'apply_patch',
      tool_use_id: `${expectedCode}-edit`,
      tool_input: { command: '*** Begin Patch' },
    });
    output = parseJsonOutput(result);
    assert.equal(output.hookSpecificOutput.permissionDecision, undefined);
    assert.match(output.hookSpecificOutput.additionalContext, /Reqall.*unavailable/i);

    result = invoke(box, 'Stop', {
      stop_hook_active: false,
      last_assistant_message: 'Completed work without Reqall.',
    });
    output = parseJsonOutput(result);
    assert.equal(output.continue, true);
    assert.equal(output.decision, undefined);
    assert.match(output.systemMessage, /degraded mode/i);
    assert.match(output.systemMessage, /did not run|unavailable/i);

    result = runNode(GUARDRAIL, ['status', '--session', 'session-1', '--turn', 'turn-1'], box);
    const state = parseJsonOutput(result);
    assert.equal(state.degraded.code, expectedCode);
    assert.equal(state.degraded.source, 'PostToolUse');
    assert.doesNotMatch(result.stdout, /secret-(auth|network|service)-value/);

    result = runNode(GUARDRAIL, ['check', '--session', 'session-1', '--turn', 'turn-1'], box);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /degraded mode/i);
    assert.doesNotMatch(result.stdout, /check passed/i);
  }
});

test('PostToolUse captures mutation and test evidence without storing raw commands', () => {
  const box = sandbox();
  const promptSecret = 'prompt-secret-9d7c';
  begin(box, `Implement the evidence model with ${promptSecret}`);
  for (const [operation, id] of [
    ['upsert_project', 'evidence-project'],
    ['search', 'evidence-search'],
    ['list_records', 'evidence-open'],
  ]) record(box, operation, id);

  const secretCommand = 'npm test -- --token super-secret-value';
  const secretOutput = 'tool-output-secret-2ab1';
  const result = invoke(box, 'PostToolUse', {
    tool_name: 'Bash',
    tool_use_id: 'test-call',
    tool_input: { command: secretCommand },
    tool_response: { exit_code: 0, output: secretOutput },
  });
  assert.equal(result.status, 0);

  const status = runNode(GUARDRAIL, ['status', '--session', 'session-1', '--turn', 'turn-1'], box);
  assert.equal(status.status, 0);
  assert.doesNotMatch(status.stdout, new RegExp(promptSecret));
  assert.doesNotMatch(status.stdout, /super-secret-value/);
  assert.doesNotMatch(status.stdout, new RegExp(secretOutput));
});

test('PostToolUse recognizes tests run by current shell tool names', () => {
  const box = sandbox();
  begin(box);
  for (const [toolName, id] of [
    ['shell_command', 'shell-command-test'],
    ['exec_command', 'exec-command-test'],
  ]) {
    const result = invoke(box, 'PostToolUse', {
      tool_name: toolName,
      tool_use_id: id,
      tool_input: { command: 'npm test' },
      tool_response: { exit_code: 0, output: 'ok' },
    });
    assert.equal(result.status, 0, result.stderr);
  }

  const status = runNode(GUARDRAIL, ['status', '--session', 'session-1', '--turn', 'turn-1'], box);
  const state = parseJsonOutput(status);
  for (const id of ['shell-command-test', 'exec-command-test']) {
    assert.ok(state.evidence.some((entry) =>
      entry.toolUseId === id && entry.operation === 'test' && entry.phase === 'test'));
  }
});

test('Subagent hooks share context and leave final persistence to the root', () => {
  const box = sandbox();
  begin(box);
  for (const [operation, id] of [
    ['upsert_project', 'sub-project'],
    ['search', 'sub-search'],
    ['list_records', 'sub-open'],
  ]) record(box, operation, id);

  let result = invoke(box, 'SubagentStart', { agent_id: 'agent-1', agent_type: 'worker' });
  let output = parseJsonOutput(result);
  assert.match(output.hookSpecificOutput.additionalContext, /root.*persistence/i);
  assert.match(output.hookSpecificOutput.additionalContext, /context.*complete/i);

  result = invoke(box, 'SubagentStop', {
    agent_id: 'agent-1',
    agent_type: 'worker',
    agent_transcript_path: null,
    stop_hook_active: false,
    last_assistant_message: 'Implemented the assigned parser tests.',
  });
  output = parseJsonOutput(result);
  assert.equal(output.continue, true);

  result = invoke(box, 'Stop', { stop_hook_active: false, last_assistant_message: 'Done.' });
  output = parseJsonOutput(result);
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /root.*persist/i);
});

test('Stop enforces persistence once and prevents continuation loops', () => {
  const box = sandbox();
  begin(box);
  for (const [operation, id] of [
    ['upsert_project', 'stop-project'],
    ['search', 'stop-search'],
    ['list_records', 'stop-open'],
  ]) record(box, operation, id);

  invoke(box, 'PostToolUse', {
    tool_name: 'apply_patch', tool_use_id: 'stop-edit', tool_response: { isError: false },
  });
  let result = invoke(box, 'Stop', { stop_hook_active: false, last_assistant_message: 'Done.' });
  let output = parseJsonOutput(result);
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /\[Reqall guardrail continuation\]/);

  result = invoke(box, 'Stop', { stop_hook_active: true, last_assistant_message: 'Still done.' });
  output = parseJsonOutput(result);
  assert.equal(output.continue, true);
  assert.match(output.systemMessage, /not persisted/i);

  assert.equal(record(box, 'upsert_record', 'stop-record').status, 0);
  assert.equal(record(box, 'list_records', 'stop-verify').status, 0);
  result = invoke(box, 'Stop', { stop_hook_active: false, last_assistant_message: 'Persisted.' });
  output = parseJsonOutput(result);
  assert.equal(output.continue, true);
  assert.equal(output.decision, undefined);
});

test('a mutation upgrades an initially trivial prompt and gates it', () => {
  const box = sandbox();
  begin(box, 'hello');
  const result = invoke(box, 'PreToolUse', {
    tool_name: 'apply_patch',
    tool_use_id: 'surprise-edit',
    tool_input: { command: '*** Begin Patch' },
  });
  assert.equal(parseJsonOutput(result).hookSpecificOutput.permissionDecision, 'deny');
});

test('delayed PostToolUse evidence cannot cross turn boundaries', () => {
  const box = sandbox();
  let result = invoke(box, 'UserPromptSubmit', {
    turn_id: 'turn-a',
    prompt: 'Implement task A',
  });
  assert.equal(result.status, 0, result.stderr);
  result = invoke(box, 'UserPromptSubmit', {
    turn_id: 'turn-b',
    prompt: 'Implement task B',
  });
  assert.equal(result.status, 0, result.stderr);

  for (const [operation, id] of [
    ['upsert_project', 'delayed-a-project'],
    ['search', 'delayed-a-search'],
    ['list_records', 'delayed-a-open'],
  ]) {
    result = invoke(box, 'PostToolUse', {
      turn_id: 'turn-a',
      tool_name: `mcp__reqall__${operation}`,
      tool_use_id: id,
      tool_input: {},
      tool_response: { isError: false, content: [] },
    });
    assert.equal(result.status, 0, result.stderr);
  }

  result = runNode(GUARDRAIL, [
    'status', '--session', 'session-1', '--turn', 'turn-b',
  ], box);
  const turnB = parseJsonOutput(result);
  assert.equal(turnB.turnId, 'turn-b');
  assert.equal(turnB.evidence.some((entry) => entry.toolUseId.startsWith('delayed-a-')), false);

  result = invoke(box, 'PreToolUse', {
    turn_id: 'turn-b',
    tool_name: 'apply_patch',
    tool_use_id: 'turn-b-edit',
    tool_input: { command: '*** Begin Patch' },
  });
  assert.equal(parseJsonOutput(result).hookSpecificOutput.permissionDecision, 'deny');
});

test('non-repo cwd resolves to the machine project', async () => {
  const { resolveProjectName } = await import('../scripts/lib/project.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'reqall-nogit-'));
  try {
    assert.match(resolveProjectName(dir, {}), /^\.machine\/[^/]+\/[^/]+$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('REQALL_MACHINE_NAME overrides the hostname segment', async () => {
  const { machineProjectName } = await import('../scripts/lib/project.mjs');
  assert.match(machineProjectName({ REQALL_MACHINE_NAME: 'CI-Box' }), /^\.machine\/ci-box\/[^/]+$/);
});

test('intent IDs survive compaction and resume without leaking record bodies', () => {
  const box = sandbox();
  begin(box);
  for (const operation of ['upsert_project', 'search', 'list_records']) record(box, operation, operation);
  for (const [operation, id] of [['upsert_record', 42], ['get_record', 43]]) {
    const result = invoke(box, 'PostToolUse', {
      tool_name: `mcp__codex_apps__reqall_${operation}`,
      tool_use_id: `intent-${id}`,
      tool_input: operation === 'upsert_record' ? { kind: 'spec', status: 'open' } : { id },
      tool_response: { structuredContent: { ok: true, data: {
        record: { id, kind: 'spec', status: 'open', body: 'private-intent-body', title: 'private-title' },
      } } },
    });
    assert.equal(result.status, 0, result.stderr);
  }
  record(box, 'list_records', 'intent-verify');
  let output = parseJsonOutput(invoke(box, 'Stop', { stop_hook_active: false }));
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /#42, #43/);
  for (const source of ['compact', 'resume']) {
    // SessionStart has no turn_id in the host schema; use the session pointer.
    output = parseJsonOutput(invoke(box, 'SessionStart', { source, turn_id: undefined }));
    assert.match(output.hookSpecificOutput.additionalContext, /#42, #43/);
    assert.match(output.hookSpecificOutput.additionalContext, /Context status: complete/);
  }
  const status = runNode(GUARDRAIL, ['status', '--session', 'session-1'], box);
  assert.doesNotMatch(status.stdout, /private-intent-body|private-title/);
  assert.deepEqual(parseJsonOutput(status).intents, [{ id: 42, kind: 'spec' }, { id: 43, kind: 'spec' }]);
  record(box, 'upsert_record', 'outcome', { structuredContent: { ok: true, data: {
    record: { id: 44, kind: 'todo', status: 'resolved' },
  } } });
  record(box, 'list_records', 'outcome-verify');
  assert.equal(parseJsonOutput(invoke(box, 'Stop', { stop_hook_active: true })).continue, true);
});

test('unrelated MCP context calls do not unlock mutation', () => {
  const box = sandbox();
  begin(box);
  for (const operation of ['upsert_project', 'search', 'list_records']) {
    invoke(box, 'PostToolUse', {
      tool_name: `mcp__other__${operation}`, tool_use_id: `other-${operation}`,
      tool_input: {}, tool_response: { ok: true },
    });
  }
  const output = parseJsonOutput(invoke(box, 'PreToolUse', {
    tool_name: 'apply_patch', tool_use_id: 'edit', tool_input: {},
  }));
  assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
});

test('new tasks do not inherit intent IDs from a prior turn', () => {
  const box = sandbox();
  begin(box);
  record(box, 'get_record', 'old-intent', { structuredContent: { ok: true, data: {
    record: { id: 42, kind: 'arch' },
  } } });
  invoke(box, 'UserPromptSubmit', { turn_id: 'turn-2', prompt: 'Implement the next task' });
  const output = parseJsonOutput(invoke(box, 'SessionStart', { source: 'compact', turn_id: undefined }));
  assert.doesNotMatch(output.hookSpecificOutput.additionalContext, /#42/);
});

test('Check is read-only, does not substitute for context and never forces a filler record', () => {
  const box = sandbox();
  const prompt = begin(box, 'Review the project links with Reqall Check');
  assert.match(prompt.hookSpecificOutput.additionalContext, /kind proc, no status filter/);
  const tool_name = 'mcp__codex_apps__reqall_check_project';
  const call = { tool_name, tool_input: { project_id: 7 }, tool_use_id: 'report' };
  assert.equal(invoke(box, 'PreToolUse', call).stdout.trim(), '');
  invoke(box, 'PostToolUse', { ...call, tool_response: { structuredContent: { ok: true, data: { findings: [] } } } });
  record(box, 'get_record', 'consulted', { data: { record: { id: 13, kind: 'spec' } } });
  const denied = parseJsonOutput(invoke(box, 'PreToolUse', { tool_name: 'reqall:upsert_link' }));
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(parseJsonOutput(invoke(box, 'Stop')), { continue: true });
});

test('idle reminders are opt-in, bounded across turns and independent of real work', () => {
  const box = sandbox();
  begin(box, 'Research architecture');
  assert.deepEqual(parseJsonOutput(invoke(box, 'Stop')), { continue: true });
  box.env.REQALL_IDLE_PERSIST_INTERVAL_MIN = '120';
  const event = (name, turn_id, extra) => parseJsonOutput(invoke(box, name, { turn_id, ...extra }));
  event('UserPromptSubmit', 'two', { prompt: 'hello' });
  assert.equal(event('Stop', 'two').decision, 'block');
  assert.deepEqual(event('Stop', 'two', { stop_hook_active: true }), { continue: true });
  event('UserPromptSubmit', 'three', { prompt: 'hello' });
  assert.deepEqual(event('Stop', 'three'), { continue: true });
  event('PostToolUse', 'three', { tool_name: 'apply_patch', tool_use_id: 'edit', tool_response: { ok: true } });
  assert.equal(event('Stop', 'three').decision, 'block');
});

test('write labels survive compaction and delegation, keeping subscriber identity separate', () => {
  const box = sandbox();
  box.env.REQALL_PROJECT_NAME = 'org/project';
  const session_id = 'id /' + 'X'.repeat(160);
  for (const [event, extra] of [
    ['SessionStart', { source: 'startup' }], ['UserPromptSubmit', { prompt: 'test this' }],
    ['SessionStart', { source: 'compact', turn_id: undefined }], ['SubagentStart', { agent_id: 'child' }],
  ]) {
    const text = parseJsonOutput(invoke(box, event, { session_id, ...extra })).hookSpecificOutput.additionalContext;
    const label = text.match(/session_id="([^"]+)"/)[1];
    assert.equal(label, 'codex:id--' + 'X'.repeat(118));
    if (event === 'SubagentStart') assert.match(text, /Project: org\/project/);
  }
});

test('duplicate candidates give recovery guidance and never count as saved outcomes', () => {
  const box = sandbox();
  begin(box);
  for (const op of ['upsert_project', 'search', 'list_records']) record(box, op, op);
  const result = record(box, 'upsert_record', 'duplicate', {
    isError: true, structuredContent: { ok: false, error: {
      code: 'duplicate_candidate', candidates: [{ id: 123, excerpt: 'sensitive candidate' }],
    } },
  });
  assert.match(parseJsonOutput(result).hookSpecificOutput.additionalContext, /get_record.*allow_duplicate/);
  const status = runNode(GUARDRAIL, ['status', '--session', 'session-1'], box);
  assert.doesNotMatch(status.stdout, /sensitive candidate/);
  assert.deepEqual(parseJsonOutput(status).verification.outcomes, {});
  assert.deepEqual(parseJsonOutput(status).verification.pending, []);
  assert.equal(parseJsonOutput(invoke(box, 'Stop')).decision, 'block');
});

test('deduplicated procedure requires exact readbacks and yields scoped reusable IDs only', () => {
  const box = sandbox();
  box.env.REQALL_PROJECT_NAME = 'org/project';
  begin(box);
  const call = (operation, tool_input, data, id = operation) => {
    const args = { tool_name: 'reqall:' + operation, tool_input, tool_use_id: id };
    assert.equal(invoke(box, 'PreToolUse', args).stdout.trim(), '');
    const result = invoke(box, 'PostToolUse', { ...args, tool_response: { structuredContent: { ok: true, data } } });
    assert.equal(result.status, 0, result.stderr);
  };
  call('upsert_project', { name: 'org/project' }, { project: { id: 7, name: 'org/project' } });
  call('search', {}, { results: [] });
  call('list_records', { project_id: 7, kind: 'proc' }, { records: [] }, 'procedures');
  const early = parseJsonOutput(invoke(box, 'PreToolUse', { tool_name: 'apply_patch' }));
  assert.equal(early.hookSpecificOutput.permissionDecision, 'deny');
  call('list_records', { project_id: 7, status: 'open' }, { records: [] });
  const rec = { id: 45, project_id: 7, kind: 'proc', status: 'active', title: 'private title', body: '[redacted:high_entropy]' };
  call('upsert_record', { kind: 'proc', body: 'original value' }, { action: 'deduplicated', record: rec });
  const stop = parseJsonOutput(invoke(box, 'Stop'));
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /proc #45/);
  assert.doesNotMatch(stop.reason, /private title|original value|redacted/);
  call('get_record', { id: 45 }, { record: rec });
  call('list_links', { entity_id: 45, entity_type: 'records', direction: 'outgoing' }, { links: [], total: 0 });
  call('list_records', { project_id: 7 }, { records: [] }, 'verify');
  assert.deepEqual(parseJsonOutput(invoke(box, 'Stop', { stop_hook_active: true })), { continue: true });
  const next = invoke(box, 'UserPromptSubmit', { turn_id: 'next', prompt: 'review procedure' });
  assert.match(next.stdout, /proc #45/);
  assert.doesNotMatch(next.stdout, /private title|original value|redacted/);
  assert.deepEqual(parseJsonOutput(invoke(box, 'Stop', { turn_id: 'next' })), { continue: true });
  box.env.REQALL_PROJECT_NAME = 'org/elsewhere';
  assert.doesNotMatch(invoke(box, 'UserPromptSubmit', { turn_id: 'other', prompt: 'review' }).stdout, /#45/);
});

test('work reminders can be spaced without clearing pending work or hiding commitments', () => {
  const box = sandbox();
  box.env.REQALL_PROJECT_NAME = 'org/project';
  box.env.REQALL_PERSIST_INTERVAL_MIN = '30';
  begin(box);
  invoke(box, 'PostToolUse', { tool_name: 'apply_patch', tool_use_id: 'change', tool_response: { ok: true } });
  assert.equal(parseJsonOutput(invoke(box, 'Stop')).decision, 'block');
  const next = (name, extra = {}) => parseJsonOutput(invoke(box, name, { turn_id: 'next', ...extra }));
  next('UserPromptSubmit', { prompt: 'continue' });
  assert.match(next('Stop').systemMessage, /remains incomplete/);
  const project = { name: 'org/project', id: 7 };
  const spec = { project_id: 7, id: 51, kind: 'spec', status: 'open', title: 'Title', body: 'Body' };
  for (const [op, tool_input, data] of [
    ['upsert_project', { name: project.name }, { project }],
    ['search', {}, { results: [] }], ['list_records', { project_id: 7, status: 'open' }, { records: [] }],
    ['upsert_record', spec, { record: spec }],
  ]) {
    const call = { tool_name: 'reqall:' + op, tool_use_id: op, tool_input };
    assert.equal(next('PreToolUse', call), null);
    next('PostToolUse', { ...call, tool_response: { ok: true, data } });
  }
  const stop = next('Stop');
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /#51/);
});

function reviewSession(intentTools = false) {
  const box = sandbox();
  box.env.REQALL_PROJECT_NAME = 'org/project';
  begin(box, 'Review project evidence');
  let serial = 0;
  const event = (name, extra = {}) => {
    const result = invoke(box, name, extra);
    assert.equal(result.status, 0, result.stderr);
    return parseJsonOutput(result);
  };
  function tool(tool_name, tool_input, tool_response, extra = {}) {
    const args = { tool_name, tool_input, tool_use_id: String(++serial), ...extra };
    assert.equal(event('PreToolUse', args), null);
    return event('PostToolUse', { ...args, tool_response });
  }
  const call = (op, input, data, extra) => tool('reqall:' + op, input, { structuredContent: { ok: true, data } }, extra);
  const project = { name: 'org/project', id: 7 };
  call('upsert_project', { name: project.name }, { project });
  if (intentTools) {
    call('recall', { project_name: project.name, query: 'review' }, { results: [] });
    call('unfinished', { project_id: 7 }, { sections: [], gaps: [] });
  } else {
    call('search', {}, { results: [] });
    call('list_records', { project_id: 7, status: 'open' }, { records: [] });
  }
  const rec = { id: 12, project_id: 7, kind: 'todo', status: 'resolved', title: 'Item', body: 'Done' };
  function verify(record) {
    call('get_record', { id: record.id }, { record });
    call('list_links', { entity_id: record.id, entity_type: 'records', direction: 'outgoing' }, { links: [], total: 0 });
    call('list_records', { project_id: 7 }, { records: [] });
  }
  return { event, tool, call, rec, verify };
}

test('declined approval requests do not create work and metadata-only repairs finish after readback', () => {
  const { event, tool, call, rec, verify } = reviewSession();
  call('check_project', { project_id: 7 }, { findings: [] });
  for (const name of ['request_user_input', 'functions.request_user_input', 'request_user_input_async', 'functions.request_user_input_async']) {
    tool(name, {}, { answer: 'declined' });
  }
  assert.deepEqual(event('Stop'), { continue: true });
  const spec = { ...rec, kind: 'spec', status: 'active' };
  call('upsert_record', { id: spec.id, kind: 'spec', status: 'active' }, { record: spec });
  verify(spec);
  assert.deepEqual(event('Stop'), { continue: true });
});

test('delegated review prompts at most once, without carryover or invalidating a verified outcome', () => {
  const { event, tool } = reviewSession();
  for (const name of ['spawn_agent', 'collaboration.spawn_agent', 'update_plan', 'collaboration.followup_task']) {
    tool(name, {}, { ok: true });
  }
  assert.deepEqual(event('Stop'), { continue: true });
  const report = { agent_id: 'worker', last_assistant_message: 'Read only. Nothing new.' };
  event('SubagentStop', report);
  assert.match(event('Stop').reason, /finish without writing/);
  assert.deepEqual(event('Stop', { stop_hook_active: true }), { continue: true });
  event('UserPromptSubmit', { turn_id: 'second', prompt: 'thanks' });
  assert.deepEqual(event('Stop', { turn_id: 'second' }), { continue: true });

  const root = reviewSession();
  root.call('upsert_record', root.rec, { record: root.rec });
  root.verify(root.rec);
  root.event('SubagentStop', report);
  root.tool('functions.update_plan', {}, { ok: true });
  assert.deepEqual(root.event('Stop'), { continue: true });
});

test('worker edits require actual root persistence even when the worker saved a record', () => {
  const { event, tool, call, rec, verify } = reviewSession();
  const worker = { agent_id: 'worker' };
  tool('apply_patch', {}, { ok: true }, worker);
  call('upsert_record', rec, { record: rec }, worker);
  event('SubagentStop', { ...worker, last_assistant_message: 'Saved.' });
  verify(rec);
  assert.equal(event('Stop').decision, 'block');
  call('upsert_record', rec, { record: rec });
  verify(rec);
  assert.deepEqual(event('Stop', { stop_hook_active: true }), { continue: true });
});

test('JSON text duplicate after a verified save needs matching recovery', () => {
  const { event, tool, call, rec, verify } = reviewSession();
  call('upsert_record', rec, { record: rec });
  verify(rec);
  const input = { project_id: 7, kind: 'test', title: 'Scenario' };
  const error = { code: 'duplicate_candidate', candidates: [{ id: 19, excerpt: 'private excerpt' }] };
  const reply = tool('reqall:upsert_record', input, { content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] });
  assert.match(reply.hookSpecificOutput.additionalContext, /duplicate_candidate/);
  const stop = event('Stop');
  assert.match(stop.reason, /unconfirmed/);
  assert.doesNotMatch(stop.reason, /private excerpt/);
  const record = { ...rec, ...input, id: 21 };
  call('upsert_record', { ...input, allow_duplicate: true }, { record });
  verify(record);
  assert.deepEqual(event('Stop', { stop_hook_active: true }), { continue: true });
});

test('standalone link repairs request only the missing edge readback, including after a failure', () => {
  const edge = { source_id: 9, source_table: 'records', target_id: 11, target_table: 'records', relationship: 'tests' };
  const query = { entity_id: 9, entity_type: 'records', direction: 'outgoing' };
  for (const failed of [true, false]) {
    const { event, tool, call } = reviewSession();
    tool('reqall:upsert_link', edge, failed ? { isError: true } : { ok: true });
    call('list_links', query, { links: [{ ...edge, target_id: 13 }], total: 1 });
    assert.match(event('Stop').reason, /list_links.*No extra record/);
    call('list_links', query, { links: [edge], total: 1 });
    assert.deepEqual(event('Stop', { stop_hook_active: true }), { continue: true });
  }
});

test('successful SLEEP maintenance needs a fresh summary and permits reusing its ID', () => {
  const { event, call, rec, verify } = reviewSession();
  const record = { ...rec, title: 'TASK: SLEEP maintenance' };
  call('upsert_record', record, { record });
  verify(record);
  call('sleep_apply', { project_id: 7 }, { applied: 1 });
  assert.equal(event('Stop').decision, 'block');
  const updated = { ...record, body: 'Applied one repair' };
  call('upsert_record', { id: record.id, body: updated.body }, { record: updated });
  verify(updated);
  assert.deepEqual(event('Stop', { stop_hook_active: true }), { continue: true });
});

test('Dream sample is read-only and duplicate-only dream runs finish without blocking Stop', () => {
  const box = sandbox();
  begin(box, '$dream');
  const preSample = invoke(box, 'PreToolUse', {
    tool_name: 'mcp__reqall__dream_sample',
    tool_use_id: 'dream-sample-1',
    tool_input: { project_name: 'org/repo' },
  });
  assert.equal(preSample.status, 0);
  assert.equal(preSample.stdout.trim(), '', 'dream_sample must be allowed before context');

  const { event, tool } = reviewSession();
  const input = { project_id: 7, kind: 'dream', title: 'DREAM: existing' };
  // Transient timeout followed by skipped duplicate_candidate with no successful writes must not block Stop.
  tool('reqall:upsert_record', input, { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: 'timeout' } }) }] });
  const error = { action: 'duplicate_candidate', candidates: [{ id: 42, title: 'DREAM: existing' }] };
  const reply = tool('reqall:upsert_record', input, { content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] });
  assert.match(reply.hookSpecificOutput.additionalContext, /Skip this dream/);
  assert.deepEqual(event('Stop'), { continue: true });

  // After a verified outcome, a skipped non-dream deduplication must not demand another list_records.
  const done = reviewSession();
  done.call('upsert_record', done.rec, { record: done.rec });
  done.verify(done.rec);
  const existingSpec = { id: 55, project_id: 7, kind: 'spec', status: 'open', title: 'SPEC: existing', body: 'Existing' };
  done.call('upsert_record', { project_id: 7, kind: 'dream', status: 'open', title: existingSpec.title, body: existingSpec.body }, { action: 'deduplicated', record: existingSpec });
  assert.deepEqual(done.event('Stop'), { continue: true });
});

test('reconcile audits are reads while remember and reconciliation writes require context', () => {
  const box = sandbox();
  begin(box);
  const pre = (op, tool_input) => parseJsonOutput(invoke(box, 'PreToolUse', {
    tool_name: 'mcp__codex_apps__reqall_' + op, tool_input, tool_use_id: 'attempt',
  }));
  assert.equal(pre('reconcile', { project_id: 7 }), null);
  assert.equal(pre('reconcile', { links: [], status_updates: [] }), null);
  for (const input of [{ links: [{ source_id: 1 }] }, { status_updates: [{ id: 1 }] }]) {
    assert.equal(pre('reconcile', input).hookSpecificOutput.permissionDecision, 'deny');
  }
  assert.equal(pre('remember', {}).hookSpecificOutput.permissionDecision, 'deny');
});

test('remember qualifies after exact readback and reconcile cannot stand in for an outcome', () => {
  const { tool, call, event, rec, verify } = reviewSession();
  tool('apply_patch', {}, { ok: true });
  call('reconcile', { project_id: 7 }, { rules: [] });
  assert.equal(event('Stop').decision, 'block');
  call('remember', rec, { action: 'created', record: rec });
  verify(rec);
  assert.deepEqual(event('Stop'), { continue: true });
});

test('all five intent tools work together without primitive context or write calls', () => {
  const { call, rec, event, tool } = reviewSession(true);
  const spec = { ...rec, kind: 'spec', status: 'open', id: 20 };
  call('implications', { entity_id: spec.id }, { affected: [], governed_by: [], see_also: [] });
  call('remember', spec, { action: 'updated', record: spec });
  tool('apply_patch', {}, { ok: true });
  call('remember', rec, { action: 'created', record: rec });
  const edge = { source_table: 'records', source_id: rec.id, target_table: 'records', target_id: spec.id, relationship: 'implements' };
  const update = { id: spec.id, status: 'resolved' };
  call('reconcile', { project_id: 7, links: [edge], status_updates: [update] }, {
    project: { id: 7, name: 'org/project' }, links_applied: [{ ...edge, action: 'created' }],
    status_updates_applied: [{ ...update, action: 'updated' }], rules: [],
  });
  call('get_record', { id: spec.id }, { record: { ...spec, ...update } });
  call('get_record', { id: rec.id }, { record: rec });
  call('list_links', { entity_id: rec.id, entity_type: 'records', direction: 'outgoing' }, { links: [edge], total: 1 });
  call('list_records', { project_id: 7 }, { records: [rec] });
  assert.deepEqual(event('Stop'), { continue: true });
});

test('standalone reconcile status changes prompt for exact verification without filler writes', () => {
  const { call, event, rec } = reviewSession();
  const update = { id: rec.id, status: rec.status };
  call('reconcile', { project_id: 7, status_updates: [update] }, {
    status_updates_applied: [{ ...update, action: 'unchanged' }], rules: [],
  });
  assert.match(event('Stop').reason, /get_record for #12/);
  call('get_record', { id: rec.id }, { record: rec });
  assert.deepEqual(event('Stop'), { continue: true });
});
