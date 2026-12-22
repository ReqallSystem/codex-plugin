#!/usr/bin/env node
import { searchGuidance, impactGuidance, writeGuidance } from './lib/tool-guidance.mjs';

import { relative, resolve } from 'node:path';
import { parseArgs, resolveProjectName, resolveTaskSummary } from './lib/project.mjs';
import { loadGuardrail } from './lib/guardrail-state.mjs';

function commandProject(args) {
  if (typeof args.project === 'string' && args.project.trim()) return args.project.trim();
  const sessionId = args.session || process.env.REQALL_SESSION_ID || process.env.CODEX_SESSION_ID;
  // Only consult the named host session, never an arbitrary latest/manual session.
  const state = sessionId ? loadGuardrail({
    sessionId,
    turnId: args.turn || process.env.REQALL_TURN_ID || process.env.CODEX_TURN_ID,
    allowCurrent: true,
  }) : null;
  return state?.project || resolveProjectName(process.cwd(), process.env, resolveTaskSummary(args));
}

function fail(message, code = 1) {
  console.error(`[reqall-codex-plugin] ${message}`);
  process.exit(code);
}

function usage() {
  console.log('Reqall Codex Plugin Helpers');
  console.log();
  console.log('Usage:');
  console.log('  reqall-codex-plugin project');
  console.log('  reqall-codex-plugin context [--task "summary"] [--file path] [--query text]');
  console.log('  reqall-codex-plugin pre-edit --file path [--task "summary"]');
  console.log('  reqall-codex-plugin document [--tool name] [--files a,b] [--summary text]');
  console.log('  reqall-codex-plugin persist [--task "summary"] [--tests text] [--follow-up text]');
  console.log('  reqall-codex-plugin review [--scope open|recent]');
  console.log('  reqall-codex-plugin check [--rule name] [--project name]');
}

function printList(title, items) {
  console.log(title);
  for (const item of items) {
    console.log(`- ${item}`);
  }
}

function normalizeFiles(rawFiles) {
  if (!rawFiles) {
    return [];
  }
  return String(rawFiles)
    .split(',')
    .map((file) => file.trim())
    .filter(Boolean)
    .map((file) => relative(process.cwd(), resolve(process.cwd(), file)) || '.');
}

function optionalPath(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return '';
  }
  return relative(process.cwd(), resolve(process.cwd(), value)) || '.';
}

function projectCommand(args) {
  console.log(commandProject(args));
}

function contextCommand(args) {
  const project = commandProject(args);
  const task = resolveTaskSummary(args);
  const file = optionalPath(args.file);

  console.log('Automatic context injection checklist:');
  printList('', [
    `Resolve project as \`${project}\`.`,
    'Call `reqall:upsert_project` and store `project_id`.',
    `Call \`reqall:recall\` when the server offers it, otherwise \`reqall:search\`, using task/query \`${task || 'current task'}\`${file ? `. Separately search for the literal path \`${file}\`` : ''}.`,
    'Call `reqall:unfinished` when the server offers it, otherwise `reqall:list_records` with `status: "open"`.',
    'If supported, list all pages of kind proc without a status filter. Skip inactive/archived and read applicable procedures.',
    searchGuidance, impactGuidance,
    'For agreed new behavior or architecture, use `reqall:intend` before editing.',
    'Trusted Reqall hooks capture successful tool-call IDs automatically.',
  ]);
}

function preEditCommand(args) {
  if (typeof args.file !== 'string' || !args.file.trim()) {
    fail('`pre-edit` requires --file <path>.');
  }

  const project = commandProject(args);
  const file = optionalPath(args.file);
  const task = resolveTaskSummary(args);

  console.log('Pre-edit Reqall bootstrap:');
  printList('', [
    `Project: \`${project}\``,
    `Target file: \`${file}\``,
    `Task summary: \`${task || 'current change'}\``,
    'Search Reqall for this file/component before editing.',
    searchGuidance, impactGuidance,
    'Follow applicable project procedures.',
    'Inspect open records related to this path or subsystem.',
    'Bring forward any linked tests, specs, follow-ups, and unresolved issues before making changes.',
  ]);
}

