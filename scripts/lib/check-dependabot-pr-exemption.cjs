#!/usr/bin/env node
'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');

const ALLOWED_FILES = new Set(['package.json', 'package-lock.json']);
const DEPENDABOT_LOGIN = 'dependabot[bot]';
const DEPENDABOT_BRANCH_PREFIX = 'dependabot/';

/**
 * Returns true if the given GitHub pull_request event payload represents
 * a same-repository PR opened by dependabot[bot] from a dependabot/* branch.
 * Does not depend on sender/actor so owner reruns, edits, or labeling stay eligible.
 *
 * @param {unknown} event
 * @returns {boolean}
 */
function isDependabotPullRequestEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return false;
  }

  const repository = event.repository;
  if (!repository || typeof repository !== 'object' || Array.isArray(repository)) {
    return false;
  }
  const repoFullName = repository.full_name;
  if (typeof repoFullName !== 'string' || repoFullName.trim() === '' || repoFullName !== repoFullName.trim()) {
    return false;
  }

  const pr = event.pull_request;
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) {
    return false;
  }

  const user = pr.user;
  if (!user || typeof user !== 'object' || Array.isArray(user)) {
    return false;
  }
  if (user.login !== DEPENDABOT_LOGIN || user.type !== 'Bot') {
    return false;
  }

  const baseRepo = pr.base && typeof pr.base === 'object' ? pr.base.repo : null;
  const headRepo = pr.head && typeof pr.head === 'object' ? pr.head.repo : null;
  if (
    !baseRepo ||
    typeof baseRepo !== 'object' ||
    baseRepo.full_name !== repoFullName ||
    !headRepo ||
    typeof headRepo !== 'object' ||
    headRepo.full_name !== repoFullName
  ) {
    return false;
  }

  const headRef = pr.head && typeof pr.head === 'object' ? pr.head.ref : null;
  if (
    typeof headRef !== 'string' ||
    !headRef.startsWith(DEPENDABOT_BRANCH_PREFIX) ||
    headRef.length <= DEPENDABOT_BRANCH_PREFIX.length
  ) {
    return false;
  }

  return true;
}

/**
 * Parses output from `git diff --name-status --no-renames -z`.
 * Returns null on malformed output (fail-closed).
 *
 * @param {string} rawOutput
 * @returns {Array<{ status: string, path: string }> | null}
 */
function parseNameStatusZ(rawOutput) {
  if (typeof rawOutput !== 'string') {
    return null;
  }
  if (rawOutput === '') {
    return [];
  }
  if (!rawOutput.endsWith('\0')) {
    return null;
  }

  const tokens = rawOutput.slice(0, -1).split('\0');
  if (tokens.length % 2 !== 0) {
    return null;
  }

  const entries = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const status = tokens[i];
    const filePath = tokens[i + 1];
    if (!status || !filePath) {
      return null;
    }
    entries.push({ status, path: filePath });
  }
  return entries;
}

/**
 * Returns true iff there is at least one changed entry and every entry is an
 * in-place modification ('M') to root package.json or root package-lock.json.
 *
 * @param {Array<{ status: string, path: string }> | null} entries
 * @returns {boolean}
 */
function isPackageLockOnlyDiff(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return false;
  }
  return entries.every(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      entry.status === 'M' &&
      typeof entry.path === 'string' &&
      ALLOWED_FILES.has(entry.path)
  );
}

/**
 * Evaluates whether the current PR qualifies for Gate 5 (PR body Evidence Gate)
 * exemption. Strictly fail-closed: any missing field, error, or unexpected state
 * yields `{ exempt: false }`.
 *
 * @param {{
 *   targetRef?: string;
 *   workingTree?: boolean;
 *   env?: NodeJS.ProcessEnv;
 *   execFileSyncImpl?: typeof cp.execFileSync;
 *   readFileSyncImpl?: typeof fs.readFileSync;
 *   logger?: { error: (msg: string) => void };
 * }} options
 * @returns {{ exempt: boolean, reason: string }}
 */
function evaluateDependabotExemption(options) {
  const {
    targetRef = '',
    workingTree = false,
    env = process.env,
    execFileSyncImpl = cp.execFileSync,
    readFileSyncImpl = fs.readFileSync,
    logger = console,
  } = options || {};

  if (workingTree === true) {
    return { exempt: false, reason: 'working-tree mode is not eligible' };
  }
  if (!env || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'pull_request') {
    return { exempt: false, reason: 'not running in GitHub Actions pull_request event' };
  }

  const eventPath = env.GITHUB_EVENT_PATH;
  if (typeof eventPath !== 'string' || eventPath.trim() === '') {
    return { exempt: false, reason: 'GITHUB_EVENT_PATH is missing' };
  }

  let event;
  try {
    const rawEvent = readFileSyncImpl(eventPath, 'utf8');
    event = JSON.parse(rawEvent);
  } catch (err) {
    logger.error(
      `Failed to read or parse GITHUB_EVENT_PATH (${
        err && err.message ? err.message : String(err)
      }); failing closed.`
    );
    return { exempt: false, reason: 'failed to parse GITHUB_EVENT_PATH' };
  }

  if (!isDependabotPullRequestEvent(event)) {
    return { exempt: false, reason: 'event is not a same-repo dependabot[bot] PR' };
  }

  if (
    typeof targetRef !== 'string' ||
    targetRef === '' ||
    targetRef.startsWith('-') ||
    targetRef.includes('\0')
  ) {
    return { exempt: false, reason: 'invalid targetRef' };
  }

  let diffOutput;
  try {
    diffOutput = execFileSyncImpl(
      'git',
      ['diff', '--name-status', '--no-renames', '-z', targetRef, '--'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
  } catch (err) {
    logger.error(
      `Failed to inspect git diff for Dependabot exemption (${
        err && err.message ? err.message : String(err)
      }); failing closed.`
    );
    return { exempt: false, reason: 'git diff failed' };
  }

  const entries = parseNameStatusZ(diffOutput);
  if (!entries || !isPackageLockOnlyDiff(entries)) {
    return {
      exempt: false,
      reason: 'diff is not strictly M modifications to root package.json / package-lock.json',
    };
  }

  return { exempt: true, reason: 'eligible dependabot npm dependency PR' };
}

function parseArgs(argv) {
  let targetRef = '';
  let workingTree = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      if (i + 1 >= argv.length) {
        return { valid: false, targetRef: '', workingTree: false };
      }
      targetRef = argv[i + 1];
      i += 1;
    } else if (arg === '--working-tree') {
      workingTree = true;
    } else {
      return { valid: false, targetRef: '', workingTree: false };
    }
  }
  return { valid: true, targetRef, workingTree };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.valid) {
    console.error('Invalid arguments for check-dependabot-pr-exemption.cjs; failing closed.');
    process.stdout.write('NOT_EXEMPT\n');
    return;
  }

  const result = evaluateDependabotExemption({
    targetRef: parsed.targetRef,
    workingTree: parsed.workingTree,
    env: process.env,
  });

  process.stdout.write(result.exempt ? 'EXEMPT\n' : 'NOT_EXEMPT\n');
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(
      `Unexpected error checking Dependabot PR exemption (${
        err && err.message ? err.message : String(err)
      }); failing closed.`
    );
    process.stdout.write('NOT_EXEMPT\n');
  }
}

module.exports = {
  isDependabotPullRequestEvent,
  parseNameStatusZ,
  isPackageLockOnlyDiff,
  evaluateDependabotExemption,
};
