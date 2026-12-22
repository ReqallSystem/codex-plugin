#!/usr/bin/env node
import { searchGuidance, impactGuidance, writeGuidance } from './lib/tool-guidance.mjs';
import { bindSubscription, sessionLabel, subscriptionTurn, subscriptionEnd } from './lib/subscriptions.mjs';
import { isRecordWrite, isDuplicateCandidate, isMetadataUpdate, payload } from './lib/reconciliation.mjs';

import { readFileSync } from 'node:fs';
import {
  isContextOperation,
  capturePersistenceStart,
  PERSIST_WRITE_OPERATIONS,
  appendGuardrailNote,
  beginGuardrail,
  evaluateGuardrail,
  isSuccessfulToolResponse,
  loadGuardrail,
  markGuardrailDegraded,
  markStopContinuation,
  hasPersistenceActivity,
  recordToolEvidence,
  recordIntent,
  reqallOperation,
  responseRecord,
  setNonTrivial,
  updateSession,
  valueDigest,
} from './lib/guardrail-state.mjs';
import { resolveProjectName, promptProject } from './lib/project.mjs';

const CONTINUATION_MARKER = '[Reqall guardrail continuation]';
const ORCHESTRATION_TOOLS = new Set([
  'update_plan', 'functions.update_plan',
  'spawn_agent', 'functions.spawn_agent', 'collaboration.spawn_agent',
  'followup_task', 'functions.followup_task', 'collaboration.followup_task',
  'interrupt_agent', 'functions.interrupt_agent', 'collaboration.interrupt_agent',
  'collaboration.send_message',
]);

function readInput() {
  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) throw new Error('Reqall hook expected a JSON object on stdin.');
  const input = JSON.parse(raw);
  if (!input || typeof input !== 'object' || typeof input.hook_event_name !== 'string') {
    throw new Error('Reqall hook input is missing hook_event_name.');
  }
  return input;
}

function output(value) {
  if (value !== null && value !== undefined) process.stdout.write(`${JSON.stringify(value)}\n`);
}

function hookContext(eventName, additionalContext) {
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext,
    },
  };
}

function options(input, allowCurrent = true) {
  return {
    sessionId: input.session_id,
    turnId: input.turn_id,
    cwd: input.cwd || process.cwd(),
    env: process.env,
    allowCurrent,
  };
}

function isNonTrivialPrompt(prompt) {
  if (typeof prompt !== 'string') return false;
  const value = prompt.trim();
  if (!value || /^(hi|hello|hey|thanks|thank you|ok|okay)[!.?\s]*$/i.test(value)) return false;
  // Only explicit bookkeeping-only requests bypass prompt-level persistence.
  if (/^(?:please\s+)?(?:git\s+)?(?:commit(?:\s+and\s+push)?|push)(?:\s+(?:(?:the|these|those|all|pending|existing|other)\s+)*(?:changes|stuff|work|commits))?[.!?\s]*$/i.test(value)) return false;
  return /\b(implement|update|change|edit|fix|debug|bug|refactor|migrat|architect|design|create|add|remove|test|build|review|audit|evaluate|inspect|assess|examine|research|analy[sz]e|investigate|diagnose|release|deploy|merge|document)\w*\b/i.test(value);
}

function intentContext(state) {
  const ids = (state?.intents || []).map((record) => `#${record.id}`).join(', ');
  return ids ? `Consulted intent hints (reads are not commitments): ${ids}. Use get_record for criteria; link outcomes with implements and unresolved gaps with blocks.` : '';
}

