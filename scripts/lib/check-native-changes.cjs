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
  /^fingerprint\.config\..*/,
  /^\.fingerprintignore$/,
  /^scripts\/lib\/mediapipe-fingerprint-source\.cjs$/,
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
 * Explicit allowlist of known pure-JS packages whose removal may pass OTA / CI
 * checks when strictly transitive (absent from root package.json / lockfile root
 * sections) and free of install scripts or symlinked entries.
 *
 * Addition rule: Any future PR adding a package here MUST include objective
 * evidence in the PR body confirming the package is pure JS (no android/,
 * ios/*.podspec, expo-module.config.json, react-native.config.*, app.plugin.*,
 * codegenConfig, binding.gyp, or install scripts).
 */
const REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES = new Set([
  // React 16-18 shim for useSyncExternalStore (built into React 19); pure JS only.
  'use-sync-external-store',
]);

/**
 * Returns true when `value` is a non-null, non-array object.
 */
function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

const ROOT_DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/**
 * Returns true when `rootEntry` is a plain object whose dependency sections are
 * either omitted or plain objects.
 */
function hasValidDependencySections(rootEntry) {
  if (!isPlainObject(rootEntry)) {
    return false;
  }
  return ROOT_DEPENDENCY_SECTIONS.every(
    section => rootEntry[section] === undefined || isPlainObject(rootEntry[section])
  );
}

/**
 * Returns true when `pkgName` is declared directly in a root manifest/lockfile entry.
 */
function isDirectRootDependency(rootEntry, pkgName) {
  if (!isPlainObject(rootEntry)) {
    return false;
  }
  return ROOT_DEPENDENCY_SECTIONS.some(
    section =>
      isPlainObject(rootEntry[section]) &&
      Object.prototype.hasOwnProperty.call(rootEntry[section], pkgName)
  );
}

/**
 * Returns true only when removing `pkgName` from the lockfile matches the explicit
 * pure-JS transitive allowlist and satisfies all fail-closed safety preconditions
 * against both package-lock.json root entries and package.json manifests.
 */
function isAllowedRemovedPureJsTransitivePackage(
  pkgName,
  baseEntry,
  baseRootEntry,
  headRootEntry,
  basePkg,
  headPkg
) {
  if (!REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES.has(pkgName)) {
    return false;
  }
  if (isBlockedDevNativeTool(pkgName) || isTier1NativePackageName(pkgName)) {
    return false;
  }
  if (!isPlainObject(baseEntry)) {
    return false;
  }
  if (baseEntry.hasInstallScript === true || baseEntry.link === true) {
    return false;
  }
  if (
    !hasValidDependencySections(baseRootEntry) ||
    !hasValidDependencySections(headRootEntry) ||
    !hasValidDependencySections(basePkg) ||
    !hasValidDependencySections(headPkg)
  ) {
    return false;
  }
  if (
    isDirectRootDependency(baseRootEntry, pkgName) ||
    isDirectRootDependency(headRootEntry, pkgName) ||
    isDirectRootDependency(basePkg, pkgName) ||
    isDirectRootDependency(headPkg, pkgName)
  ) {
    return false;
  }
  return true;
}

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

function matchesPlatformList(list, currentValue) {
  if (!Array.isArray(list) || list.length === 0) {
    return true;
  }
  if (!currentValue) {
    return false;
  }
  const negated = list.filter(item => item.startsWith('!')).map(item => item.slice(1));
  const positives = list.filter(item => !item.startsWith('!'));
  if (negated.includes(currentValue)) {
    return false;
  }
  if (positives.length > 0 && !positives.includes(currentValue)) {
    return false;
  }
  return true;
}

function getHostLibc(platform) {
  if (platform !== 'linux') {
    return null;
  }
  try {
    const report = process.report && process.report.getReport && process.report.getReport();
    return report && report.header && report.header.glibcVersionRuntime ? 'glibc' : 'musl';
  } catch {
    return null;
  }
}

function matchesHostEnvironment(entry, hostEnv) {
  if (!entry) {
    return false;
  }
  if (!matchesPlatformList(entry.os, hostEnv.platform)) {
    return false;
  }
  if (!matchesPlatformList(entry.cpu, hostEnv.arch)) {
    return false;
  }
  if (entry.libc && !matchesPlatformList(entry.libc, hostEnv.libc)) {
    return false;
  }
  return true;
}

function resolveLockDepKey(headPackages, parentKey, depName) {
  let prefix = parentKey ? `${parentKey}/node_modules/` : 'node_modules/';
  while (true) {
    const candidate = `${prefix}${depName}`;
    if (Object.prototype.hasOwnProperty.call(headPackages, candidate)) {
      return candidate;
    }
    if (prefix === 'node_modules/') {
      return null;
    }
    const withoutTrailingNm = prefix.slice(0, -'node_modules/'.length - 1);
    const prevIdx = withoutTrailingNm.lastIndexOf('node_modules/');
    prefix =
      prevIdx === -1
        ? 'node_modules/'
        : withoutTrailingNm.slice(0, prevIdx + 'node_modules/'.length);
  }
}

/**
 * Walks the lockfile dependency graph from root to determine which entries are reachable
 * on the current host environment (vs. optional platform-specific branches skipped by npm ci).
 */
function computeLockfileReachability(headPackages) {
  const hostEnv = {
    platform: process.platform,
    arch: process.arch,
    libc: getHostLibc(process.platform),
  };
  const reachableFromHost = new Set(['']);
  const hasAnyImporter = new Set();
  const queue = [''];
  let idx = 0;

  // Record every importer edge across the whole lockfile so we can distinguish
  // packages pulled only under skipped optional parents from orphan synthetic entries.
  for (const [parentKey, entry] of Object.entries(headPackages)) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const depMap = {
      ...(entry.dependencies || {}),
      ...(entry.optionalDependencies || {}),
      ...(parentKey === '' ? entry.devDependencies || {} : {}),
    };
    for (const depName of Object.keys(depMap)) {
      const childKey = resolveLockDepKey(headPackages, parentKey, depName);
      if (childKey) {
        hasAnyImporter.add(childKey);
      }
    }
  }

  while (idx < queue.length) {
    const parentKey = queue[idx];
    idx += 1;
    const entry = headPackages[parentKey];
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const depMap = {
      ...(entry.dependencies || {}),
      ...(entry.optionalDependencies || {}),
      ...(parentKey === '' ? entry.devDependencies || {} : {}),
    };
    for (const depName of Object.keys(depMap)) {
      const childKey = resolveLockDepKey(headPackages, parentKey, depName);
      if (!childKey || reachableFromHost.has(childKey)) {
        continue;
      }
      const childEntry = headPackages[childKey];
      if (!childEntry) {
        continue;
      }
      if (childEntry.optional === true && !matchesHostEnvironment(childEntry, hostEnv)) {
        continue;
      }
      reachableFromHost.add(childKey);
      queue.push(childKey);
    }
  }

  return { hostEnv, reachableFromHost, hasAnyImporter };
}

