import path from 'path';
import { getConfig } from 'expo/config';

const appJson = require('../app.json') as {
  expo: {
    version: string;
    runtimeVersion: string | { policy: string };
    updates: {
      enabled: boolean;
      url: string;
      requestHeaders?: Record<string, string>;
    };
    android: {
      package: string;
      versionCode: number;
    };
    ios: {
      bundleIdentifier: string;
      buildNumber: string;
    };
    plugins: unknown[];
    extra: {
      eas: {
        projectId: string;
      };
    };
  };
};

const appConfigFactory = require('../app.config.js') as (props?: {
  config?: Record<string, unknown>;
}) => Record<string, unknown>;

describe('app.config.js Expo config resolution', () => {
  const projectRoot = path.resolve(__dirname, '..');

  it('preserves runtimeVersion, updates, extra.eas.projectId, plugins, and injects build metadata when resolved via expo/config', () => {
    const { exp } = getConfig(projectRoot, {
      isPublicConfig: false,
      skipSDKVersionRequirement: true,
    });

    expect(exp.runtimeVersion).toEqual(appJson.expo.runtimeVersion);
    expect(exp.runtimeVersion).toEqual({ policy: 'fingerprint' });
    expect(appJson.expo.version).toBe('1.1.0');
    expect(exp.updates?.enabled).toBe(true);
    expect(exp.updates?.url).toBe(appJson.expo.updates.url);
    expect(exp.updates?.requestHeaders).toEqual(appJson.expo.updates.requestHeaders);
    expect(exp.plugins).toEqual(appJson.expo.plugins);
    expect(exp.version).toBe(appJson.expo.version);
    expect(exp.android?.package).toBe(appJson.expo.android.package);
    expect(exp.android?.versionCode).toBe(appJson.expo.android.versionCode);
    expect(exp.ios?.bundleIdentifier).toBe(appJson.expo.ios.bundleIdentifier);
    expect(exp.ios?.buildNumber).toBe(appJson.expo.ios.buildNumber);
    expect(exp.extra?.eas?.projectId).toBe(appJson.expo.extra.eas.projectId);
    expect(typeof exp.extra?.commitHash).toBe('string');
    expect(String(exp.extra?.commitHash).length).toBeGreaterThan(0);
    expect(typeof exp.extra?.buildDate).toBe('string');
    expect(String(exp.extra?.buildDate).length).toBeGreaterThan(0);
  });

  it('merges extra fields without clobbering existing keys and applies default android/ios build numbers', () => {
    const prevCommitHash = process.env.COMMIT_HASH;
    const prevBuildDate = process.env.BUILD_DATE;
    process.env.COMMIT_HASH = 'deadbee';
    process.env.BUILD_DATE = '2026-11-28T00:00:00Z';

    try {
      const resolved = appConfigFactory({
        config: {
          version: '1.2.3',
          extra: {
            eas: { projectId: 'project-123' },
            existingKey: 'kept',
          },
        },
      });

      expect(resolved.version).toBe('1.2.3');
      expect(resolved.android).toEqual({ versionCode: 1 });
      expect(resolved.ios).toEqual({ buildNumber: '1' });
      expect(resolved.extra).toEqual({
        eas: { projectId: 'project-123' },
        existingKey: 'kept',
        commitHash: 'deadbee',
        buildDate: '2026-11-28T00:00:00Z',
      });
    } finally {
      if (prevCommitHash === undefined) {
        delete process.env.COMMIT_HASH;
      } else {
        process.env.COMMIT_HASH = prevCommitHash;
      }
      if (prevBuildDate === undefined) {
        delete process.env.BUILD_DATE;
      } else {
        process.env.BUILD_DATE = prevBuildDate;
      }
    }
  });

  it('defines deterministic fingerprint.config.js skips, exclusions, and MediaPipe model extraSources', () => {
    const fingerprintConfig = require('../fingerprint.config.js') as {
      sourceSkips?: string[];
      ignorePaths?: string[];
      extraSources?: Array<{
        type: string;
        id: string;
        contents: string;
        reasons: string[];
      }>;
    };

    expect(fingerprintConfig.sourceSkips).toEqual(
      expect.arrayContaining([
        'ExpoConfigVersions',
        'ExpoConfigRuntimeVersionIfString',
        'ExpoConfigExtraSection',
        'PackageJsonScriptsAll',
      ])
    );
    expect(fingerprintConfig.ignorePaths).toEqual(
      expect.arrayContaining([
        'android/app/src/main/assets/mediapipe/*.task',
        'android/app/src/main/assets/ggml-hexagon/**/*',
        'android/local.properties',
      ])
    );
    expect(fingerprintConfig.extraSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'contents',
          id: 'mediapipe-bundled-models-sha256',
          reasons: ['mediapipe-bundled-models'],
        }),
      ])
    );
  });

  it('tracks real MediaPipe .task SHA-256s in fingerprint sources without drifting between local and clean checkouts', () => {
    const crypto = require('node:crypto') as typeof import('node:crypto');
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const { BUNDLED_MEDIAPIPE_MODELS, buildMediaPipeModelFingerprintSources } =
      require('../scripts/lib/mediapipe-fingerprint-source.cjs') as {
        BUNDLED_MEDIAPIPE_MODELS: Array<{ fileName: string; defaultSha256: string }>;
        buildMediaPipeModelFingerprintSources: (
          projectRoot: string,
          env?: Record<string, string | undefined>
        ) => Array<{ type: string; id: string; contents: string; reasons: string[] }>;
      };

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fp-test-'));
    try {
      const assetsDir = path.join(tempRoot, 'android', 'app', 'src', 'main', 'assets', 'mediapipe');
      fs.mkdirSync(assetsDir, { recursive: true });

      // Clean checkout without local `.task` binaries falls back to pinned release SHA-256s
      const [cleanSource] = buildMediaPipeModelFingerprintSources(tempRoot, {});
      expect(cleanSource.contents).toBe(
        JSON.stringify(
          BUNDLED_MEDIAPIPE_MODELS.map(model => ({
            fileName: model.fileName,
            sha256: model.defaultSha256,
          }))
        )
      );

      // Replacing a local `.task` file updates the SHA-256 input in `extraSources`
      const modelPath = path.join(assetsDir, BUNDLED_MEDIAPIPE_MODELS[0].fileName);
      const customPayload = Buffer.from('updated-mediapipe-model-binary');
      const customSha = crypto.createHash('sha256').update(customPayload).digest('hex');
      fs.writeFileSync(modelPath, customPayload);

      const [updatedSource] = buildMediaPipeModelFingerprintSources(tempRoot, {});
      expect(updatedSource.contents).not.toBe(cleanSource.contents);
      expect(JSON.parse(updatedSource.contents)[0]).toEqual({
        fileName: BUNDLED_MEDIAPIPE_MODELS[0].fileName,
        sha256: customSha,
      });

      // Adding an unexpected `.task` file is also reflected in `extraSources`
      fs.writeFileSync(path.join(assetsDir, 'experimental_custom.task'), Buffer.from('extra-task'));
      const [withExtraSource] = buildMediaPipeModelFingerprintSources(tempRoot, {});
      expect(JSON.parse(withExtraSource.contents)).toHaveLength(
        BUNDLED_MEDIAPIPE_MODELS.length + 1
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
