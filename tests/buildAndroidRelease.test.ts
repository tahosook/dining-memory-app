/// <reference types="node" />
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

describe('build-android-release.sh and MediaPipe Model Bundling Verification', () => {
  const tempTestDir = path.resolve(__dirname, '../node_modules/.cache/build-script-test');
  const releaseScript = path.resolve(__dirname, '../scripts/build-android-release.sh');
  const ensureScript = path.resolve(__dirname, '../scripts/ensure-mediapipe-model.sh');

  beforeEach(() => {
    fs.rmSync(tempTestDir, { recursive: true, force: true });
    fs.mkdirSync(tempTestDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(tempTestDir, { recursive: true, force: true });
  });

  const computeSha256Hex = (data: Buffer | string): string => {
    return crypto.createHash('sha256').update(data).digest('hex');
  };

  test('verifies SHA-256 constants consistency and model mapping across ensure-script and build-script', () => {
    const ensureScriptContent = fs.readFileSync(ensureScript, 'utf-8');
    const releaseScriptContent = fs.readFileSync(releaseScript, 'utf-8');

    // 1. Model 1: meal-input-assist.task (cooking_method_9class)
    const expectedModel1Sha = '3b3916614aae9e8d6ea85358b4b26aba024c54902b9257ae28338c80eadaa601';
    expect(ensureScriptContent).toMatch(
      new RegExp(`MODEL_1_FILE="meal-input-assist\\.task"[\\s\\S]*?${expectedModel1Sha}`)
    );
    expect(releaseScriptContent).toMatch(
      new RegExp(`"meal-input-assist\\.task"\\)[\\s\\S]*?${expectedModel1Sha}`)
    );

    // 2. Model 2: universal_dining_23class.task (universal_dining_23class - Step 2 Lite2)
    const expectedModel2Sha = '37fb1f5a8580ef53cdcd813495c9fccee383145076ded003abed5373a0092df2';
    expect(ensureScriptContent).toMatch(
      new RegExp(`MODEL_2_FILE="universal_dining_23class\\.task"[\\s\\S]*?${expectedModel2Sha}`)
    );
    expect(releaseScriptContent).toMatch(
      new RegExp(`"universal_dining_23class\\.task"\\)[\\s\\S]*?${expectedModel2Sha}`)
    );

    // 3. Model 3: personal_main_dish.task (personal_main_dish - Step 2 Lite0)
    const expectedModel3Sha = '2559d4cf62558ac7e736ea7c261382038eec5b0547bed7911c9b92ea4ee11bf9';
    expect(ensureScriptContent).toMatch(
      new RegExp(`MODEL_3_FILE="personal_main_dish\\.task"[\\s\\S]*?${expectedModel3Sha}`)
    );
    expect(releaseScriptContent).toMatch(
      new RegExp(`"personal_main_dish\\.task"\\)[\\s\\S]*?${expectedModel3Sha}`)
    );

    // 4. Model 4: personal_side_dish.task (personal_side_dish - Step 2 Lite2)
    const expectedModel4Sha = '703b45489b434634b48a5b2358f880876c4db791a90258e5781c977a8d34967b';
    expect(ensureScriptContent).toMatch(
      new RegExp(`MODEL_4_FILE="personal_side_dish\\.task"[\\s\\S]*?${expectedModel4Sha}`)
    );
    expect(releaseScriptContent).toMatch(
      new RegExp(`"personal_side_dish\\.task"\\)[\\s\\S]*?${expectedModel4Sha}`)
    );
  });

  test('verifies android/app/build.gradle verifyReleaseMediaPipeModelAsset task checks all 4 models and SHA-256 checksums', () => {
    const buildGradlePath = path.resolve(__dirname, '../android/app/build.gradle');
    const buildGradleContent = fs.readFileSync(buildGradlePath, 'utf-8');

    // Task must be registered
    expect(buildGradleContent).toContain('tasks.register("verifyReleaseMediaPipeModelAsset")');

    // All 4 models and expected SHA-256 checksums must be configured
    const expectedModel1Sha = '3b3916614aae9e8d6ea85358b4b26aba024c54902b9257ae28338c80eadaa601';
    const expectedModel2Sha = '37fb1f5a8580ef53cdcd813495c9fccee383145076ded003abed5373a0092df2';
    const expectedModel3Sha = '2559d4cf62558ac7e736ea7c261382038eec5b0547bed7911c9b92ea4ee11bf9';
    const expectedModel4Sha = '703b45489b434634b48a5b2358f880876c4db791a90258e5781c977a8d34967b';

    expect(buildGradleContent).toMatch(
      new RegExp(`name:\\s*"meal-input-assist\\.task"[\\s\\S]*?${expectedModel1Sha}`)
    );
    expect(buildGradleContent).toMatch(
      new RegExp(`name:\\s*"universal_dining_23class\\.task"[\\s\\S]*?${expectedModel2Sha}`)
    );
    expect(buildGradleContent).toMatch(
      new RegExp(`name:\\s*"personal_main_dish\\.task"[\\s\\S]*?${expectedModel3Sha}`)
    );
    expect(buildGradleContent).toMatch(
      new RegExp(`name:\\s*"personal_side_dish\\.task"[\\s\\S]*?${expectedModel4Sha}`)
    );

    // MessageDigest SHA-256 and checksum verification logic
    expect(buildGradleContent).toContain('MessageDigest.getInstance("SHA-256")');
    expect(buildGradleContent).toContain('SHA-256 checksum mismatch for bundled model');

    // mergeReleaseAssets must depend on verifyReleaseMediaPipeModelAsset
    expect(buildGradleContent).toMatch(
      /tasks\.matching\s*\{\s*it\.name\s*==\s*"mergeReleaseAssets"\s*\}\.configureEach\s*\{\s*dependsOn\s*"verifyReleaseMediaPipeModelAsset"\s*\}/
    );

    // verifyReleaseMediaPipeModelAsset must run after syncRNLlamaHtpAssets to prevent Gradle implicit dependency error
    expect(buildGradleContent).toMatch(
      /mustRunAfter\s*\(\s*tasks\.matching\s*\{\s*it\.name\s*==\s*"syncRNLlamaHtpAssets"\s*\}\s*\)/
    );
  });

  interface MockEnvOptions {
    preBuildAssetOverrides?: {
      [filename: string]: { content?: string; delete?: boolean };
    };
    apkAssetOverrides?: {
      [filename: string]: { content?: string; delete?: boolean };
    };
    skipApkCreation?: boolean;
    skipMappingCreation?: boolean;
    mappingOverrides?: {
      [filename: string]: { content?: string; delete?: boolean };
    };
  }

  const setupMockBuildEnvironment = (testCaseDir: string, options: MockEnvOptions = {}) => {
    const mockAndroidDir = path.join(testCaseDir, 'android');
    const mockAssetsDir = path.join(mockAndroidDir, 'app/src/main/assets/mediapipe');
    const mockArtifactDir = path.join(testCaseDir, 'artifacts');
    const mockValuesDir = path.join(mockAndroidDir, 'app/src/main/res/values');
    const mockManifestDir = path.join(mockAndroidDir, 'app/src/main');
    fs.mkdirSync(mockAssetsDir, { recursive: true });
    fs.mkdirSync(mockArtifactDir, { recursive: true });
    fs.mkdirSync(mockValuesDir, { recursive: true });
    fs.mkdirSync(mockManifestDir, { recursive: true });

    // Mock app.json, strings.xml, and AndroidManifest.xml for EAS Update verification
    fs.writeFileSync(
      path.join(testCaseDir, 'app.json'),
      JSON.stringify({ expo: { runtimeVersion: { policy: 'fingerprint' } } })
    );
    fs.writeFileSync(
      path.join(mockValuesDir, 'strings.xml'),
      '<resources><string name="expo_runtime_version">file:fingerprint</string></resources>'
    );
    fs.writeFileSync(
      path.join(mockManifestDir, 'AndroidManifest.xml'),
      `<manifest package="com.anonymous.diningmemory">
        <application>
          <meta-data android:name="expo.modules.updates.ENABLED" android:value="true" />
          <meta-data android:name="expo.modules.updates.EXPO_UPDATE_URL" android:value="https://u.expo.dev/mock" />
          <meta-data android:name="expo.modules.updates.EXPO_RUNTIME_VERSION" android:value="@string/expo_runtime_version" />
        </application>
      </manifest>`
    );

    // Dummy payloads for the 4 models
    const dummyPayloads: Record<string, string> = {
      'meal-input-assist.task': 'test-dummy-binary-content-for-model-1',
      'universal_dining_23class.task': 'test-dummy-binary-content-for-model-2',
      'personal_main_dish.task': 'test-dummy-binary-content-for-model-3',
      'personal_side_dish.task': 'test-dummy-binary-content-for-model-4',
    };

    const expectedHashes: Record<string, string> = {};
    for (const [filename, payload] of Object.entries(dummyPayloads)) {
      expectedHashes[filename] = computeSha256Hex(payload);
    }

    // Write pre-build assets
    for (const [filename, defaultPayload] of Object.entries(dummyPayloads)) {
      const override = options.preBuildAssetOverrides?.[filename];
      if (override?.delete) {
        continue;
      }
      const content = override?.content !== undefined ? override.content : defaultPayload;
      fs.writeFileSync(path.join(mockAssetsDir, filename), content);
    }

    // Mock ensure-mediapipe-model.sh that succeeds without downloading
    const mockEnsureScript = path.join(testCaseDir, 'mock-ensure.sh');
    fs.writeFileSync(
      mockEnsureScript,
      '#!/usr/bin/env bash\necho "mock ensure-mediapipe-model ok"\n'
    );
    fs.chmodSync(mockEnsureScript, 0o755);

    // Mock gradlew script that builds a fake app-release.apk zip archive containing requested assets
    const mockGradlew = path.join(mockAndroidDir, 'gradlew');
    const mockApkOutputDir = path.join(mockAndroidDir, 'app/build/outputs/apk/release');
    const mockMappingOutputDir = path.join(mockAndroidDir, 'app/build/outputs/mapping/release');
    const mockApkStagingDir = path.join(testCaseDir, 'apk-staging');
    const mockApkAssetsDir = path.join(mockApkStagingDir, 'assets/mediapipe');
    fs.mkdirSync(mockApkAssetsDir, { recursive: true });

    if (!options.skipApkCreation) {
      fs.writeFileSync(
        path.join(mockApkStagingDir, 'assets/fingerprint'),
        'e8f889e1791e99746e0b2393587d339344f4a321'
      );
      for (const [filename, defaultPayload] of Object.entries(dummyPayloads)) {
        const override = options.apkAssetOverrides?.[filename];
        if (override?.delete) {
          continue;
        }
        const content = override?.content !== undefined ? override.content : defaultPayload;
        fs.writeFileSync(path.join(mockApkAssetsDir, filename), content);
      }
    }

    let mappingScriptCommands = '';
    if (!options.skipMappingCreation) {
      mappingScriptCommands += `mkdir -p "${mockMappingOutputDir}"\n`;
      const defaultMappingFiles: Record<string, string> = {
        'mapping.txt': 'mock-obfuscation-mapping',
        'seeds.txt': 'mock-seeds-content',
        'configuration.txt': 'mock-configuration-content',
      };
      for (const [filename, defaultPayload] of Object.entries(defaultMappingFiles)) {
        const override = options.mappingOverrides?.[filename];
        if (override?.delete) {
          continue;
        }
        const content = override?.content !== undefined ? override.content : defaultPayload;
        if (content === '') {
          mappingScriptCommands += `> "${mockMappingOutputDir}/${filename}"\n`;
        } else {
          mappingScriptCommands += `printf '%s' "${content}" > "${mockMappingOutputDir}/${filename}"\n`;
        }
      }
    }

    const gradlewScriptContent = `#!/usr/bin/env bash
set -euo pipefail
mkdir -p "${mockApkOutputDir}"
echo '{"version": 1}' > "${mockApkOutputDir}/output-metadata.json"
${mappingScriptCommands}${
      options.skipApkCreation
        ? 'echo "skipping APK creation as requested"'
        : `(cd "${mockApkStagingDir}" && zip -qr "${mockApkOutputDir}/app-release.apk" assets)`
    }
`;
    fs.writeFileSync(mockGradlew, gradlewScriptContent);
    fs.chmodSync(mockGradlew, 0o755);

    const baseEnv = {
      ...process.env,
      ROOT_DIR: testCaseDir,
      ANDROID_DIR: mockAndroidDir,
      ENSURE_MEDIAPIPE_MODEL_SCRIPT: mockEnsureScript,
      ANDROID_BUILD_ARTIFACT_DIR: mockArtifactDir,
      BUILD_ANDROID_OUTPUT_TYPE: 'release',
      REQUIRE_BUNDLED_MODEL: 'true',
      BUILD_SKIP_LIVE_FINGERPRINT: 'true',
      MEDIAPIPE_MODEL_SHA256: expectedHashes['meal-input-assist.task'],
      MEDIAPIPE_UNIVERSAL_MODEL_SHA256: expectedHashes['universal_dining_23class.task'],
      MEDIAPIPE_PERSONAL_MAIN_MODEL_SHA256: expectedHashes['personal_main_dish.task'],
      MEDIAPIPE_PERSONAL_SIDE_MODEL_SHA256: expectedHashes['personal_side_dish.task'],
    };

    return {
      mockAndroidDir,
      mockArtifactDir,
      expectedHashes,
      baseEnv,
    };
  };

  test('successfully executes full build-android-release.sh with pre-build and post-build APK SHA-256 verification', () => {
    const testCaseDir = path.join(tempTestDir, 'full-success-test');
    const { baseEnv, mockArtifactDir } = setupMockBuildEnvironment(testCaseDir);

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Ensuring and verifying bundled MediaPipe model assets...');
    expect(res.stdout).toContain('Verified bundled model asset exists and matches checksum');
    expect(res.stdout).toContain('Verifying bundled MediaPipe model assets inside APK...');
    expect(res.stdout).toContain(
      'Bundled model verified in APK: assets/mediapipe/meal-input-assist.task'
    );
    expect(res.stdout).toContain(
      'Bundled model verified in APK: assets/mediapipe/universal_dining_23class.task'
    );
    expect(res.stdout).toContain(
      'Bundled model verified in APK: assets/mediapipe/personal_main_dish.task'
    );
    expect(res.stdout).toContain(
      'Bundled model verified in APK: assets/mediapipe/personal_side_dish.task'
    );
    expect(res.stdout).toContain('Build complete.');

    // Verify artifact files were created
    expect(fs.existsSync(path.join(mockArtifactDir, 'app-release.apk'))).toBe(true);
    expect(fs.existsSync(path.join(mockArtifactDir, 'app-release.apk.sha256'))).toBe(true);
  });

  test('copies mapping directory to artifacts when outputs/mapping/release exists', () => {
    const testCaseDir = path.join(tempTestDir, 'mapping-dir-copy-test');
    const { baseEnv, mockArtifactDir } = setupMockBuildEnvironment(testCaseDir);

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(fs.existsSync(path.join(mockArtifactDir, 'mapping/mapping.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(mockArtifactDir, 'mapping/mapping.txt'), 'utf-8').trim()).toBe(
      'mock-obfuscation-mapping'
    );
    expect(fs.existsSync(path.join(mockArtifactDir, 'mapping/seeds.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(mockArtifactDir, 'mapping/seeds.txt'), 'utf-8').trim()).toBe(
      'mock-seeds-content'
    );
    expect(fs.existsSync(path.join(mockArtifactDir, 'mapping/configuration.txt'))).toBe(true);
    expect(
      fs.readFileSync(path.join(mockArtifactDir, 'mapping/configuration.txt'), 'utf-8').trim()
    ).toBe('mock-configuration-content');
  });

  test('build-android-release.sh fails release build when mapping directory is missing', () => {
    const testCaseDir = path.join(tempTestDir, 'mapping-dir-missing-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      skipMappingCreation: true,
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: release mapping directory is missing');
  });

  test('build-android-release.sh fails release build when mapping.txt is missing', () => {
    const testCaseDir = path.join(tempTestDir, 'mapping-txt-missing-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      mappingOverrides: {
        'mapping.txt': { delete: true },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: release mapping.txt is missing');
  });

  test('build-android-release.sh fails release build when mapping.txt is empty (0 bytes)', () => {
    const testCaseDir = path.join(tempTestDir, 'mapping-txt-empty-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      mappingOverrides: {
        'mapping.txt': { content: '' },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: release mapping.txt is empty');
  });

  test('build-android-release.sh fails release build when seeds.txt is missing', () => {
    const testCaseDir = path.join(tempTestDir, 'seeds-txt-missing-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      mappingOverrides: {
        'seeds.txt': { delete: true },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: release seeds.txt is missing');
  });

  test('build-android-release.sh fails release build when configuration.txt is missing', () => {
    const testCaseDir = path.join(tempTestDir, 'configuration-txt-missing-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      mappingOverrides: {
        'configuration.txt': { delete: true },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: release configuration.txt is missing');
  });

  test('build-android-release.sh fails pre-build check when bundled model asset is missing', () => {
    const testCaseDir = path.join(tempTestDir, 'prebuild-missing-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      preBuildAssetOverrides: {
        'meal-input-assist.task': { delete: true },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: MediaPipe model asset is missing or empty');
    expect(res.stderr).toContain('meal-input-assist.task');
  });

  test('build-android-release.sh fails pre-build check when bundled model asset is empty (0 bytes)', () => {
    const testCaseDir = path.join(tempTestDir, 'prebuild-empty-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      preBuildAssetOverrides: {
        'universal_dining_23class.task': { content: '' },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: MediaPipe model asset is missing or empty');
    expect(res.stderr).toContain('universal_dining_23class.task');
  });

  test('build-android-release.sh fails pre-build check when bundled model asset has mismatched SHA-256 checksum', () => {
    const testCaseDir = path.join(tempTestDir, 'prebuild-corrupt-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      preBuildAssetOverrides: {
        'personal_main_dish.task': { content: 'unexpected-tampered-content' },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain(
      'error: SHA256 checksum mismatch for bundled model personal_main_dish.task'
    );
  });

  test('build-android-release.sh fails post-build check when expected model asset is missing from APK archive', () => {
    const testCaseDir = path.join(tempTestDir, 'postbuild-missing-in-apk-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      apkAssetOverrides: {
        'meal-input-assist.task': { delete: true },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain(
      "error: APK verification failed - 'assets/mediapipe/meal-input-assist.task' is missing"
    );
  });

  test('build-android-release.sh fails post-build check when model inside APK has mismatched SHA-256 checksum', () => {
    const testCaseDir = path.join(tempTestDir, 'postbuild-corrupt-in-apk-test');
    const { baseEnv } = setupMockBuildEnvironment(testCaseDir, {
      apkAssetOverrides: {
        'universal_dining_23class.task': { content: 'corrupted-inside-apk' },
      },
    });

    const res = spawnSync('bash', [releaseScript], {
      env: baseEnv,
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain(
      "error: APK verification failed - SHA256 checksum mismatch for 'assets/mediapipe/universal_dining_23class.task'"
    );
  });

  test('ensure-mediapipe-model.sh skips download when valid model already exists with matching checksum', () => {
    const mockModelDir = path.join(tempTestDir, 'cached-model-dir');
    fs.mkdirSync(mockModelDir, { recursive: true });

    const modelPath = path.join(mockModelDir, 'meal-input-assist.task');
    fs.writeFileSync(modelPath, 'hello world\n');

    // Correct sha256 for "hello world\n"
    const expectedSha256 = 'a948904f2f0f479b8f8197694b30184b0d2ed1c1cd2a1ec0fb85d299a192a447';

    const res = spawnSync('bash', [ensureScript], {
      env: {
        ...process.env,
        MEDIAPIPE_MODEL_DIR: mockModelDir,
        MEDIAPIPE_MODEL_SHA256: expectedSha256,
        MEDIAPIPE_MODEL_URL: 'http://127.0.0.1:9/should-not-be-called',
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('MediaPipe model asset is up to date');
  });

  test('ensure-mediapipe-model.sh fails with descriptive error and cleans up temp files on download error', () => {
    const mockModelDir = path.join(tempTestDir, 'download-fail-dir');
    fs.mkdirSync(mockModelDir, { recursive: true });

    const res = spawnSync('bash', [ensureScript], {
      env: {
        ...process.env,
        MEDIAPIPE_MODEL_DIR: mockModelDir,
        MEDIAPIPE_MODEL_URL: 'file:///path/to/nonexistent-model-file-for-test.task',
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    // macOS curl 8.14.1 may exit 0 after printing curl: (37) for a missing file:// URL,
    // which then triggers the 0-byte guard in ensure-mediapipe-model.sh.
    expect(res.stderr).toMatch(
      /error: (failed to download MediaPipe model|downloaded model file is empty)/
    );

    // Verify no temporary files remain
    const remainingFiles = fs.readdirSync(mockModelDir);
    expect(remainingFiles.filter(f => f.includes('.download-'))).toHaveLength(0);
  });

  test('ensure-mediapipe-model.sh fails with descriptive error on checksum mismatch', () => {
    const mockModelDir = path.join(tempTestDir, 'checksum-mismatch-dir');
    const sourceDir = path.join(tempTestDir, 'source-dir');
    fs.mkdirSync(mockModelDir, { recursive: true });
    fs.mkdirSync(sourceDir, { recursive: true });

    const sourceFile = path.join(sourceDir, 'source-model.task');
    fs.writeFileSync(sourceFile, 'some-binary-data');

    const res = spawnSync('bash', [ensureScript], {
      env: {
        ...process.env,
        MEDIAPIPE_MODEL_DIR: mockModelDir,
        MEDIAPIPE_MODEL_URL: `file://${sourceFile}`,
        MEDIAPIPE_MODEL_SHA256: '0000000000000000000000000000000000000000000000000000000000000000',
      },
      encoding: 'utf-8',
    });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('error: SHA256 checksum mismatch for downloaded MediaPipe model');

    // Verify no temporary files or corrupted model remain
    const remainingFiles = fs.readdirSync(mockModelDir);
    expect(remainingFiles).toHaveLength(0);
  });

  describe('EAS Update configuration verification in build scripts and Gradle', () => {
    test('verifies android/app/build.gradle registers verifyReleaseExpoUpdatesConfig and connects to mergeReleaseAssets', () => {
      const buildGradlePath = path.resolve(__dirname, '../android/app/build.gradle');
      const buildGradleContent = fs.readFileSync(buildGradlePath, 'utf-8');

      expect(buildGradleContent).toContain('tasks.register("verifyReleaseExpoUpdatesConfig")');
      expect(buildGradleContent).toContain('expo_runtime_version');
      expect(buildGradleContent).toContain('app.json');
      expect(buildGradleContent).toContain('runtimeVersion');
      expect(buildGradleContent).toContain('file:fingerprint');
      expect(buildGradleContent).toContain('appRuntimeVersion instanceof Map');
      expect(buildGradleContent).toMatch(
        /tasks\.matching\s*\{\s*it\.name\s*==\s*"mergeReleaseAssets"\s*\}\.configureEach\s*\{\s*dependsOn\s*"verifyReleaseExpoUpdatesConfig"\s*\}/
      );
    });

    test('verifies proguard-rules.pro preserves expo.modules.updates classes', () => {
      const proguardPath = path.resolve(__dirname, '../android/app/proguard-rules.pro');
      const proguardContent = fs.readFileSync(proguardPath, 'utf-8');

      expect(proguardContent).toContain('-keep class expo.modules.updates.** { *; }');
    });

    test('verifies build-android-release.sh validates runtimeVersion synchronization', () => {
      const releaseScriptContent = fs.readFileSync(releaseScript, 'utf-8');

      expect(releaseScriptContent).toContain(
        'Verifying EAS Update configuration and runtimeVersion alignment'
      );
      expect(releaseScriptContent).toContain('expo_runtime_version');
      expect(releaseScriptContent).toContain('runtimeVersion mismatch! app.json');
    });

    test('fails verification when app.json and strings.xml runtimeVersion do not match', () => {
      const mockProjectDir = path.join(tempTestDir, 'mismatch-test');
      const mockAndroidRes = path.join(mockProjectDir, 'android/app/src/main/res/values');
      fs.mkdirSync(mockAndroidRes, { recursive: true });

      fs.writeFileSync(
        path.join(mockProjectDir, 'app.json'),
        JSON.stringify({ expo: { runtimeVersion: '1.0.0' } })
      );
      fs.writeFileSync(
        path.join(mockAndroidRes, 'strings.xml'),
        '<resources><string name="expo_runtime_version">2.0.0</string></resources>'
      );

      // Run inline bash snippet matching build-android-release.sh logic
      const checkScript = `
        APP_JSON="${mockProjectDir}/app.json"
        STRINGS_XML="${mockAndroidRes}/strings.xml"
        APP_JSON_RUNTIME=$(node -e "const c = require('$APP_JSON'); console.log(c.expo?.runtimeVersion || '');")
        STRINGS_RUNTIME=$(grep -o '<string name="expo_runtime_version"[^>]*>[^<]*</string>' "$STRINGS_XML" | sed -e 's/<[^>]*>//g' | tr -d '[:space:]')
        if [ "$APP_JSON_RUNTIME" != "$STRINGS_RUNTIME" ]; then
          echo "error: runtimeVersion mismatch" >&2
          exit 1
        fi
      `;

      const res = spawnSync('bash', ['-c', checkScript], { encoding: 'utf-8' });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('error: runtimeVersion mismatch');
    });

    test('fails release build script when assets/fingerprint is missing under fingerprint policy', () => {
      const testCaseDir = path.join(tempTestDir, 'missing-apk-fingerprint');
      const { baseEnv } = setupMockBuildEnvironment(testCaseDir);
      fs.rmSync(path.join(testCaseDir, 'apk-staging/assets/fingerprint'), { force: true });

      const res = spawnSync('bash', [releaseScript], {
        env: baseEnv,
        encoding: 'utf-8',
      });

      expect(res.status).toBe(1);
      expect(res.stderr).toContain("'assets/fingerprint' is missing");
    });

    test('records bundled fingerprint runtime_version into build-info.txt on release success', () => {
      const testCaseDir = path.join(tempTestDir, 'fingerprint-build-info');
      const { baseEnv, mockArtifactDir } = setupMockBuildEnvironment(testCaseDir);

      const res = spawnSync('bash', [releaseScript], {
        env: baseEnv,
        encoding: 'utf-8',
      });

      expect(res.status).toBe(0);
      expect(res.stdout).toContain(
        'Bundled fingerprint runtimeVersion verified in APK: e8f889e1791e99746e0b2393587d339344f4a321'
      );
      const buildInfo = fs.readFileSync(path.join(mockArtifactDir, 'build-info.txt'), 'utf-8');
      expect(buildInfo).toContain('runtime_version=e8f889e1791e99746e0b2393587d339344f4a321');
    });

    test('fails release build fail-closed when fingerprint resolver exits non-zero, returns empty, mismatches, or expo-updates is missing', () => {
      // 1. expo-updates missing without explicit opt-out must fail closed
      const missingExpoDir = path.join(tempTestDir, 'missing-expo-updates-fp');
      const { baseEnv: missingExpoEnv } = setupMockBuildEnvironment(missingExpoDir);
      const envWithoutSkip: NodeJS.ProcessEnv = { ...missingExpoEnv };
      delete envWithoutSkip.BUILD_SKIP_LIVE_FINGERPRINT;
      const missingRes = spawnSync('bash', [releaseScript], {
        env: envWithoutSkip,
        encoding: 'utf-8',
      });
      expect(missingRes.status).toBe(1);
      expect(missingRes.stderr).toContain('expo-updates is missing');

      // 2. Resolver failure (exit != 0) must not be swallowed
      const failDir = path.join(tempTestDir, 'failing-resolver-fp');
      const { baseEnv: failEnv } = setupMockBuildEnvironment(failDir);
      const failResolver = path.join(failDir, 'fail-resolver.cjs');
      fs.writeFileSync(failResolver, 'console.error("resolver crashed"); process.exit(1);\n');
      const failRes = spawnSync('bash', [releaseScript], {
        env: {
          ...failEnv,
          BUILD_SKIP_LIVE_FINGERPRINT: 'false',
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: failResolver,
        },
        encoding: 'utf-8',
      });
      expect(failRes.status).toBe(1);
      expect(failRes.stderr).toContain('failed to resolve expected fingerprint runtimeVersion');

      // 3. Empty resolver output must fail closed
      const emptyDir = path.join(tempTestDir, 'empty-resolver-fp');
      const { baseEnv: emptyEnv } = setupMockBuildEnvironment(emptyDir);
      const emptyResolver = path.join(emptyDir, 'empty-resolver.cjs');
      fs.writeFileSync(emptyResolver, 'process.stdout.write("   \\n");\n');
      const emptyRes = spawnSync('bash', [releaseScript], {
        env: {
          ...emptyEnv,
          BUILD_SKIP_LIVE_FINGERPRINT: 'false',
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: emptyResolver,
        },
        encoding: 'utf-8',
      });
      expect(emptyRes.status).toBe(1);
      expect(emptyRes.stderr).toContain('resolved fingerprint runtimeVersion is empty');

      // 4. Mismatched resolver output must fail closed
      const mismatchDir = path.join(tempTestDir, 'mismatch-resolver-fp');
      const { baseEnv: mismatchEnv } = setupMockBuildEnvironment(mismatchDir);
      const mismatchResolver = path.join(mismatchDir, 'mismatch-resolver.cjs');
      fs.writeFileSync(
        mismatchResolver,
        'process.stdout.write("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");\n'
      );
      const mismatchRes = spawnSync('bash', [releaseScript], {
        env: {
          ...mismatchEnv,
          BUILD_SKIP_LIVE_FINGERPRINT: 'false',
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: mismatchResolver,
        },
        encoding: 'utf-8',
      });
      expect(mismatchRes.status).toBe(1);
      expect(mismatchRes.stderr).toContain('!= resolved fingerprint');

      // 5. Matching resolver output succeeds
      const matchDir = path.join(tempTestDir, 'matching-resolver-fp');
      const { baseEnv: matchEnv } = setupMockBuildEnvironment(matchDir);
      const matchResolver = path.join(matchDir, 'match-resolver.cjs');
      fs.writeFileSync(
        matchResolver,
        'process.stdout.write("e8f889e1791e99746e0b2393587d339344f4a321");\n'
      );
      const matchRes = spawnSync('bash', [releaseScript], {
        env: {
          ...matchEnv,
          BUILD_SKIP_LIVE_FINGERPRINT: 'false',
          RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE: matchResolver,
        },
        encoding: 'utf-8',
      });
      expect(matchRes.status).toBe(0);
    });
  });
});