function documentCommand(args) {
  const files = normalizeFiles(args.files);
  const tool = args.tool || 'tool';
  const summary = args.summary || 'No summary provided.';

  console.log('Incremental documentation checklist:');
  printList('', [
    `Tool/event: \`${tool}\``,
    `Summary: ${summary}`,
    `Touched files: ${files.length > 0 ? files.map((file) => `\`${file}\``).join(', ') : 'none supplied'}`,
    'Draft concise Reqall record payloads for completed implementation, tests, and follow-ups.',
    'Capture unresolved failures as open issue/todo records.',
    searchGuidance, writeGuidance,
    'Look up matches before writing. Update a matching procedure by ID and retire obsolete procedures as inactive.',
    'Link related records when the changed files share a component or decision.',
    'Do not copy raw commands, credentials, or complete tool results into guardrail state.',
  ]);
}

function persistCommand(args) {
  const project = commandProject(args);
  const task = resolveTaskSummary(args);

  console.log('Final persistence checklist:');
  printList('', [
    `Project: \`${project}\``,
    `Task summary: \`${task || 'current task'}\``,
    'Enumerate all completed work items from this turn.',
    'Upsert resolved issue/todo/arch records for completed work.',
    searchGuidance, writeGuidance,
    'Reuse matching IDs. Inspect duplicate_candidate before retrying. Pass the codex session_id label when supported.',
    'Save or correct recurring steps as active proc, falling back to info when available. Retire obsolete steps as inactive.',
    'Use work/info kinds and inline links only if the current tool schema supports them.',
    'Reconcile intent: implements for outcomes, tests for verification, blocks for remaining gaps.',
    'Persist verification as `kind=test`.',
    `Persist follow-ups${args['follow-up'] ? `: ${args['follow-up']}` : ' if any remain unresolved'}.`,
    `Persist test/build evidence${args.tests ? `: ${args.tests}` : ''}.`,
    'Write outcomes after the latest mutation/test, read back exact records and outgoing links, then list project records.',
    'Let trusted hooks capture the persistence write and verification tool-call IDs.',
  ]);
}

function reviewCommand(args) {
  const scope = args.scope || 'open';
  const project = commandProject(args);

  console.log('Review workflow checklist:');
  printList('', [
    `Project: \`${project}\``,
    `Scope: \`${scope}\``,
    'Prefer unfinished for priorities. Use list_records for exact filters or older servers.',
    writeGuidance,
    'Open the most relevant records for detailed review.',
    'Resolve/archive stale records and link related active work.',
    'Capture any new follow-up records discovered during review.',
  ]);
}

function checkCommand(args) {
  printList('Reqall Check workflow checklist:', [
    `Project: ${commandProject(args)}`,
    'If neither reconcile nor check_project is available, report that and stop. Do not reconstruct the check locally.',
    `Run read-only reconcile (omit links and status_updates) or fall back to check_project with project_id or, when its schema supports it, project_name${args.rule ? ` and rule ${args.rule}` : ''}. Report per-rule counts.`,
    'Group findings by record and inspect open blockers. Confirm the checkout matches the target before using repository evidence.',
    'Show evidence, destination and audience. Ask before writing. Seek revised approval if duplicate recovery changes the target.',
    'Apply approved links and status_updates with reconcile. Verify links_applied, status_updates_applied and compare returned rules to initial counts. Otherwise use separate writes and rerun check_project. Report unresolved findings.',
  ]);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    usage();
    return;
  }

  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    fail(error.message);
  }
  const command = args._[0];

  if (command === 'project') return projectCommand(args);
  if (command === 'context') return contextCommand(args);
  if (command === 'pre-edit') return preEditCommand(args);
  if (command === 'document') return documentCommand(args);
  if (command === 'persist') return persistCommand(args);
  if (command === 'review') return reviewCommand(args);
  if (command === 'check') return checkCommand(args);

  fail(`Unknown command: ${command}`);
}

main();