function isHostSkippedOptionalEntry(headEntry, lockKey, reachability) {
  if (!headEntry || headEntry.optional !== true) {
    return false;
  }
  if (reachability.reachableFromHost.has(lockKey)) {
    return false;
  }
  return (
    !matchesHostEnvironment(headEntry, reachability.hostEnv) ||
    reachability.hasAnyImporter.has(lockKey)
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
  const removedPureJsPackages = new Set();
  const changedPackageNames = new Set();

  let baseLock;
  let headLock;
  try {
    baseLock = readGitFileJson(rootDir, baseRef, 'package-lock.json');
  } catch (error) {
    reasons.push(`package-lock.json: failed to read at ${baseRef} (${error.message})`);
    return {
      safe: false,
      reasons,
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
      changedPackageNames,
    };
  }
  try {
    headLock = readHeadFileJson(rootDir, 'package-lock.json');
  } catch (error) {
    reasons.push(`package-lock.json: failed to read HEAD file (${error.message})`);
    return {
      safe: false,
      reasons,
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
      changedPackageNames,
    };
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
    return {
      safe: false,
      reasons,
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
      changedPackageNames,
    };
  }

  const baseRootEntry = baseLock.packages[''] || {};
  const headRootEntry = headLock.packages[''] || {};
  if (
    JSON.stringify(baseRootEntry.overrides || {}) !== JSON.stringify(headRootEntry.overrides || {})
  ) {
    reasons.push(
      'package-lock.json: dependency overrides changed; cannot safely assume OTA compatibility'
    );
  }

  const basePackages = baseLock.packages;
  const headPackages = headLock.packages;
  const allKeys = new Set([...Object.keys(basePackages), ...Object.keys(headPackages)]);
  const reachability = computeLockfileReachability(headPackages);

  const packagePresenceInHead = new Set();
  for (const [lockKey, entry] of Object.entries(headPackages)) {
    if (lockKey && entry) {
      packagePresenceInHead.add(extractPackageNameFromLockKey(lockKey));
    }
  }

  let rootManifestsCache = null;
  function loadRootManifests() {
    if (rootManifestsCache) {
      return rootManifestsCache;
    }
    const errors = [];
    let basePkg = null;
    let headPkg = null;
    try {
      basePkg = readGitFileJson(rootDir, baseRef, 'package.json');
      if (!isPlainObject(basePkg)) {
        errors.push(`package.json: invalid JSON root at ${baseRef}`);
        basePkg = null;
      }
    } catch (error) {
      errors.push(`package.json: failed to read at ${baseRef} (${error.message})`);
    }
    try {
      headPkg = readHeadFileJson(rootDir, 'package.json');
      if (!isPlainObject(headPkg)) {
        errors.push('package.json: invalid JSON root in HEAD/working tree');
        headPkg = null;
      }
    } catch (error) {
      errors.push(`package.json: failed to read HEAD file (${error.message})`);
    }
    rootManifestsCache = { basePkg, headPkg, errors };
    return rootManifestsCache;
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
    changedPackageNames.add(pkgName);

    if (isBlockedDevNativeTool(pkgName)) {
      reasons.push(`${pkgName}: native build/CLI/Gradle tooling changed (${lockKey})`);
      continue;
    }

    if (isTier1NativePackageName(pkgName)) {
      reasons.push(`${pkgName}: Tier 1 native/runtime package changed (${lockKey})`);
      continue;
    }

    if (!headEntry) {
      if (!packagePresenceInHead.has(pkgName)) {
        if (REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES.has(pkgName)) {
          const manifests = loadRootManifests();
          if (manifests.errors.length > 0) {
            reasons.push(
              `${pkgName}: removed from lockfile; cannot verify transitive removal (${manifests.errors.join('; ')})`
            );
          } else if (
            isAllowedRemovedPureJsTransitivePackage(
              pkgName,
              baseEntry,
              baseRootEntry,
              headRootEntry,
              manifests.basePkg,
              manifests.headPkg
            )
          ) {
            removedPureJsPackages.add(pkgName);
          } else {
            reasons.push(
              `${pkgName}: removed from lockfile; cannot verify removed package for native code`
            );
          }
        } else {
          reasons.push(
            `${pkgName}: removed from lockfile; cannot verify removed package for native code`
          );
        }
      }
      continue;
    }

    if (headEntry.hasInstallScript === true) {
      reasons.push(
        `${pkgName}: defines npm install scripts (hasInstallScript: true) at ${lockKey}`
      );
      continue;
    }

    const pkgDir = path.join(rootDir, lockKey);
    if (!fs.existsSync(pkgDir) && isHostSkippedOptionalEntry(headEntry, lockKey, reachability)) {
      if (headEntry.dev === true) {
        devOnlyPackages.add(pkgName);
      } else {
        verifiedPureJsPackages.add(pkgName);
      }
      continue;
    }

    const inspection = inspectInstalledPackage(rootDir, pkgName, lockKey, headEntry.version);
    if (!inspection.safe) {
      reasons.push(inspection.reason);
    } else if (headEntry.dev === true) {
      devOnlyPackages.add(pkgName);
    } else {
      verifiedPureJsPackages.add(pkgName);
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
    verifiedPureJsPackages: Array.from(verifiedPureJsPackages),
    devOnlyPackages: Array.from(devOnlyPackages),
    removedPureJsPackages: Array.from(removedPureJsPackages),
    changedPackageNames,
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
    reasons.push(
      'package.json: dependency overrides changed; cannot safely assume OTA compatibility'
    );
  }

  const changedProdKeys = new Set([
    ...collectMapDiffKeys(basePkg.dependencies, headPkg.dependencies),
    ...collectMapDiffKeys(basePkg.optionalDependencies, headPkg.optionalDependencies),
  ]);
  const changedDevKeys = new Set(
    collectMapDiffKeys(basePkg.devDependencies, headPkg.devDependencies)
  );
  const allChangedKeys = new Set([...changedProdKeys, ...changedDevKeys]);

  for (const pkgName of allChangedKeys) {
    const isProdOrOptional = changedProdKeys.has(pkgName);

    if (isBlockedDevNativeTool(pkgName)) {
      reasons.push(`${pkgName}: native build/CLI/Gradle tooling changed in package.json`);
      continue;
    }

    if (isTier1NativePackageName(pkgName)) {
      reasons.push(`${pkgName}: Tier 1 native/runtime dependency changed in package.json`);
      continue;
    }

    const headHasDep = Boolean(
      (headPkg.dependencies && pkgName in headPkg.dependencies) ||
      (headPkg.optionalDependencies && pkgName in headPkg.optionalDependencies) ||
      (headPkg.devDependencies && pkgName in headPkg.devDependencies)
    );
    if (!headHasDep) {
      reasons.push(
        `${pkgName}: removed from package.json dependencies; cannot verify native impact`
      );
      continue;
    }

    if (lockfileResult && lockfileResult.changedPackageNames.has(pkgName)) {
      continue;
    }

    const inspection = inspectInstalledPackage(
      rootDir,
      pkgName,
      path.join('node_modules', pkgName)
    );
    if (!inspection.safe) {
      reasons.push(inspection.reason);
    } else if (isProdOrOptional) {
      verifiedPureJsPackages.add(pkgName);
    } else {
      devOnlyPackages.add(pkgName);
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
 * are safe for OTA delivery (pure-JS / inspected dev tooling without native structure) or require
 * a native APK rebuild.
 */
function evaluateNativeChanges({ rootDir, baseRef, diffTarget, mode = 'ota' }) {
  const resolvedDiffTarget = diffTarget || baseRef;

  try {
    cp.execFileSync('git', ['-C', rootDir, 'rev-parse', '--verify', baseRef], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    return {
      nativeChanged: true,
      needsInstall: false,
      staticNativeMatches: [],
      dependencyReasons: [`git: invalid or unresolved base ref '${baseRef}' (${error.message})`],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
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
      needsInstall: false,
      staticNativeMatches: [],
      dependencyReasons: [`git: failed to diff against '${resolvedDiffTarget}' (${error.message})`],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
    };
  }

  const changedFiles = changedFilesRaw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  if (changedFiles.length === 0) {
    return {
      nativeChanged: false,
      needsInstall: false,
      staticNativeMatches: [],
      dependencyReasons: [],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
    };
  }

  const staticNativeMatches = changedFiles.filter(file =>
    STATIC_NATIVE_PATTERNS.some(pattern => pattern.test(file))
  );
  if (staticNativeMatches.length > 0) {
    return {
      nativeChanged: true,
      needsInstall: false,
      staticNativeMatches,
      dependencyReasons: [],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
    };
  }

  const lockfileChanged = changedFiles.includes('package-lock.json');
  const packageJsonChanged = changedFiles.includes('package.json');

  if (mode === 'ci-preflight') {
    return {
      nativeChanged: false,
      needsInstall: lockfileChanged || packageJsonChanged,
      staticNativeMatches: [],
      dependencyReasons: [],
      verifiedPureJsPackages: [],
      devOnlyPackages: [],
      removedPureJsPackages: [],
    };
  }

  const dependencyReasons = [];
  const verifiedPureJs = new Set();
  const devOnly = new Set();
  const removedPureJs = new Set();

  let lockfileResult = null;
  if (lockfileChanged) {
    lockfileResult = inspectLockfileChanges({ rootDir, baseRef });
    dependencyReasons.push(...lockfileResult.reasons);
    lockfileResult.verifiedPureJsPackages.forEach(pkg => verifiedPureJs.add(pkg));
    lockfileResult.devOnlyPackages.forEach(pkg => devOnly.add(pkg));
    lockfileResult.removedPureJsPackages.forEach(pkg => removedPureJs.add(pkg));
  }

  if (packageJsonChanged) {
    const pkgResult = inspectPackageJsonChanges({ rootDir, baseRef, lockfileResult });
    dependencyReasons.push(...pkgResult.reasons);
    pkgResult.verifiedPureJsPackages.forEach(pkg => verifiedPureJs.add(pkg));
    pkgResult.devOnlyPackages.forEach(pkg => devOnly.add(pkg));
  }

  return {
    nativeChanged: dependencyReasons.length > 0,
    needsInstall: false,
    staticNativeMatches: [],
    dependencyReasons,
    verifiedPureJsPackages: Array.from(verifiedPureJs),
    devOnlyPackages: Array.from(devOnly),
    removedPureJsPackages: Array.from(removedPureJs),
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

  if (!['ota', 'ci', 'ci-preflight'].includes(mode)) {
    throw new Error(`Unsupported --mode '${mode}' (expected ota, ci, or ci-preflight)`);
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
    console.error(
      `❌ [OTA GATE FAIL] Native-sensitive files were modified since ${options.baseRef}:`
    );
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

  if (options.mode === 'ci-preflight' && result.needsInstall) {
    console.log(
      '  ℹ Dependency manifest/lockfile changed; npm ci required before final verification.'
    );
    process.exit(3);
  }

  if (result.devOnlyPackages.length > 0) {
    console.log(
      `  ✓ Verified dev-only dependency changes on disk (${result.devOnlyPackages.join(', ')}).`
    );
  }
  if (result.verifiedPureJsPackages.length > 0) {
    console.log(
      `  ✓ Verified pure-JS dependency changes on disk (${result.verifiedPureJsPackages.join(', ')}).`
    );
  }
  if (result.removedPureJsPackages.length > 0) {
    console.log(
      `  ✓ Allowed removal of known pure-JS transitive dependency (${result.removedPureJsPackages.join(', ')}).`
    );
  }
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = {
  REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES,
  STATIC_NATIVE_PATTERNS,
  evaluateNativeChanges,
  extractPackageNameFromLockKey,
  inspectInstalledPackage,
  isAllowedRemovedPureJsTransitivePackage,
  isBlockedDevNativeTool,
  isTier1NativePackageName,
};
