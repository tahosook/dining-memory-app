import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

describe('verify-ota-compatibility.sh', () => {
  const scriptPath = path.resolve(__dirname, '../scripts/verify-ota-compatibility.sh');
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
    spawnSync('git', ['commit', '-am', 'bump dev knip'], { cwd: repoDir, encoding: 'utf-8' });

    const res = spawnSync('bash', [scriptPath, '--base', 'HEAD~1'], {
      cwd: repoDir,
      env: { ...process.env, ROOT_DIR: repoDir },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Verified dev-only dependency changes (knip)');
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
});
