#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Resolve the Android runtimeVersion (fingerprint hash) for `rootDir` using `expo-updates`'s
 * own resolver (`resolveRuntimeVersionAsync`) so release builds and OTA checks match `eas update`.
 *
 * @param {string} rootDir
 * @returns {Promise<{ runtimeVersion: string | null; workflow: string }>}
 */
async function resolveAndroidFingerprint(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const resolverModulePath = require.resolve(
    'expo-updates/utils/build/resolveRuntimeVersionAsync',
    {
      paths: [resolvedRoot],
    }
  );
  const { resolveRuntimeVersionAsync } = require(resolverModulePath);
  const result = await resolveRuntimeVersionAsync(
    resolvedRoot,
    'android',
    {},
    { workflowOverride: 'generic' }
  );
  return {
    runtimeVersion: result && result.runtimeVersion ? String(result.runtimeVersion).trim() : null,
    workflow: result && result.workflow ? String(result.workflow) : 'generic',
  };
}

function parseCliArgs(argv) {
  let rootDir = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) {
      rootDir = argv[i + 1];
      i += 1;
    }
  }
  return { rootDir };
}

async function main() {
  const { rootDir } = parseCliArgs(process.argv.slice(2));
  const resolvedRoot = path.resolve(rootDir);
  if (!fs.existsSync(path.join(resolvedRoot, 'node_modules', 'expo-updates'))) {
    console.error(`expo-updates is not installed under ${resolvedRoot}`);
    process.exit(2);
  }

  const { runtimeVersion } = await resolveAndroidFingerprint(resolvedRoot);
  if (!runtimeVersion) {
    console.error('Failed to resolve Android fingerprint runtimeVersion.');
    process.exit(1);
  }
  process.stdout.write(runtimeVersion);
}

if (require.main === module) {
  main().catch(err => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = {
  resolveAndroidFingerprint,
};
