/// <reference types="node" />
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

describe('rehearse-ota-update.sh', () => {
  const scriptPath = path.resolve(__dirname, '../scripts/rehearse-ota-update.sh');
  const tempBaseDir = path.resolve(__dirname, '../node_modules/.cache/rehearse-ota-test');

  beforeAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
    fs.mkdirSync(tempBaseDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
  });

  function setupTestRepo(testName: string) {
    const repoDir = path.join(tempBaseDir, testName);
    fs.mkdirSync(repoDir, { recursive: true });

    spawnSync('git', ['init', '-b', 'main'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['config', 'user.email', 'test@example.com'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'android/app/src/main/res/values'), { recursive: true });

    fs.writeFileSync(
      path.join(repoDir, 'app.json'),
      JSON.stringify(
        {
          expo: {
            name: 'dining-memory',
            runtimeVersion: { policy: 'fingerprint' },
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">file:fingerprint</string></resources>'
    );
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify({ name: 'dining-memory', version: '1.1.1' }, null, 2)
    );
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => null;\n');

    // Marker file used by mock fingerprint resolver to simulate invariant vs drifted hashes
    fs.writeFileSync(path.join(repoDir, '.mock-fp'), 'aaaabbbbccccddddeeeeffff0000111122223333');

    spawnSync('git', ['add', '.'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'initial commit'], { cwd: repoDir, encoding: 'utf-8' });

    return repoDir;
  }

  function writeMockResolver(name: string) {
    const resolverPath = path.join(tempBaseDir, `${name}-resolver.cjs`);
    fs.writeFileSync(
      resolverPath,
      [
        'const fs = require("node:fs");',
        'const path = require("node:path");',
        'const idx = process.argv.indexOf("--root");',
        'const root = idx >= 0 ? process.argv[idx + 1] : process.cwd();',
        'const fp = fs.readFileSync(path.join(root, ".mock-fp"), "utf8").trim();',
        'process.stdout.write(fp);',
      ].join('\n')
    );
    return resolverPath;
  }

  function writeMockExport(name: string, bodyLines: string[]) {
    const exportScriptPath = path.join(tempBaseDir, `${name}-export.sh`);
    fs.writeFileSync(
      exportScriptPath,
      ['#!/usr/bin/env bash', 'set -euo pipefail', ...bodyLines].join('\n'),
      {
        mode: 0o755,
      }
    );
    return exportScriptPath;
  }

  function standardMockExport(name: string) {
    return writeMockExport(name, [
      'OUT_DIR=""',
      'while [[ $# -gt 0 ]]; do',
      '  if [[ "$1" == "--output-dir" ]]; then OUT_DIR="$2"; shift 2; else shift; fi',
      'done',
      'mkdir -p "$OUT_DIR/_expo/static/js/android" "$OUT_DIR/assets"',
      'printf "hermes-bytecode" > "$OUT_DIR/_expo/static/js/android/index-test.hbc"',
      'printf "pngdata" > "$OUT_DIR/assets/icon.png"',
      'cat <<EOF > "$OUT_DIR/metadata.json"',
      '{"version":0,"bundler":"metro","fileMetadata":{"android":{"bundle":"_expo/static/js/android/index-test.hbc","assets":[{"path":"assets/icon.png","ext":"png"}]}}}',
      'EOF',
    ]);
  }

  test('passes for pure JS change, validates export, writes summary JSON, and cleans up worktree', () => {
    const repoDir = setupTestRepo('pure-js-pass');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "updated";\n');
    spawnSync('git', ['add', 'src/App.tsx'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'pure JS update'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver('pure-js-pass');
    const mockExport = standardMockExport('pure-js-pass');
    const summaryPath = path.join(tempBaseDir, 'pure-js-summary.json');

    const res = spawnSync(
      'bash',
      [
        scriptPath,
        '--base',
        'HEAD~1',
        '--expected-fingerprint',
        'aaaabbbbccccddddeeeeffff0000111122223333',
        '--summary-json',
        summaryPath,
      ],
      {
        cwd: repoDir,
        env: {
          ...process.env,
          ROOT_DIR: repoDir,
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
          EXPO_EXPORT_CMD: mockExport,
        },
        encoding: 'utf-8',
      }
    );

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Stage 1 OTA dry-run rehearsal passed');

    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary).toEqual({
      eligible: true,
      stage: 'passed',
      reason: 'ok',
      base_ref: 'HEAD~1',
      head_fingerprint: 'aaaabbbbccccddddeeeeffff0000111122223333',
      base_fingerprint: 'aaaabbbbccccddddeeeeffff0000111122223333',
      fingerprint_unchanged: true,
      export_executed: true,
      bundle_path: '_expo/static/js/android/index-test.hbc',
      bundle_bytes: 15,
      asset_count: 1,
      total_assets_bytes: 7,
    });

    // Ensure no temporary git worktree remains attached to the repo
    const wt = spawnSync('git', ['worktree', 'list'], { cwd: repoDir, encoding: 'utf-8' });
    expect(wt.stdout.trim().split('\n')).toHaveLength(1);
  });

  test('fails at compatibility_check and records ineligible summary for native change', () => {
    const repoDir = setupTestRepo('native-fail');
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">file:fingerprint</string><!-- tweak --></resources>'
    );
    spawnSync('git', ['add', '.'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'native tweak'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver('native-fail');
    const mockExport = standardMockExport('native-fail');
    const summaryPath = path.join(tempBaseDir, 'native-fail-summary.json');

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1', '--summary-json', summaryPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        ROOT_DIR: repoDir,
        RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        EXPO_EXPORT_CMD: mockExport,
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(false);
    expect(summary.stage).toBe('compatibility_check');
    expect(summary.reason).toBe('ota_compatibility_failed');
  });

  test('fails at fingerprint_check when base and HEAD fingerprints diverge on JS-only diff', () => {
    const repoDir = setupTestRepo('fp-drift');
    fs.writeFileSync(path.join(repoDir, '.mock-fp'), '9999888877776666555544443333222211110000');
    spawnSync('git', ['add', '.mock-fp'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'simulate fingerprint drift'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const resolver = writeMockResolver('fp-drift');
    const mockExport = standardMockExport('fp-drift');
    const summaryPath = path.join(tempBaseDir, 'fp-drift-summary.json');

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1', '--summary-json', summaryPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        ROOT_DIR: repoDir,
        RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        EXPO_EXPORT_CMD: mockExport,
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Android fingerprint drifted');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(false);
    expect(summary.stage).toBe('fingerprint_check');
    expect(summary.reason).toBe('fingerprint_drifted');
    expect(summary.fingerprint_unchanged).toBe(false);
    expect(summary.export_executed).toBe(false);
  });

  test('fails at bundle_export when expo export exits non-zero', () => {
    const repoDir = setupTestRepo('export-fail');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "broken";\n');
    spawnSync('git', ['add', 'src/App.tsx'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'broken JS'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver('export-fail');
    const failingExport = writeMockExport('export-fail', ['exit 42']);
    const summaryPath = path.join(tempBaseDir, 'export-fail-summary.json');

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1', '--summary-json', summaryPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        ROOT_DIR: repoDir,
        RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        EXPO_EXPORT_CMD: failingExport,
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(false);
    expect(summary.stage).toBe('bundle_export');
    expect(summary.reason).toBe('export_failed');
  });

  test('fails at bundle_validation when metadata.json references escaping or missing paths', () => {
    const repoDir = setupTestRepo('invalid-meta');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "ok";\n');
    spawnSync('git', ['add', 'src/App.tsx'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'JS update'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver('invalid-meta');
    const invalidExport = writeMockExport('invalid-meta', [
      'OUT_DIR=""',
      'while [[ $# -gt 0 ]]; do',
      '  if [[ "$1" == "--output-dir" ]]; then OUT_DIR="$2"; shift 2; else shift; fi',
      'done',
      'cat <<EOF > "$OUT_DIR/metadata.json"',
      '{"version":0,"bundler":"metro","fileMetadata":{"android":{"bundle":"../outside.hbc","assets":[]}}}',
      'EOF',
    ]);
    const summaryPath = path.join(tempBaseDir, 'invalid-meta-summary.json');

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1', '--summary-json', summaryPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        ROOT_DIR: repoDir,
        RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        EXPO_EXPORT_CMD: invalidExport,
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Exported path escapes export directory');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(false);
    expect(summary.stage).toBe('bundle_validation');
    expect(summary.reason).toBe('metadata_or_asset_invalid');
  });

  test.each([
    { label: 'missing', androidMeta: { bundle: '_expo/static/js/android/index-test.hbc' } },
    {
      label: 'null',
      androidMeta: { bundle: '_expo/static/js/android/index-test.hbc', assets: null },
    },
    {
      label: 'object',
      androidMeta: { bundle: '_expo/static/js/android/index-test.hbc', assets: {} },
    },
    {
      label: 'string',
      androidMeta: {
        bundle: '_expo/static/js/android/index-test.hbc',
        assets: 'assets/icon.png',
      },
    },
    {
      label: 'number',
      androidMeta: { bundle: '_expo/static/js/android/index-test.hbc', assets: 1 },
    },
  ])('fails at bundle_validation when metadata.json assets is $label', ({ label, androidMeta }) => {
    const repoDir = setupTestRepo(`invalid-assets-${label}`);
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "ok";\n');
    spawnSync('git', ['add', 'src/App.tsx'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'JS update'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver(`invalid-assets-${label}`);
    const metadataJson = JSON.stringify({
      version: 0,
      bundler: 'metro',
      fileMetadata: { android: androidMeta },
    });
    const invalidAssetsExport = writeMockExport(`invalid-assets-${label}`, [
      'OUT_DIR=""',
      'while [[ $# -gt 0 ]]; do',
      '  if [[ "$1" == "--output-dir" ]]; then OUT_DIR="$2"; shift 2; else shift; fi',
      'done',
      'mkdir -p "$OUT_DIR/_expo/static/js/android"',
      'printf "hermes-bytecode" > "$OUT_DIR/_expo/static/js/android/index-test.hbc"',
      `printf '%s' '${metadataJson}' > "$OUT_DIR/metadata.json"`,
    ]);
    const summaryPath = path.join(tempBaseDir, `invalid-assets-${label}-summary.json`);

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1', '--summary-json', summaryPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        ROOT_DIR: repoDir,
        RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        EXPO_EXPORT_CMD: invalidAssetsExport,
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('metadata.json fileMetadata.android.assets must be an array');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(false);
    expect(summary.stage).toBe('bundle_validation');
    expect(summary.reason).toBe('metadata_or_asset_invalid');
  });

  test('supports --skip-export for fast compatibility and fingerprint-only checks', () => {
    const repoDir = setupTestRepo('skip-export');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "fast";\n');
    spawnSync('git', ['add', 'src/App.tsx'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'fast check'], { cwd: repoDir, encoding: 'utf-8' });

    const resolver = writeMockResolver('skip-export');
    const summaryPath = path.join(tempBaseDir, 'skip-export-summary.json');

    const res = spawnSync(
      'bash',
      [scriptPath, '--base', 'HEAD~1', '--skip-export', '--summary-json', summaryPath],
      {
        cwd: repoDir,
        env: {
          ...process.env,
          ROOT_DIR: repoDir,
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: resolver,
        },
        encoding: 'utf-8',
      }
    );

    expect(res.status).toBe(0);
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
    expect(summary.eligible).toBe(true);
    expect(summary.reason).toBe('ok_export_skipped');
    expect(summary.export_executed).toBe(false);
  });
});
