#!/usr/bin/env node
'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const STATIC_NATIVE_PATTERNS = [
  /^android\//,
  /^app\.json$/,
  /^app\.config\..*/,
  /^babel\.config\..*/,
  /^metro\.config\..*/,
  /^eas\.json$/,
];

const REACT_NATIVE_CONFIG_FILES = [
  'react-native.config.js',
  'react-native.config.cjs',
  'react-native.config.mjs',
  'react-native.config.ts',
];

const EXPO_PLUGIN_FILES = ['app.plugin.js', 'app.plugin.cjs', 'app.plugin.mjs', 'app.plugin.ts'];

const BLOCKED_DEV_NATIVE_TOOLS = new Set([
  'expo',
  'react-native',
  '@react-native/gradle-plugin',
  '@react-native/codegen',
  '@react-native-community/cli',
  'expo-modules-autolinking',
  'patch-package',
  'react-native-codegen',
]);

/**
 * Returns true when a package name belongs to Tier 1 Expo / React Native / core native modules.
 */
function isTier1NativePackageName(name) {
  return (
    name === 'expo' ||
    name.startsWith('expo-') ||
    name.startsWith('@expo/') ||
    name === 'react' ||
    name === 'react-dom' ||
    name === 'react-native' ||
    name === 'react-native-web' ||
    name.startsWith('react-native-') ||
    name.startsWith('@react-native/') ||
    name.startsWith('@react-native-community/') ||
    name === 'llama.rn' ||
    name.startsWith('@bam.tech/')
  );
}

/**
 * Returns true when a dev-only dependency still affects Android native build or autolinking.
 */
function isBlockedDevNativeTool(name) {
  return (
    BLOCKED_DEV_NATIVE_TOOLS.has(name) ||
    name === 'expo' ||
    name.startsWith('expo-') ||
    name.startsWith('@expo/')
  );
}

/**
 * Extracts the npm package name from a lockfile v2/v3 key such as
 * `node_modules/@react-navigation/native` or `node_modules/a/node_modules/b`.
 */
function extractPackageNameFromLockKey(lockKey) {
  const marker = 'node_modules/';
  const lastIndex = lockKey.lastIndexOf(marker);
  if (lastIndex === -1) {
    return lockKey;
  }
  return lockKey.slice(lastIndex + marker.length);
}