function writeContext(state) {
  if (!state) return '';
  const v = state.verification;
  const recent = new Map((state.recent || []).map(item => [item.id, item.kind]));
  const outcomes = Object.entries(v.outcomes).sort(([, a], [, b]) => a.writtenAt - b.writtenAt);
  for (const [id, outcome] of outcomes) {
    recent.delete(Number(id));
    recent.set(Number(id), outcome.kind);
  }
  const hints = [...recent].slice(-20).map(([id, kind]) => `${kind} #${id}`);
  return [
    `On every Reqall write that accepts it pass session_id="${sessionLabel(state.sessionId)}". Keep subscriber separate.`,
    hints.length ? `Recent outcomes for this project: ${hints.join(', ')}. Read before reuse and update matching records by ID.` : '',
    v.failedWrites?.length ? 'Check failed record writes. Recover only matching items within approval or report the unresolved failure.' : '',
    v.pending.length ? `Partial saves needing same-ID recovery: ${v.pending.join(', ')}.` : '',
    v.commitments.length ? `Written intent IDs to reconcile: ${v.commitments.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

function contextContract(state) {
  const evaluation = evaluateGuardrail(state);
  const status = evaluation.degraded
    ? `degraded (${evaluation.reason})`
    : evaluation.ok || evaluation.code === 12 ? 'complete' : evaluation.reason;
  const contract = [
    'Reqall memory autopilot is active for this plugin.',
    `Project: ${state?.project || 'resolve from REQALL_PROJECT_NAME → network git origin → labelled prompt/retained selection → ancestor .reqall.yml/.yaml → package.json/go.mod/Cargo.toml → known workspace-relative path → .machine/<short-lower-hostname>/<os-user>'}.`,
    `Context status: ${status}.`,
    'Successful standalone git add/commit/push is bookkeeping: keep context gating, but do not create a record or memory footer solely for it. Persist substantive findings, edits, tests and pending commitments.',
    'Reuse this host-bound identity for all recall and persistence; do not re-resolve mid-turn.',
    'Before any mutation on non-trivial work, call Reqall upsert_project, then recall and unfinished when the server offers them, otherwise search and list_records (status open).',
    'If supported, also list all project procedures (kind proc, no status filter), skip inactive/archived, read and follow applicable steps. Save or correct reusable procedures before finishing.',
    searchGuidance, impactGuidance, writeGuidance,
    'For agreed new behavior or architecture, use reqall:intend after context and before edits; skip routine fixes and chores.',
    `Session: ${state?.sessionId || 'unknown'}; work revision: ${state?.verification?.revision ?? 0}.`,
    'Successful Reqall tool-call IDs are captured automatically; free-form claims do not satisfy the guardrail.',
    'Before the root turn ends, persist each meaningful outcome with remember (fallback upsert_record); links and SLEEP changes are supplemental. Read back each outcome with get_record and outgoing list_links, then verify with list_records. Select existing intent by ID with its verified title and body. Metadata corrections do not select intent. Every written intent needs implements or open todo blocks coverage.',
    'Subagents may add notes, but the root agent owns final persistence.',
    writeContext(state),
    intentContext(state),
  ];
  if (evaluation.degraded) {
    contract.push('Reqall is unavailable in bounded degraded mode; continue the user task and disclose that context and persistence did not run.');
  }
  return contract.join(' ');
}

function sessionStart(input) {
  if (['compact', 'resume'].includes(input.source)) {
    const state = loadGuardrail(options(input, true));
    return hookContext('SessionStart', [
      contextContract(state),
      'Continue the original task from its saved state. Compaction or resume does not complete persistence.',
    ].join(' '));
  }
  return hookContext('SessionStart', [
    'Reqall memory autopilot is installed.',
    input.session_id ? `Use session_id="${sessionLabel(input.session_id)}" on Reqall writes that accept it.` : '',
    'For non-trivial work, retrieve project context before mutation and persist outcomes before the root turn ends.',
    searchGuidance, impactGuidance, writeGuidance,
    'Hook state is isolated under PLUGIN_DATA; review hook trust with /hooks after plugin changes.',
  ].join(' '));
}

async function userPromptSubmit(input) {
  const prompt = typeof input.prompt === 'string' ? input.prompt : '';
  if (prompt.startsWith(CONTINUATION_MARKER) || /^\s*<(?:task-notification|agent-notification|subagent-notification)\b/i.test(prompt)) {
    const current = loadGuardrail(options(input, true));
    return hookContext('UserPromptSubmit', contextContract(current));
  }
  const session = updateSession(options(input), st => {
    st.selectedProject = promptProject(prompt) || st.selectedProject || '';
  });
  const state = beginGuardrail({
    ...options(input, false),
    task: prompt,
    project: resolveProjectName(input.cwd || process.cwd(), process.env, prompt, session?.selectedProject),
    nonTrivial: isNonTrivialPrompt(prompt),
  });
  updateSession(options(input), st => {
    if (st.project !== state.project) { st.project = state.project; st.projectId = null; st.pending = []; st.ack = null; }
  });
  const updates = await subscriptionTurn(options(input));
  return hookContext('UserPromptSubmit', [contextContract(state), updates].filter(Boolean).join('\n\n'));
}

function hasShellControlSyntax(command) {
  return /[\r\n;<>&`|]|\$\(|@\(/.test(command);
}

function isSafeGitInspection(command) {
  if (!/^git(?:\.exe)?(?:\s|$)/i.test(command)) return false;
  let rest = command.replace(/^git(?:\.exe)?\s*/i, '');
  if (/^--version\s*$/i.test(rest)) return true;

  while (rest) {
    const safeDirectory = rest.match(/^-c\s+safe\.directory=(?:"[^"]+"|'[^']+'|\S+)\s+/i);
    const workingDirectory = rest.match(/^-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+/i);
    const noPager = rest.match(/^--no-pager\s+/i);
    const prefix = safeDirectory || workingDirectory || noPager;
    if (!prefix) break;
    rest = rest.slice(prefix[0].length);
  }

  if (/--(?:output|ext-diff|textconv|open-files-in-pager)(?:=|\s|$)/i.test(rest)) return false;
  const match = rest.match(/^([a-z-]+)(?:\s+(.*))?$/i);
  if (!match) return false;
  const subcommand = match[1].toLowerCase();
  const args = (match[2] || '').trim();
  if (new Set([
    'status',
    'diff',
    'log',
    'show',
    'rev-parse',
    'ls-files',
    'grep',
    'cat-file',
    'ls-tree',
    'describe',
    'name-rev',
    'shortlog',
    'blame',
  ]).has(subcommand)) return true;
  if (subcommand === 'branch') {
    return !args || /^(--show-current|--list|-a\b|--all\b|-r\b|--remotes\b|-v\b|--verbose\b)/i.test(args);
  }
  if (subcommand === 'remote') {
    return !args || /^(-v|--verbose|get-url\b|show\b)/i.test(args);
  }
  if (subcommand === 'tag') return !args || /^(--list|-l\b)/i.test(args);
  if (subcommand === 'worktree') return /^list(?:\s|$)/i.test(args);
  if (subcommand === 'submodule') return /^status(?:\s|$)/i.test(args);
  if (subcommand === 'config') {
    return /^(--get\b|--get-all\b|--get-regexp\b|--list\b|-l\b|--show-origin\b)/i.test(args);
  }
  return false;
}

function isSafeInspectionCommand(command) {
  if (/^(rg|ripgrep)(?:\.exe)?(?:\s|$)/i.test(command)) {
    return !/\s--(?:pre(?:-glob)?|hostname-bin)(?:=|\s|$)/i.test(command);
  }
  const nodeCheck = /^node(?:\.exe)?\s+--check\s+(?:"(?!-)[A-Za-z0-9_./\\:+ \-]+"|'(?!-)[A-Za-z0-9_./\\:+ \-]+'|(?!-)[A-Za-z0-9_./\\:+\-]+)\s*$/i;
  return [
    /^(Get-Content|Get-ChildItem|Select-String|Test-Path|Resolve-Path|Get-Item|Get-Location|Get-Command|Get-FileHash|Get-Acl)(?:\s|$)/i,
    /^(cat|ls|dir|pwd|head|tail|wc|stat|file|which|where|type|more)(?:\.exe)?(?:\s|$)/i,
    nodeCheck,
    /^(node|npm|pnpm|yarn|python|python3|py|cargo|go|flutter|dart)(?:\.exe|\.cmd)?\s+--version\s*$/i,
  ].some((pattern) => pattern.test(command)) || isSafeGitInspection(command);
}

function isSafeReadOnlyShell(command) {
  if (typeof command !== 'string' || !command.trim()) return false;
  const trimmed = command.trim();
  if (hasShellControlSyntax(trimmed)) return false;
  return isSafeInspectionCommand(trimmed);
}

function isMutatingShell(command) {
  return !isSafeReadOnlyShell(command);
}

// This is a memory-density classification, never a pre-context safety allowlist.
// Unknown syntax, Git global options/aliases and failed calls stay substantive.
function isGitBookkeeping(input, success) {
  const command = shellCommand(input);
  return success && isShellToolName(input.tool_name)
    && typeof command === 'string' && !hasShellControlSyntax(command)
    && !/[$\\]/.test(command)
    && !/--(?:exec|receive-pack|upload-pack)(?:=|\s|$)/i.test(command)
    && /^git(?:\.exe)?\s+(?:add|commit|push)(?:\s|$)/i.test(command.trim());
}

function shellCommand(input) {
  const toolInput = input?.tool_input;
  if (!toolInput || typeof toolInput !== 'object') return undefined;
  // Codex's unified exec tool uses `cmd`; older Bash/shell hooks use
  // `command`. Supporting both keeps classification consistent across hosts.
  return typeof toolInput.cmd === 'string' ? toolInput.cmd : toolInput.command;
}

function isShellToolName(toolName) {
  return new Set([
    'bash',
    'shell_command',
    'exec_command',
    'functions.exec_command',
    'functions:exec_command',
    'functions/exec_command',
  ]).has(String(toolName || '').toLowerCase());
}

function isMutatingTool(input) {
  const toolName = String(input.tool_name || '');
  const normalizedToolName = toolName.toLowerCase();
  const operation = reqallOperation(toolName);
  if (operation) {
    if (operation === 'reconcile') {
      return ['links', 'status_updates'].some(key => {
        const value = input.tool_input?.[key];
        return value !== undefined && (!Array.isArray(value) || value.length > 0);
      });
    }
    return PERSIST_WRITE_OPERATIONS.includes(operation)
      || [
        'delete_record',
        'delete_link',
        'delete_project',
        'share_project',
        'revoke_share',
        'sleep_candidates',
      ].includes(operation);
  }
  const safeHostTools = new Set([
    'get_goal',
    'view_image',
    'list_mcp_resources',
    'list_mcp_resource_templates',
    'read_mcp_resource',
    'list_agents',
    'wait_agent',
    'collaboration.list_agents',
    'collaboration.wait_agent',
    // Code-mode source is inert; Codex hooks every nested tool call separately.
    'functions.exec',
    'functions.wait',
    'request_user_input',
    'functions.request_user_input',
    'request_user_input_async',
    'functions.request_user_input_async',
  ]);
  if (safeHostTools.has(normalizedToolName)) return false;
  if (/^(apply_patch|edit|write)$/i.test(normalizedToolName)) return true;
  if (isShellToolName(normalizedToolName)) {
    return isMutatingShell(shellCommand(input));
  }
  return true;
}

function preToolUse(input) {
  if (!isMutatingTool(input)) return null;
  let state = loadGuardrail(options(input, true));
  if (!state) {
    state = beginGuardrail({
      ...options(input, false),
      task: 'action proposed before UserPromptSubmit state',
      project: resolveProjectName(input.cwd || process.cwd()),
      nonTrivial: false,
    });
  }
  // Gating a proposed action is not evidence that it executed.
  const evaluation = evaluateGuardrail({ ...state, nonTrivial: true });
  if (evaluation.degraded) {
    return hookContext(
      'PreToolUse',
      'Reqall is unavailable in bounded degraded mode. Continue the user task, but disclose that Reqall context and persistence did not run.',
    );
  }
  if (evaluation.ok || evaluation.code === 12) {
    if (isRecordWrite(reqallOperation(input.tool_name)) && !input.agent_id) capturePersistenceStart(options(input, true), input.tool_use_id);
    return null;
  }
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Reqall context is required before mutation: ${evaluation.reason}. Call upsert_project, recall (or search), and unfinished (or list_records), then retry.`,
    },
  };
}

function phaseForOperation(operation) {
  if (['upsert_project', 'search', 'list_records', 'get_record', 'list_links', 'impact', 'check_project', 'recall', 'unfinished', 'implications', 'dream_sample'].includes(operation)) return 'context';
  if (PERSIST_WRITE_OPERATIONS.includes(operation)) return 'persist';
  return 'document';
}

function looksLikeTestCommand(command) {
  return typeof command === 'string' && /\b(test|pytest|vitest|jest|mocha|cargo\s+test|flutter\s+test|go\s+test)\b/i.test(command);
}

function classifyReqallOutage(response) {
  let serialized;
  try {
    serialized = typeof response === 'string' ? response : JSON.stringify(response);
  } catch {
    return '';
  }
  if (typeof serialized !== 'string') return '';

  if (
    /"(?:status|statusCode|httpStatus)"\s*:\s*(?:401|403)\b/i.test(serialized)
    || /\b(?:unauthorized|authentication (?:required|failed)|reauthentication required|invalid token|token expired|login required)\b/i.test(serialized)
  ) return 'auth';
  if (
    /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)\b/i.test(serialized)
    || /\b(?:network error|fetch failed|connection refused|dns failure|socket hang up|offline)\b/i.test(serialized)
  ) return 'network';
  if (
    /"(?:status|statusCode|httpStatus)"\s*:\s*(?:502|503|504)\b/i.test(serialized)
    || /\b(?:service unavailable|temporarily unavailable|bad gateway|gateway timeout)\b/i.test(serialized)
  ) return 'service';
  return '';
}

function activityObserved(input, success) {
  let result = input.tool_response;
  if (typeof result === 'string') { try { result = JSON.parse(result); } catch { return success; } }
  if (result?.executed === false || ['blocked', 'denied', 'cancelled', 'unexecuted'].includes(result?.status)) return false;
  if (!isShellToolName(input.tool_name)) return success;
  const code = result?.exit_code ?? result?.exitCode;
  return success || result?.executed === true || (Number.isInteger(code) && code !== -1);
}

async function postToolUse(input) {
  const state = loadGuardrail(options(input, true));
  if (!state) return null;
  const operation = reqallOperation(input.tool_name);
  const success = isSuccessfulToolResponse(input.tool_response);
  if (operation) {
    if (operation === 'upsert_project' && success) {
      const project = payload(input.tool_response)?.project;
      if (project?.name === state.project && input.tool_input?.name === state.project && Number.isSafeInteger(project.id)) {
        bindSubscription(options(input), state.project, project.id);
      }
    }
    const record = isRecordWrite(operation) || operation === 'get_record'
      ? responseRecord(input.tool_response) : null;
    const kind = record?.kind ?? input.tool_input?.kind;
    const status = record?.status ?? input.tool_input?.status ?? 'open';
    const skippedNonDreamDedup = isRecordWrite(operation) && success
      && payload(input.tool_response)?.action === 'deduplicated'
      && input.tool_input?.kind === 'dream' && input.tool_input?.id == null
      && record && record.kind !== 'dream';
    const intentWrite = isRecordWrite(operation) && !isMetadataUpdate(input.tool_input)
      && !skippedNonDreamDedup
      && ['spec', 'arch'].includes(kind) && ['open', 'active'].includes(status);
    const failure = isRecordWrite(operation) && !success ? payload(input.tool_response) : null;
    const duplicate = isDuplicateCandidate(failure);
    recordToolEvidence(options(input, true), {
      phase: operation === 'reconcile' ? (isMutatingTool(input) ? 'persist' : 'context')
        : intentWrite ? 'intent' : phaseForOperation(operation),
      operation,
      toolName: input.tool_name,
      toolUseId: input.tool_use_id,
      success,
      skippedDreamDuplicate: (duplicate && input.tool_input?.kind === 'dream') || Boolean(skippedNonDreamDedup),
      source: 'PostToolUse',
      inputDigest: valueDigest(input.tool_input),
      resultDigest: valueDigest(input.tool_response),
      input: input.tool_input, result: input.tool_response,
    });
    if (success && record && !skippedNonDreamDedup) recordIntent(options(input, true), record);
    if (duplicate) {
      if (input.tool_input?.kind === 'dream') {
        return hookContext('PostToolUse', 'duplicate_candidate saved no dream record. Skip this dream and note the matching candidate; do not pass allow_duplicate: true or overwrite the existing dream.');
      }
      return hookContext('PostToolUse', 'duplicate_candidate saved no record or links. Inspect candidates with get_record. Stay within approval and ask again if Check would change a different record. Update the same item by ID preserving existing details. Only for a genuinely different item retry with allow_duplicate: true if supported.');
    }
    if (operation === 'delete_link') {
      return hookContext('PostToolUse', 'Verify link removal with list_links on the original endpoint. Report failures. Never repeat a deletion blindly.');
    }
    if (!success && isContextOperation(operation)) {
      const outage = classifyReqallOutage(input.tool_response);
      if (outage) {
        markGuardrailDegraded(options(input, true), {
          code: outage,
          operation,
          toolUseId: input.tool_use_id,
        });
        return hookContext(
          'PostToolUse',
          `Reqall entered bounded degraded mode because the ${outage} path is unavailable. Continue the user task and disclose that Reqall context and persistence did not run.`,
        );
      }
    }
    if (operation === 'upsert_project' && success) {
      const updates = await subscriptionTurn(options(input));
      if (updates) return hookContext('PostToolUse', updates);
    }
    return null;
  }

  // These calls remain context-gated. Only the actual tools run by a worker
  // establish mutation/test evidence, never its launch or the root's plan.
  if (ORCHESTRATION_TOOLS.has(input.tool_name)) return null;
  const mutation = isMutatingTool(input);
  const operational = mutation && isGitBookkeeping(input, success);
  const test = mutation && !operational && isShellToolName(input.tool_name)
    && looksLikeTestCommand(shellCommand(input));
  if ((mutation || test) && activityObserved(input, success)) {
    if (mutation && !operational && !state.nonTrivial) setNonTrivial(options(input, true));
    recordToolEvidence(options(input, true), {
      phase: test ? 'test' : 'document',
      operation: operational ? 'operational' : test ? 'test' : 'mutation',
      toolName: input.tool_name,
      toolUseId: input.tool_use_id,
      success,
      source: 'PostToolUse',
      inputDigest: valueDigest(input.tool_input),
      resultDigest: valueDigest(input.tool_response),
      input: input.tool_input, result: input.tool_response,
    });
  }
  return null;
}

function subagentStart(input) {
  const state = loadGuardrail(options(input, true));
  if (state) {
    appendGuardrailNote(options(input, true), {
      kind: 'subagent-start',
      sourceId: input.agent_id,
      message: `Subagent ${input.agent_type || 'worker'} started; root retains persistence ownership.`,
    });
  }
  const evaluation = evaluateGuardrail(state);
  const contextStatus = evaluation.degraded
    ? 'unavailable in bounded degraded mode'
    : evaluation.code === 12 || evaluation.ok ? 'complete' : 'incomplete';
  return hookContext(
    'SubagentStart',
    `Reqall context is ${contextStatus}. Project: ${state?.project || 'use parent binding'}. ${writeContext(state)} Report concrete findings to the root, and do not claim final persistence; the root agent owns it.`,
  );
}

function subagentStop(input) {
  const state = loadGuardrail(options(input, true));
  if (state) {
    appendGuardrailNote(options(input, true), {
      kind: 'subagent-stop',
      sourceId: input.agent_id,
      message: `Subagent ${input.agent_type || 'worker'} stopped; root should review its result.`,
      digest: input.last_assistant_message ? valueDigest(input.last_assistant_message) : null,
    });
  }
  return { continue: true };
}

function reminderDue(input, idle) {
  const minutes = Number(idle ? process.env.REQALL_IDLE_PERSIST_INTERVAL_MIN : process.env.REQALL_PERSIST_INTERVAL_MIN);
  const interval = Number.isFinite(minutes) && minutes > 0 ? minutes * 60000 : 0;
  if (!interval) return !idle;
  let due = false;
  updateSession(options(input), session => {
    const field = idle ? 'idleReminderAt' : 'workReminderAt';
    const now = Date.now();
    if (now - (session[field] || 0) >= interval) {
      session[field] = now;
      due = true;
    }
  });
  return due;
}

function stop(input) {
  let state = loadGuardrail(options(input, true));
  let evaluation = evaluateGuardrail(state);
  if (evaluation.degraded) {
    return {
      continue: true,
      systemMessage: `Reqall degraded mode: ${evaluation.reason}. The final response must disclose that Reqall context and persistence did not run.`,
    };
  }
  const active = input.stop_hook_active === true;
  if (!state) return { continue: true };
  const statusCheck = state.statusChecks?.[0];
  const edge = state.linkChecks?.[0];
  if ((statusCheck || edge) && (!hasPersistenceActivity(state) || evaluation.ok)) {
    const reason = [
      statusCheck && `Verify reconciled status with get_record for #${statusCheck.id}.`,
      edge && `Verify the link from ${edge.source_table}#${edge.source_id} to ${edge.target_table}#${edge.target_id} with list_links.`,
      'Report unresolved repairs. No extra record is needed.',
    ].filter(Boolean).join(' ');
    if (active || !markStopContinuation(options(input, true)).newlyIssued) return { continue: true, systemMessage: reason };
    return { decision: 'block', reason: `${CONTINUATION_MARKER} ${reason}` };
  }
  if (!hasPersistenceActivity(state)) {
    if (active || state.stopContinuationIssuedAt) return { continue: true };
    const delegated = state.notes.some(note => note.kind === 'subagent-stop' && note.digest);
    if (!delegated && (state.evidence.length || !reminderDue(input, true))) return { continue: true };
    if (!markStopContinuation(options(input, true)).newlyIssued) return { continue: true };
    const action = delegated
      ? 'The root should review delegated findings and persist only new durable knowledge.'
      : 'Check for decisions worth saving from this conversation.';
    return {
      decision: 'block',
      reason: `${CONTINUATION_MARKER} ${action} If none, finish without writing. ${writeContext(state)}`,
    };
  }
  if (evaluation.ok) return { continue: true };
  if (!active && !state.stopContinuationIssuedAt && !state.verification.commitments.length
      && !state.verification.pending.length && !state.verification.failedWrites?.length && !reminderDue(input, false)) {
    return { continue: true, systemMessage: `Reqall persistence remains incomplete (${evaluation.reason}).` };
  }
  if (evaluation.code === 13 && !active) {
    state = beginGuardrail({
      ...options(input, false),
      task: state.task,
      project: state.project,
      nonTrivial: state.nonTrivial,
    });
    evaluation = evaluateGuardrail(state);
  }
  const continuation = markStopContinuation(options(input, true));
  if (active || !continuation.newlyIssued) {
    return {
      continue: true,
      systemMessage: `Reqall guardrail did not continue again to prevent a loop; this turn was not persisted completely (${evaluation.reason}).`,
    };
  }

  const action = evaluation.code === 11
    ? 'The root must complete Reqall context with upsert_project, recall (or search), and unfinished (or list_records) before finishing.'
    : evaluation.code === 13
      ? 'The root must begin a fresh Reqall task, reload context, and persist its outcome before finishing.'
      : 'Repair only the missing evidence below, then verify with project list_records. Reuse saved outcomes; rewrite only for new work, changed content or partial-save recovery. Do not invent records or links to satisfy the guardrail. Capture any substantive finding discovered during recovery.';
  return {
    decision: 'block',
    reason: `${CONTINUATION_MARKER} ${action} ${writeContext(state)} ${intentContext(state)} Current guardrail status: ${evaluation.reason}.`,
  };
}

function dispatch(input) {
  switch (input.hook_event_name) {
    case 'SessionStart': return sessionStart(input);
    case 'SessionEnd': return subscriptionEnd(options(input));
    case 'UserPromptSubmit': return userPromptSubmit(input);
    case 'PreToolUse': return preToolUse(input);
    case 'PostToolUse': return postToolUse(input);
    case 'SubagentStart': return subagentStart(input);
    case 'SubagentStop': return subagentStop(input);
    case 'Stop': return stop(input);
    default: return null;
  }
}

try {
  output(await dispatch(readInput()));
} catch (error) {
  console.error(`[reqall-hook] ${error.message}`);
  process.exit(1);
}
