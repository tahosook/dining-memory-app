import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

describe('verify-ota-compatibility.sh', () => {
  const scriptPath = path.resolve(__dirname, '../scripts/verify-ota-compatibility.sh');
  const checkNativeScriptPath = path.resolve(__dirname, '../scripts/lib/check-native-changes.cjs');
  const tempBaseDir = path.resolve(__dirname, '../node_modules/.cache/verify-ota-test');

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

    // Initialize git
    spawnSync('git', ['init', '-b', 'main'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['config', 'user.email', 'test@example.com'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    // Create directories
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'android/app/src/main/res/values'), { recursive: true });

    // Create initial baseline files
    fs.writeFileSync(
      path.join(repoDir, 'app.json'),
      JSON.stringify({ expo: { name: 'dining-memory', runtimeVersion: '1.0.0' } }, null, 2)
    );
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">1.0.0</string></resources>'
    );
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => null;\n');

    // Initial commit
    spawnSync('git', ['add', '.'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'initial commit'], { cwd: repoDir, encoding: 'utf-8' });

    return repoDir;
  }

  test('fails when working tree has uncommitted changes without --allow-dirty', () => {
    const repoDir = setupTestRepo('dirty-test');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), '// modified uncommitted\n');

    const res = spawnSync('bash', [scriptPath], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Working tree has uncommitted changes');
  });

  test('passes with --allow-dirty when working tree has uncommitted pure JS changes', () => {
    const repoDir = setupTestRepo('allow-dirty-test');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), '// modified uncommitted pure JS\n');

    const res = spawnSync('bash', [scriptPath, '--allow-dirty', '--base', 'HEAD'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('fails when app.json and strings.xml runtimeVersion do not match', () => {
    const repoDir = setupTestRepo('runtime-mismatch-test');
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">2.0.0</string></resources>'
    );
    spawnSync('git', ['commit', '-am', 'bump native string'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('runtimeVersion mismatch');
  });

  test('passes when only pure JS files (src/*) are changed and committed', () => {
    const repoDir = setupTestRepo('pure-js-test');
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "updated";\n');
    spawnSync('git', ['commit', '-am', 'update App component'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain(
      'No native changes detected. All diffs are safe JS/TS logic or assets.'
    );
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('fails when native android directory files are changed', () => {
    const repoDir = setupTestRepo('native-android-change-test');
    fs.writeFileSync(path.join(repoDir, 'android/app/build.gradle'), '// modified gradle\n');
    spawnSync('git', ['add', '.'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'modify build.gradle'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Native-sensitive files were modified');
    expect(res.stderr).toContain('android/app/build.gradle');
  });

  test('fails when static native configuration files (e.g. babel.config.js, eas.json) are changed', () => {
    const repoDir = setupTestRepo('static-config-test');
    fs.writeFileSync(path.join(repoDir, 'eas.json'), '{"build": {}}\n');
    spawnSync('git', ['add', '.'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add eas.json'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Native-sensitive files were modified');
    expect(res.stderr).toContain('eas.json');
  });

  test('fails when app.json native configuration is modified', () => {
    const repoDir = setupTestRepo('app-json-change-test');
    fs.writeFileSync(
      path.join(repoDir, 'app.json'),
      JSON.stringify(
        {
          expo: {
            name: 'dining-memory',
            runtimeVersion: '1.0.0',
            plugins: ['expo-camera'],
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'add plugin in app.json'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Native-sensitive files were modified');
    expect(res.stderr).toContain('app.json');
  });

  test('fails when native dependency is added or modified in package.json', () => {
    const repoDir = setupTestRepo('native-dep-test');
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
            'expo-camera': '~16.0.0',
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'add expo-camera'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Native dependency changes detected in package.json');
  });

  test('passes when pure JS dependency is modified in package.json and verified on disk', () => {
    const repoDir = setupTestRepo('pure-js-dep-test');
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
            piexifjs: '^1.0.6',
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/piexifjs'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/piexifjs/package.json'),
      JSON.stringify({ name: 'piexifjs', version: '1.0.6' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'add piexifjs'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('passes when package-lock.json only changes dev dependencies (e.g. Dependabot tooling)', () => {
    const repoDir = setupTestRepo('dev-only-lockfile-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { knip: '^6.51.1' },
            },
            'node_modules/knip': {
              version: '6.51.1',
              resolved: 'https://registry.npmjs.org/knip/-/knip-6.51.1.tgz',
              integrity: 'sha512-old',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
          devDependencies: { knip: '^6.55.0' },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { knip: '^6.55.0' },
            },
            'node_modules/knip': {
              version: '6.55.0',
              resolved: 'https://registry.npmjs.org/knip/-/knip-6.55.0.tgz',
              integrity: 'sha512-new',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/knip'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/knip/package.json'),
      JSON.stringify({ name: 'knip', version: '6.55.0' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'bump dev knip'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Verified dev-only dependency changes on disk (knip)');
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('passes when package-lock.json updates verified pure JS production & transitive packages', () => {
    const repoDir = setupTestRepo('pure-js-lockfile-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
                '@react-navigation/native': '^7.4.1',
              },
            },
            'node_modules/@react-navigation/native': {
              version: '7.5.2',
              resolved: 'https://registry.npmjs.org/@react-navigation/native/-/native-7.5.2.tgz',
              integrity: 'sha512-old',
            },
            'node_modules/@react-navigation/core': {
              version: '7.25.0',
              resolved: 'https://registry.npmjs.org/@react-navigation/core/-/core-7.25.0.tgz',
              integrity: 'sha512-oldcore',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add nav lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
                '@react-navigation/native': '^7.4.1',
              },
            },
            'node_modules/@react-navigation/native': {
              version: '7.5.3',
              resolved: 'https://registry.npmjs.org/@react-navigation/native/-/native-7.5.3.tgz',
              integrity: 'sha512-new',
            },
            'node_modules/@react-navigation/core': {
              version: '7.25.1',
              resolved: 'https://registry.npmjs.org/@react-navigation/core/-/core-7.25.1.tgz',
              integrity: 'sha512-newcore',
            },
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/@react-navigation/native'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'node_modules/@react-navigation/core'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/@react-navigation/native/package.json'),
      JSON.stringify({ name: '@react-navigation/native', version: '7.5.3' }, null, 2)
    );
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/@react-navigation/core/package.json'),
      JSON.stringify({ name: '@react-navigation/core', version: '7.25.1' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'bump react-navigation lockfile'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Verified pure-JS dependency changes on disk');
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('fails when transitive lockfile dependency contains native structure or install scripts', () => {
    const repoDir = setupTestRepo('transitive-native-lockfile-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'base lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/hidden-native-dep': {
              version: '1.2.0',
              resolved:
                'https://registry.npmjs.org/hidden-native-dep/-/hidden-native-dep-1.2.0.tgz',
              integrity: 'sha512-x',
            },
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/hidden-native-dep/android'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/hidden-native-dep/package.json'),
      JSON.stringify({ name: 'hidden-native-dep', version: '1.2.0' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'add transitive native dep'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('hidden-native-dep');
    expect(res.stderr).toContain('contains android/ directory');
  });

  test('fails closed with package name and reason when lockfile change cannot be verified on disk', () => {
    const repoDir = setupTestRepo('unverifiable-lockfile-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'base lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    // Lockfile adds @react-navigation/native 7.5.3 without node_modules installed -> must fail-closed
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/@react-navigation/native': {
              version: '7.5.3',
              resolved: 'https://registry.npmjs.org/@react-navigation/native/-/native-7.5.3.tgz',
              integrity: 'sha512-new',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'update lockfile without install'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const missingNodeModulesRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });
    expect(missingNodeModulesRes.status).toBe(1);
    expect(missingNodeModulesRes.stderr).toContain('@react-navigation/native');
    expect(missingNodeModulesRes.stderr).toContain('installed package missing');

    // Mismatched installed version -> must fail-closed with version mismatch reason
    fs.mkdirSync(path.join(repoDir, 'node_modules/@react-navigation/native'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/@react-navigation/native/package.json'),
      JSON.stringify({ name: '@react-navigation/native', version: '7.5.2' }, null, 2)
    );

    const versionMismatchRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });
    expect(versionMismatchRes.status).toBe(1);
    expect(versionMismatchRes.stderr).toContain('@react-navigation/native');
    expect(versionMismatchRes.stderr).toContain('does not match lockfile (7.5.3)');
  });

  test('fails closed when dev-only update touches native build tooling such as @react-native/gradle-plugin', () => {
    const repoDir = setupTestRepo('blocked-dev-tool-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/@react-native/gradle-plugin': {
              version: '0.88.1',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'base gradle plugin'], { cwd: repoDir, encoding: 'utf-8' });

    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/@react-native/gradle-plugin': {
              version: '0.88.2',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'bump gradle plugin'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('@react-native/gradle-plugin');
    expect(res.stderr).toContain('native build/CLI/Gradle tooling changed');
  });

  test('fails closed when dev-only package outside exclusion list contains native structure or cannot be verified on disk', () => {
    const repoDir = setupTestRepo('dev-native-structure-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { 'custom-dev-helper': '^1.0.0' },
            },
            'node_modules/custom-dev-helper': {
              version: '1.0.0',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'base dev lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    // Update dev package without node_modules on disk -> must fail-closed with package name + reason
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
          devDependencies: { 'custom-dev-helper': '^1.1.0' },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { 'custom-dev-helper': '^1.1.0' },
            },
            'node_modules/custom-dev-helper': {
              version: '1.1.0',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'bump custom-dev-helper'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const missingDevRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });
    expect(missingDevRes.status).toBe(1);
    expect(missingDevRes.stderr).toContain('custom-dev-helper');
    expect(missingDevRes.stderr).toContain('installed package missing');

    // Even when installed, if it carries an Expo plugin / android directory under devDependencies -> must fail
    fs.mkdirSync(path.join(repoDir, 'node_modules/custom-dev-helper'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/custom-dev-helper/package.json'),
      JSON.stringify({ name: 'custom-dev-helper', version: '1.1.0' }, null, 2)
    );
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/custom-dev-helper/app.plugin.js'),
      'module.exports = c => c;\n'
    );

    const nativeDevRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });
    expect(nativeDevRes.status).toBe(1);
    expect(nativeDevRes.stderr).toContain('custom-dev-helper');
    expect(nativeDevRes.stderr).toContain('app.plugin.js');
  });

  test('fails closed when a dev dependency is removed from lockfile/package.json', () => {
    const repoDir = setupTestRepo('dev-removed-test');
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
          devDependencies: { 'old-dev-plugin': '^1.0.0' },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { 'old-dev-plugin': '^1.0.0' },
            },
            'node_modules/old-dev-plugin': {
              version: '1.0.0',
              dev: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package.json', 'package-lock.json'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });
    spawnSync('git', ['commit', '-m', 'add old-dev-plugin'], { cwd: repoDir, encoding: 'utf-8' });

    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
          devDependencies: {},
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: {},
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'remove old-dev-plugin'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('old-dev-plugin');
    expect(res.stderr).toContain('cannot verify removed package for native code');
  });

  test('passes when host-excluded optional platform binding is missing from node_modules alongside verified packages', () => {
    const repoDir = setupTestRepo('host-skipped-optional-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { knip: '^6.51.1' },
            },
            'node_modules/knip': {
              version: '6.51.1',
              dev: true,
              optionalDependencies: {
                '@oxc-resolver/binding-other-os': '11.24.2',
              },
            },
            'node_modules/@oxc-resolver/binding-other-os': {
              version: '11.24.2',
              dev: true,
              optional: true,
              os: ['nonexistent-os'],
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'base resolver lockfile'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
              devDependencies: { knip: '^6.55.0' },
            },
            'node_modules/knip': {
              version: '6.55.0',
              dev: true,
              optionalDependencies: {
                '@oxc-resolver/binding-other-os': '11.25.0',
              },
            },
            'node_modules/@oxc-resolver/binding-other-os': {
              version: '11.25.0',
              dev: true,
              optional: true,
              os: ['nonexistent-os'],
            },
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/knip'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/knip/package.json'),
      JSON.stringify({ name: 'knip', version: '6.55.0' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'bump knip with host-excluded optional binding'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('OTA compatibility check passed');
  });

  test('supports CI preflight mode before npm ci and verifies pure-JS updates after install', () => {
    const repoDir = setupTestRepo('ci-preflight-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/pure-js-helper': {
              version: '1.0.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add lockfile'], { cwd: repoDir, encoding: 'utf-8' });

    // Pure source edit -> ci-preflight returns 0 (skip install & build)
    fs.writeFileSync(path.join(repoDir, 'src/hello.ts'), 'export const hello = 1;\n');
    spawnSync('git', ['add', 'src/hello.ts'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'src edit'], { cwd: repoDir, encoding: 'utf-8' });
    const srcPreflight = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ci-preflight', '--root', repoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(srcPreflight.status).toBe(0);

    // Lockfile pure-JS update before node_modules install -> ci-preflight returns 3 (needs npm ci)
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: { react: '18.3.1', 'react-native': '0.76.7', expo: '~52.0.0' },
            },
            'node_modules/pure-js-helper': {
              version: '1.0.1',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'bump pure-js-helper in lockfile'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const depPreflight = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ci-preflight', '--root', repoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(depPreflight.status).toBe(3);

    // After install populates node_modules -> --mode ci returns 0 (skip native build)
    fs.mkdirSync(path.join(repoDir, 'node_modules/pure-js-helper'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/pure-js-helper/package.json'),
      JSON.stringify({ name: 'pure-js-helper', version: '1.0.1' }, null, 2)
    );
    const postInstallCi = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ci', '--root', repoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(postInstallCi.status).toBe(0);

    // Static native file edit -> ci-preflight returns 2 (native build required immediately)
    fs.writeFileSync(path.join(repoDir, 'android/build.gradle'), '// updated\n');
    spawnSync('git', ['add', 'android/build.gradle'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'android change'], { cwd: repoDir, encoding: 'utf-8' });
    const staticPreflight = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ci-preflight', '--root', repoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(staticPreflight.status).toBe(2);
  });

  test('supports fingerprint policy alignment and --expected-fingerprint validation', () => {
    const repoDir = setupTestRepo('fingerprint-policy-test');
    fs.writeFileSync(
      path.join(repoDir, 'app.json'),
      JSON.stringify(
        { expo: { name: 'dining-memory', runtimeVersion: { policy: 'fingerprint' } } },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">file:fingerprint</string></resources>'
    );
    spawnSync('git', ['commit', '-am', 'switch to fingerprint policy'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    // Pure-JS commit after fingerprint setup -> passes with automatic HEAD~1 base
    fs.writeFileSync(path.join(repoDir, 'src/App.tsx'), 'export const App = () => "v2";\n');
    spawnSync('git', ['commit', '-am', 'pure js change'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const mockResolver = path.join(repoDir, 'mock-resolver.cjs');
    fs.writeFileSync(
      mockResolver,
      'process.stdout.write("abc1234567890def1234567890abc1234567890ab");\n'
    );
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'mock-resolver.cjs\n');
    spawnSync('git', ['add', '.gitignore'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'ignore mock resolver'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const passWithExpected = spawnSync(
      'bash',
      [scriptPath, '--expected-fingerprint', 'abc1234567890def1234567890abc1234567890ab'],
      {
        cwd: repoDir,
        env: {
          ...process.env,
          ROOT_DIR: repoDir,
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: mockResolver,
        },
        encoding: 'utf-8',
      }
    );
    expect(passWithExpected.status).toBe(0);
    expect(passWithExpected.stdout).toContain('runtimeVersion policy is fingerprint');
    expect(passWithExpected.stdout).toContain('matches expected device runtimeVersion');

    const failMismatch = spawnSync(
      'bash',
      [scriptPath, '--expected-fingerprint', '0000000000000000000000000000000000000000'],
      {
        cwd: repoDir,
        env: {
          ...process.env,
          ROOT_DIR: repoDir,
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: mockResolver,
        },
        encoding: 'utf-8',
      }
    );
    expect(failMismatch.status).toBe(1);
    expect(failMismatch.stderr).toContain('Android fingerprint mismatch');

    // Mismatched strings.xml under fingerprint policy must fail
    fs.writeFileSync(
      path.join(repoDir, 'android/app/src/main/res/values/strings.xml'),
      '<resources><string name="expo_runtime_version">1.0.0</string></resources>'
    );
    spawnSync('git', ['commit', '-am', 'break strings.xml sentinel'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });
    const failSentinel = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });
    expect(failSentinel.status).toBe(1);
    expect(failSentinel.stderr).toContain('runtimeVersion mismatch');

    // fingerprint.config.js modification must be classified as native-sensitive
    fs.writeFileSync(path.join(repoDir, 'fingerprint.config.js'), 'module.exports = {};\n');
    spawnSync('git', ['add', 'fingerprint.config.js'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add fingerprint config'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });
    const configNativeStatus = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ci-preflight', '--root', repoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(configNativeStatus.status).toBe(2);
  });

  test('allows removal of an allowlisted pure-JS transitive dependency without install scripts or links', () => {
    const repoDir = setupTestRepo('allowlisted-transitive-removed-test');
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
            '@react-navigation/elements': '^2.9.48',
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
                '@react-navigation/elements': '^2.9.48',
              },
            },
            'node_modules/@react-navigation/elements': {
              version: '2.9.48',
              dependencies: {
                'use-sync-external-store': '^1.7.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package.json', 'package-lock.json'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });
    spawnSync('git', ['commit', '-m', 'add navigation elements with transitive shim'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    // Bump parent pure-JS package and remove transitive use-sync-external-store
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
                '@react-navigation/elements': '^2.9.48',
              },
            },
            'node_modules/@react-navigation/elements': {
              version: '2.9.49',
            },
          },
        },
        null,
        2
      )
    );
    fs.mkdirSync(path.join(repoDir, 'node_modules/@react-navigation/elements'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repoDir, 'node_modules/@react-navigation/elements/package.json'),
      JSON.stringify({ name: '@react-navigation/elements', version: '2.9.49' }, null, 2)
    );
    spawnSync('git', ['commit', '-am', 'bump navigation elements dropping transitive shim'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain(
      'Allowed removal of known pure-JS transitive dependency (use-sync-external-store)'
    );
  });

  test('fails closed when a non-allowlisted transitive dependency is removed from lockfile', () => {
    const repoDir = setupTestRepo('unknown-transitive-removed-test');
    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
            'node_modules/some-unknown-transitive-pkg': {
              version: '1.0.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: repoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add unknown transitive pkg'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    fs.writeFileSync(
      path.join(repoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'remove unknown transitive pkg'], {
      cwd: repoDir,
      encoding: 'utf-8',
    });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('some-unknown-transitive-pkg');
    expect(res.stderr).toContain('cannot verify removed package for native code');
  });

  test('fails closed when an allowlisted package is removed as direct dep, with install script, or as link', () => {
    // 1. Direct root dependency removal (lockfile-only mismatch test)
    const directRepoDir = setupTestRepo('allowlisted-direct-removed-test');
    fs.writeFileSync(
      path.join(directRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
                'use-sync-external-store': '^1.7.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: directRepoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add direct allowlisted pkg'], {
      cwd: directRepoDir,
      encoding: 'utf-8',
    });
    fs.writeFileSync(
      path.join(directRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'remove direct allowlisted pkg'], {
      cwd: directRepoDir,
      encoding: 'utf-8',
    });
    const directRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: directRepoDir,
      env: { ...process.env, ROOT_DIR: directRepoDir },
      encoding: 'utf-8',
    });
    expect(directRes.status).toBe(1);
    expect(directRes.stderr).toContain('use-sync-external-store');
    expect(directRes.stderr).toContain('cannot verify removed package for native code');

    // 2. Transitive removal with hasInstallScript: true in base lockfile
    const scriptRepoDir = setupTestRepo('allowlisted-install-script-removed-test');
    fs.writeFileSync(
      path.join(scriptRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
              hasInstallScript: true,
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: scriptRepoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add allowlisted pkg with install script'], {
      cwd: scriptRepoDir,
      encoding: 'utf-8',
    });
    fs.writeFileSync(
      path.join(scriptRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'remove allowlisted pkg with install script'], {
      cwd: scriptRepoDir,
      encoding: 'utf-8',
    });
    const scriptRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: scriptRepoDir,
      env: { ...process.env, ROOT_DIR: scriptRepoDir },
      encoding: 'utf-8',
    });
    expect(scriptRes.status).toBe(1);
    expect(scriptRes.stderr).toContain('use-sync-external-store');
    expect(scriptRes.stderr).toContain('cannot verify removed package for native code');

    // 3. Direct helper assertions for link, missing baseEntry, Tier 1, and build tools
    const {
      REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES,
      isAllowedRemovedPureJsTransitivePackage,
    } = require(checkNativeScriptPath);

    expect(REMOVABLE_PURE_JS_TRANSITIVE_PACKAGES.has('use-sync-external-store')).toBe(true);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        {},
        {},
        {},
        {}
      )
    ).toBe(true);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0', link: true },
        {},
        {},
        {},
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0', hasInstallScript: true },
        {},
        {},
        {},
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage('use-sync-external-store', null, {}, {}, {}, {})
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        { devDependencies: { 'use-sync-external-store': '^1.7.0' } },
        {},
        {},
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        {},
        { dependencies: { 'use-sync-external-store': '^1.7.0' } },
        {},
        {}
      )
    ).toBe(false);
    // Reject when declared in any package.json dependency section (even if lockfile root omits it)
    for (const section of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      expect(
        isAllowedRemovedPureJsTransitivePackage(
          'use-sync-external-store',
          { version: '1.7.0' },
          {},
          {},
          { [section]: { 'use-sync-external-store': '^1.7.0' } },
          {}
        )
      ).toBe(false);
      expect(
        isAllowedRemovedPureJsTransitivePackage(
          'use-sync-external-store',
          { version: '1.7.0' },
          {},
          {},
          {},
          { [section]: { 'use-sync-external-store': '^1.7.0' } }
        )
      ).toBe(false);
    }
    // Reject when package.json manifests are missing or malformed (fail-closed)
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        {},
        {},
        null,
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        {},
        {},
        {},
        null
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'use-sync-external-store',
        { version: '1.7.0' },
        {},
        {},
        { dependencies: [] },
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'expo-modules-autolinking',
        { version: '1.0.0' },
        {},
        {},
        {},
        {}
      )
    ).toBe(false);
    expect(
      isAllowedRemovedPureJsTransitivePackage(
        'react-native-reanimated',
        { version: '1.0.0' },
        {},
        {},
        {},
        {}
      )
    ).toBe(false);
  });

  test('fails closed when allowlisted package remains in package.json or manifest cannot be parsed', () => {
    // 1. Lockfile root omits use-sync-external-store, but package.json still declares it (unchanged manifest)
    const mismatchRepoDir = setupTestRepo('allowlisted-package-json-mismatch-test');
    fs.writeFileSync(
      path.join(mismatchRepoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
            'use-sync-external-store': '^1.7.0',
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(mismatchRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package.json', 'package-lock.json'], {
      cwd: mismatchRepoDir,
      encoding: 'utf-8',
    });
    spawnSync('git', ['commit', '-m', 'add mismatched manifest and lockfile'], {
      cwd: mismatchRepoDir,
      encoding: 'utf-8',
    });

    // Only lockfile changes, removing use-sync-external-store while package.json still declares it
    fs.writeFileSync(
      path.join(mismatchRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'remove use-sync-external-store from lockfile only'], {
      cwd: mismatchRepoDir,
      encoding: 'utf-8',
    });

    const mismatchRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: mismatchRepoDir,
      env: { ...process.env, ROOT_DIR: mismatchRepoDir },
      encoding: 'utf-8',
    });
    expect(mismatchRes.status).toBe(1);
    expect(mismatchRes.stderr).toContain('use-sync-external-store');
    expect(mismatchRes.stderr).toContain('cannot verify removed package for native code');

    // 2. Unparseable package.json at HEAD (working tree / commit) -> fail closed
    const badHeadRepoDir = setupTestRepo('allowlisted-unparseable-head-manifest-test');
    fs.writeFileSync(
      path.join(badHeadRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package-lock.json'], { cwd: badHeadRepoDir, encoding: 'utf-8' });
    spawnSync('git', ['commit', '-m', 'add lockfile with transitive shim'], {
      cwd: badHeadRepoDir,
      encoding: 'utf-8',
    });
    fs.writeFileSync(path.join(badHeadRepoDir, 'package.json'), '{ invalid json');
    fs.writeFileSync(
      path.join(badHeadRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'corrupt package.json and remove transitive shim'], {
      cwd: badHeadRepoDir,
      encoding: 'utf-8',
    });

    const badHeadRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: badHeadRepoDir,
      env: { ...process.env, ROOT_DIR: badHeadRepoDir },
      encoding: 'utf-8',
    });
    expect(badHeadRes.status).toBe(1);

    const badHeadCheckRes = spawnSync(
      process.execPath,
      [checkNativeScriptPath, '--mode', 'ota', '--root', badHeadRepoDir, '--base', 'HEAD~1'],
      { encoding: 'utf-8' }
    );
    expect(badHeadCheckRes.status).toBe(2);
    expect(badHeadCheckRes.stderr).toContain('use-sync-external-store');
    expect(badHeadCheckRes.stderr).toContain('failed to read HEAD file');

    // 3. Unparseable package.json at baseRef (HEAD~1) -> fail closed
    const badBaseRepoDir = setupTestRepo('allowlisted-unparseable-base-manifest-test');
    fs.writeFileSync(path.join(badBaseRepoDir, 'package.json'), '{ invalid json');
    fs.writeFileSync(
      path.join(badBaseRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
            'node_modules/use-sync-external-store': {
              version: '1.7.0',
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['add', 'package.json', 'package-lock.json'], {
      cwd: badBaseRepoDir,
      encoding: 'utf-8',
    });
    spawnSync('git', ['commit', '-m', 'commit invalid base package.json and lockfile'], {
      cwd: badBaseRepoDir,
      encoding: 'utf-8',
    });
    fs.writeFileSync(
      path.join(badBaseRepoDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          dependencies: {
            react: '18.3.1',
            'react-native': '0.76.7',
            expo: '~52.0.0',
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(badBaseRepoDir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'dining-memory',
          version: '1.0.0',
          lockfileVersion: 3,
          packages: {
            '': {
              dependencies: {
                react: '18.3.1',
                'react-native': '0.76.7',
                expo: '~52.0.0',
              },
            },
          },
        },
        null,
        2
      )
    );
    spawnSync('git', ['commit', '-am', 'fix package.json and remove transitive shim'], {
      cwd: badBaseRepoDir,
      encoding: 'utf-8',
    });

    const badBaseRes = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: badBaseRepoDir,
      env: { ...process.env, ROOT_DIR: badBaseRepoDir },
      encoding: 'utf-8',
    });
    expect(badBaseRes.status).toBe(1);
    expect(badBaseRes.stderr).toContain('use-sync-external-store');
    expect(badBaseRes.stderr).toContain('failed to read at HEAD~1');
  });
});