function readGitFileJson(rootDir, ref, relPath) {
  const raw = cp.execFileSync('git', ['-C', rootDir, 'show', `${ref}:${relPath}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(raw);
}

function readHeadFileJson(rootDir, relPath) {
  const fullPath = path.join(rootDir, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  return JSON.parse(raw);
}

function isPureDevLockEntry(entry) {
  return !entry || entry.dev === true;
}

function haveSameLockMetadata(baseEntry, headEntry) {
  if (!baseEntry || !headEntry) {
    return false;
  }
  return (
    (baseEntry.version || '') === (headEntry.version || '') &&
    (baseEntry.resolved || '') === (headEntry.resolved || '') &&
    (baseEntry.integrity || '') === (headEntry.integrity || '') &&
    Boolean(baseEntry.dev) === Boolean(headEntry.dev) &&
    Boolean(baseEntry.devOptional) === Boolean(headEntry.devOptional) &&
    Boolean(baseEntry.optional) === Boolean(headEntry.optional) &&
    Boolean(baseEntry.link) === Boolean(headEntry.link) &&
    Boolean(baseEntry.hasInstallScript) === Boolean(headEntry.hasInstallScript)
  );
}

function hasPodspecInDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return false;
  }
  try {
    return fs.readdirSync(dirPath).some(file => file.endsWith('.podspec'));
  } catch {
    return false;
  }
}

/**
 * Inspects an installed package directory on disk for native code, autolinking config,
 * Expo config plugins, codegen definitions, or version mismatch against the lockfile.
 * Fails closed whenever the package cannot be verified as pure JS.
 */
function inspectInstalledPackage(rootDir, pkgName, lockKey, expectedVersion) {
  const pkgDir = path.join(rootDir, lockKey);
  if (!fs.existsSync(pkgDir)) {
    return {
      safe: false,
      reason: `${pkgName}: installed package missing at ${lockKey}; run npm ci before checking OTA compatibility`,
    };
  }

  const pkgJsonPath = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    return {
      safe: false,
      reason: `${pkgName}: package.json missing at ${lockKey}; cannot verify native impact`,
    };
  }

  let installedPkg;
  try {
    installedPkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  } catch (error) {
    return {
      safe: false,
      reason: `${pkgName}: failed to parse ${lockKey}/package.json (${error.message})`,
    };
  }

  if (expectedVersion && installedPkg.version !== expectedVersion) {
    return {
      safe: false,
      reason: `${pkgName}: installed version (${installedPkg.version}) does not match lockfile (${expectedVersion}); run npm ci`,
    };
  }

  if (fs.existsSync(path.join(pkgDir, 'android'))) {
    return { safe: false, reason: `${pkgName}: contains android/ directory` };
  }

  if (fs.existsSync(path.join(pkgDir, 'expo-module.config.json'))) {
    return { safe: false, reason: `${pkgName}: contains expo-module.config.json` };
  }

  for (const rnConfig of REACT_NATIVE_CONFIG_FILES) {
    if (fs.existsSync(path.join(pkgDir, rnConfig))) {
      return { safe: false, reason: `${pkgName}: contains ${rnConfig}` };
    }
  }

  if (hasPodspecInDir(pkgDir) || hasPodspecInDir(path.join(pkgDir, 'ios'))) {
    return { safe: false, reason: `${pkgName}: contains native *.podspec definition` };
  }

  if (installedPkg.codegenConfig) {
    return { safe: false, reason: `${pkgName}: defines codegenConfig in package.json` };
  }

  for (const pluginFile of EXPO_PLUGIN_FILES) {
    if (fs.existsSync(path.join(pkgDir, pluginFile))) {
      return { safe: false, reason: `${pkgName}: contains Expo config plugin (${pluginFile})` };
    }
  }

  if (fs.existsSync(path.join(pkgDir, 'binding.gyp'))) {
    return { safe: false, reason: `${pkgName}: contains native binding.gyp` };
  }

  return { safe: true };
}

function collectMapDiffKeys(baseMap, headMap) {
  const base = baseMap || {};
  const head = headMap || {};
  const changed = new Set();
  for (const key of Object.keys(base)) {
    if (base[key] !== head[key]) {
      changed.add(key);
    }
  }
  for (const key of Object.keys(head)) {
    if (base[key] !== head[key]) {
      changed.add(key);
    }
  }
  return Array.from(changed);
}

function inspectLockfileChanges({ rootDir, baseRef }) {
  const reasons = [];
  const verifiedPureJsPackages = new Set();
  const devOnlyPackages = new Set();
  const changedNonDevPackageNames = new Set();

  let baseLock;
  let headLock;
  try {
    baseLock = readGitFileJson(rootDir, baseRef, 'package-lock.json');
  } catch (error) {
    reasons.push(`package-lock.json: failed to read at ${baseRef} (${error.message})`);
    return { safe: false, reasons, verifiedPureJsPackages: [], devOnlyPackages: [], changedNonDevPackageNames };
  }
  try {
    headLock = readHeadFileJson(rootDir, 'package-lock.json');
  } catch (error) {
    reasons.push(`package-lock.json: failed to read HEAD file (${error.message})`);
    return { safe: false, reasons, verifiedPureJsPackages: [], devOnlyPackages: [], changedNonDevPackageNames };
  }

  if (
    !baseLock ||
    !headLock ||
    Number(baseLock.lockfileVersion) < 2 ||
    Number(headLock.lockfileVersion) < 2 ||
    typeof baseLock.packages !== 'object' ||
    typeof headLock.packages !== 'object' ||
    !baseLock.packages ||
    !headLock.packages
  ) {
    reasons.push('package-lock.json: unsupported lockfile format (< 2 or missing packages map)');
    return { safe: false, reasons, verifiedPureJsPackages: [], devOnlyPackages: [], changedNonDevPackageNames };
  }

  const baseRootEntry = baseLock.packages[''] || {};
  const headRootEntry = headLock.packages[''] || {};
  if (JSON.stringify(baseRootEntry.overrides || {}) !== JSON.stringify(headRootEntry.overrides || {})) {
    reasons.push('package-lock.json: dependency overrides changed; cannot safely assume OTA compatibility');
  }

  const basePackages = baseLock.packages;
  const headPackages = headLock.packages;
  const allKeys = new Set([...Object.keys(basePackages), ...Object.keys(headPackages)]);

  const nonDevPackagePresenceInHead = new Set();
  for (const [lockKey, entry] of Object.entries(headPackages)) {
    if (lockKey && entry && entry.dev !== true) {
      nonDevPackagePresenceInHead.add(extractPackageNameFromLockKey(lockKey));
    }
  }

  for (const lockKey of allKeys) {
    if (!lockKey) {
      continue;
    }
    const baseEntry = basePackages[lockKey];
    const headEntry = headPackages[lockKey];
    if (haveSameLockMetadata(baseEntry, headEntry)) {
      continue;
    }

    const pkgName = extractPackageNameFromLockKey(lockKey);

    if (isPureDevLockEntry(baseEntry) && isPureDevLockEntry(headEntry)) {
      if (isBlockedDevNativeTool(pkgName)) {
        reasons.push(`${pkgName}: native build/CLI/Gradle tooling changed (${lockKey})`);
      } else {
        devOnlyPackages.add(pkgName);
      }
      continue;
    }

    changedNonDevPackageNames.add(pkgName);

    if (isTier1NativePackageName(pkgName)) {
      reasons.push(`${pkgName}: Tier 1 native/runtime package changed (${lockKey})`);
      continue;
    }

    if (!headEntry) {
      if (!nonDevPackagePresenceInHead.has(pkgName)) {
        reasons.push(
          `${pkgName}: removed from production lockfile; cannot verify removed package for native code`
        );
      }
      continue;
    }

    if (headEntry.hasInstallScript === true) {
      reasons.push(`${pkgName}: defines npm install scripts (hasInstallScript: true) at ${lockKey}`);
      continue;
    }

    const inspection = inspectInstalledPackage(rootDir, pkgName, lockKey, headEntry.version);
    if (!inspection.safe) {
      reasons.push(inspection.reason);
    } else {
      verifiedPureJsPackages.add(pkgName);
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
    verifiedPureJsPackages: Array.from(verifiedPureJsPackages),
    devOnlyPackages: Array.from(devOnlyPackages),
    changedNonDevPackageNames,
  };
}

function inspectPackageJsonChanges({ rootDir, baseRef, lockfileResult }) {
  const reasons = [];
  const verifiedPureJsPackages = new Set();
  const devOnlyPackages = new Set();

  let basePkg;
  let headPkg;
  try {
    basePkg = readGitFileJson(rootDir, baseRef, 'package.json');
  } catch (error) {
    reasons.push(`package.json: failed to read at ${baseRef} (${error.message})`);
    return { safe: false, reasons, verifiedPureJsPackages: [], devOnlyPackages: [] };
  }
  try {
    headPkg = readHeadFileJson(rootDir, 'package.json');
  } catch (error) {
    reasons.push(`package.json: failed to read HEAD file (${error.message})`);
    return { safe: false, reasons, verifiedPureJsPackages: [], devOnlyPackages: [] };
  }

  if (JSON.stringify(basePkg.overrides || {}) !== JSON.stringify(headPkg.overrides || {})) {
    reasons.push('package.json: dependency overrides changed; cannot safely assume OTA compatibility');
  }

  const changedProdKeys = new Set([
    ...collectMapDiffKeys(basePkg.dependencies, headPkg.dependencies),
    ...collectMapDiffKeys(basePkg.optionalDependencies, headPkg.optionalDependencies),
  ]);
  const changedDevKeys = collectMapDiffKeys(basePkg.devDependencies, headPkg.devDependencies);

  for (const pkgName of changedDevKeys) {
    if (isBlockedDevNativeTool(pkgName)) {
      reasons.push(`${pkgName}: native build/CLI/Gradle devDependency changed in package.json`);
    } else {
      devOnlyPackages.add(pkgName);
    }
  }

  for (const pkgName of changedProdKeys) {
    if (isTier1NativePackageName(pkgName)) {
      reasons.push(`${pkgName}: Tier 1 native/runtime dependency changed in package.json`);
      continue;
    }

    const headHasDep = Boolean(
      (headPkg.dependencies && pkgName in headPkg.dependencies) ||
      (headPkg.optionalDependencies && pkgName in headPkg.optionalDependencies)
    );
    if (!headHasDep) {
      reasons.push(`${pkgName}: removed from package.json dependencies; cannot verify native impact`);
      continue;
    }

    if (lockfileResult && lockfileResult.changedNonDevPackageNames.has(pkgName)) {
      continue;
    }

    const inspection = inspectInstalledPackage(rootDir, pkgName, path.join('node_modules', pkgName));
    if (!inspection.safe) {
      reasons.push(inspection.reason);
    } else {
      verifiedPureJsPackages.add(pkgName);
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
    verifiedPureJsPackages: Array.from(verifiedPureJsPackages),
    devOnlyPackages: Array.from(devOnlyPackages),
  };
}

/**
 * Evaluates whether repository changes between `baseRef` / `diffTarget` and HEAD/working-tree
 * are safe for OTA delivery (JS-only / dev-only / verified pure-JS dependencies) or require a
 * native APK rebuild.
 */
function evaluateNativeChanges({ rootDir, baseRef, diffTarget }) {
  const resolvedDiffTarget = diffTarget || baseRef;

  try {
    cp.execFileSync('git', ['-C', rootDir, 'rev-parse', '--verify', baseRef], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    return {
      nativeChanged: true,
      staticNativeMatches: [],
      dependencyReasons: [`git: invalid or unresolved base ref '${baseRef}' (${error.message})`],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
    };
  }

  let changedFilesRaw = '';
  try {
    changedFilesRaw = cp.execFileSync(
      'git',
      ['-C', rootDir, 'diff', '--name-only', resolvedDiffTarget],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (error) {
    return {
      nativeChanged: true,
      staticNativeMatches: [],
      dependencyReasons: [
        `git: failed to diff against '${resolvedDiffTarget}' (${error.message})`,
      ],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
    };
  }

  const changedFiles = changedFilesRaw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  if (changedFiles.length === 0) {
    return {
      nativeChanged: false,
      staticNativeMatches: [],
      dependencyReasons: [],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
    };
  }

  const staticNativeMatches = changedFiles.filter(file =>
    STATIC_NATIVE_PATTERNS.some(pattern => pattern.test(file))
  );
  if (staticNativeMatches.length > 0) {
    return {
      nativeChanged: true,
      staticNativeMatches,
      dependencyReasons: [],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
    };
  }

  const lockfileChanged = changedFiles.includes('package-lock.json');
  const packageJsonChanged = changedFiles.includes('package.json');

  const dependencyReasons = [];
  const verifiedPureJs = new Set();
  const devOnly = new Set();

  let lockfileResult = null;
  if (lockfileChanged) {
    lockfileResult = inspectLockfileChanges({ rootDir, baseRef });
    dependencyReasons.push(...lockfileResult.reasons);
    lockfileResult.verifiedPureJsPackages.forEach(pkg => verifiedPureJs.add(pkg));
    lockfileResult.devOnlyPackages.forEach(pkg => devOnly.add(pkg));
  }

  if (packageJsonChanged) {
    const pkgResult = inspectPackageJsonChanges({ rootDir, baseRef, lockfileResult });
    dependencyReasons.push(...pkgResult.reasons);
    pkgResult.verifiedPureJsPackages.forEach(pkg => verifiedPureJs.add(pkg));
    pkgResult.devOnlyPackages.forEach(pkg => devOnly.add(pkg));
  }

  return {
    nativeChanged: dependencyReasons.length > 0,
    staticNativeMatches: [],
    dependencyReasons,
    verifiedPureJsPackages: Array.from(verifiedPureJs),
    devOnlyPackages: Array.from(devOnly),
  };
}

function parseCliArgs(argv) {
  let rootDir = path.resolve(__dirname, '../..');
  let baseRef = '';
  let diffTarget = '';
  let mode = 'ota';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--base' && argv[i + 1]) {
      baseRef = argv[i + 1];
      i += 1;
    } else if (arg === '--diff-target' && argv[i + 1]) {
      diffTarget = argv[i + 1];
      i += 1;
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!baseRef) {
    throw new Error('--base <git-ref> is required');
  }

  return { rootDir, baseRef, diffTarget: diffTarget || baseRef, mode };
}

function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`❌ [CHECK ERROR] ${error.message}`);
    process.exit(1);
  }

  const result = evaluateNativeChanges(options);

  if (result.staticNativeMatches.length > 0) {
    console.error(`❌ [OTA GATE FAIL] Native-sensitive files were modified since ${options.baseRef}:`);
    for (const file of result.staticNativeMatches) {
      console.error(`   - ${file}`);
    }
    process.exit(2);
  }

  if (result.dependencyReasons.length > 0) {
    console.error(
      `❌ [OTA GATE FAIL] Native dependency changes detected in package.json / package-lock.json:`
    );
    for (const reason of result.dependencyReasons) {
      console.error(`   - ${reason}`);
    }
    process.exit(2);
  }

  if (result.devOnlyPackages.length > 0) {
    console.log(
      `  ✓ Verified dev-only dependency changes (${result.devOnlyPackages.join(', ')}).`
    );
  }
  if (result.verifiedPureJsPackages.length > 0) {
    console.log(
      `  ✓ Verified pure-JS dependency changes on disk (${result.verifiedPureJsPackages.join(', ')}).`
    );
  }
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = {
  STATIC_NATIVE_PATTERNS,
  evaluateNativeChanges,
  extractPackageNameFromLockKey,
  inspectInstalledPackage,
  isBlockedDevNativeTool,
  isTier1NativePackageName,
};
