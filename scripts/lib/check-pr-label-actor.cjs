#!/usr/bin/env node
'use strict';

const DEFAULT_API_URL = 'https://api.github.com';
const DEFAULT_LABEL_NAME = 'allow-test-deletion';
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_PAGES = 100;

/**
 * Extract the `rel="next"` URL from an HTTP `Link` header if present.
 * Validates that the URL shares the exact same origin and protocol as `baseApiUrl`
 * so bearer tokens are never sent to an unexpected host.
 *
 * @param {string | null} linkHeader
 * @param {URL} baseApiUrl
 * @returns {string | null}
 */
function parseNextLink(linkHeader, baseApiUrl) {
  if (!linkHeader || typeof linkHeader !== 'string') {
    return null;
  }

  for (const part of linkHeader.split(',')) {
    if (!/;\s*rel=["']?next["']?/i.test(part)) {
      continue;
    }
    const match = part.match(/<([^>]+)>/);
    if (!match) {
      return null;
    }
    try {
      const candidate = new URL(match[1]);
      if (candidate.origin !== baseApiUrl.origin || candidate.protocol !== baseApiUrl.protocol) {
        throw new Error(`Unexpected pagination origin: ${candidate.origin}`);
      }
      return candidate.toString();
    } catch (err) {
      throw new Error(
        `Invalid pagination Link URL: ${err && err.message ? err.message : String(err)}`
      );
    }
  }

  return null;
}

/**
 * Check whether the most recent `labeled`/`unlabeled` timeline event for `labelName`
 * is a `labeled` event performed by `owner`.
 *
 * @param {unknown[]} events
 * @param {string} labelName
 * @param {string} owner
 * @returns {boolean}
 */
function isLatestLabelEventByOwner(events, labelName, owner) {
  if (!Array.isArray(events) || !labelName || !owner) {
    return false;
  }

  let latestLabelEvent = null;
  for (const ev of events) {
    if (
      ev &&
      typeof ev === 'object' &&
      (ev.event === 'labeled' || ev.event === 'unlabeled') &&
      ev.label &&
      typeof ev.label === 'object' &&
      ev.label.name === labelName
    ) {
      latestLabelEvent = ev;
    }
  }

  if (!latestLabelEvent || latestLabelEvent.event !== 'labeled') {
    return false;
  }

  const actorLogin =
    latestLabelEvent.actor &&
    typeof latestLabelEvent.actor === 'object' &&
    typeof latestLabelEvent.actor.login === 'string'
      ? latestLabelEvent.actor.login
      : '';

  return Boolean(actorLogin) && actorLogin.toLowerCase() === owner.toLowerCase();
}

/**
 * Query GitHub issues timeline API for a PR and return `true` only if the most recent
 * `labeled`/`unlabeled` event for `labelName` was a `labeled` event triggered by `owner`.
 * Always returns `false` (fail-closed) on any validation, HTTP, network, or parse error.
 *
 * @param {{
 *   repo?: string;
 *   owner?: string;
 *   prNumber?: string | number;
 *   token?: string;
 *   labelName?: string;
 *   apiUrl?: string;
 *   fetchImpl?: typeof fetch;
 *   timeoutMs?: number;
 *   maxPages?: number;
 *   logger?: { error: (msg: string) => void };
 * }} options
 * @returns {Promise<boolean>}
 */
async function resolveAllowTestDeletion(options) {
  const {
    repo,
    owner,
    prNumber,
    token,
    labelName = DEFAULT_LABEL_NAME,
    apiUrl = DEFAULT_API_URL,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxPages = DEFAULT_MAX_PAGES,
    logger = console,
  } = options || {};

  const prStr = prNumber !== undefined && prNumber !== null ? String(prNumber).trim() : '';
  if (
    typeof repo !== 'string' ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
    typeof owner !== 'string' ||
    owner.trim() === '' ||
    !/^[1-9]\d*$/.test(prStr) ||
    typeof token !== 'string' ||
    token.trim() === '' ||
    typeof labelName !== 'string' ||
    labelName.trim() === '' ||
    typeof fetchImpl !== 'function'
  ) {
    logger.error('Missing or invalid parameters for PR label actor verification; failing closed.');
    return false;
  }

  let baseApiUrl;
  try {
    baseApiUrl = new URL(apiUrl);
    if (baseApiUrl.protocol !== 'https:' && baseApiUrl.protocol !== 'http:') {
      logger.error(`Unsupported GitHub API protocol: ${baseApiUrl.protocol}`);
      return false;
    }
  } catch {
    logger.error(`Invalid GitHub API URL: ${String(apiUrl)}`);
    return false;
  }

  const normalizedApiBase = apiUrl.replace(/\/+$/, '');
  let nextUrl = `${normalizedApiBase}/repos/${repo}/issues/${prStr}/timeline?per_page=100`;
  const allLabelEvents = [];

  try {
    let pageCount = 0;
    while (nextUrl) {
      if (pageCount >= maxPages) {
        logger.error(`Timeline pagination exceeded maxPages=${maxPages}; failing closed.`);
        return false;
      }
      pageCount += 1;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res;
      try {
        res = await fetchImpl(nextUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'dining-memory-app-ci',
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res || !res.ok) {
        const status = res ? `${res.status} ${res.statusText || ''}`.trim() : 'no response';
        logger.error(`GitHub timeline API request failed (${status}); failing closed.`);
        return false;
      }

      const payload = await res.json();
      if (!Array.isArray(payload)) {
        logger.error('GitHub timeline API returned non-array payload; failing closed.');
        return false;
      }

      for (const ev of payload) {
        if (
          ev &&
          typeof ev === 'object' &&
          (ev.event === 'labeled' || ev.event === 'unlabeled') &&
          ev.label &&
          typeof ev.label === 'object' &&
          ev.label.name === labelName
        ) {
          allLabelEvents.push(ev);
        }
      }

      const linkHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('link') : null;
      nextUrl = parseNextLink(linkHeader, baseApiUrl);
    }
  } catch (err) {
    logger.error(
      `Failed to verify PR label actor via GitHub timeline API (${
        err && err.message ? err.message : String(err)
      }); failing closed.`
    );
    return false;
  }

  return isLatestLabelEventByOwner(allLabelEvents, labelName, owner.trim());
}

async function main() {
  const allowed = await resolveAllowTestDeletion({
    repo: process.env.GITHUB_REPOSITORY,
    owner: process.env.GITHUB_REPOSITORY_OWNER,
    prNumber: process.env.PR_NUMBER,
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
    labelName: process.env.TARGET_LABEL || DEFAULT_LABEL_NAME,
    apiUrl: process.env.GITHUB_API_URL || DEFAULT_API_URL,
  });
  process.stdout.write(allowed ? 'true' : 'false');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(
      `Unexpected error verifying PR label actor (${err && err.message ? err.message : String(err)}); failing closed.`
    );
    process.stdout.write('false');
  });
}

module.exports = {
  isLatestLabelEventByOwner,
  parseNextLink,
  resolveAllowTestDeletion,
};
