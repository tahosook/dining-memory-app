/// <reference types="node" />
import fs from 'fs';
import path from 'path';

interface ReleaseSummary {
  success: boolean;
  signing_mode: string;
  architectures: string | null;
  version_name: string | null;
  version_code: number | null;
  runtime_version: string | null;
  apk_bytes: number | null;
  apk_sha256: string | null;
  mapping_txt_bytes: number | null;
  mapping_txt_exists: boolean;
  seeds_txt_exists: boolean;
  configuration_txt_exists: boolean;
}

const { buildReleaseSummary, formatSummaryMarkdown } =
  require('../scripts/lib/summarize-android-release.cjs') as {
    buildReleaseSummary: (opts: { artifactDir: string; signingMode?: string }) => ReleaseSummary;
    formatSummaryMarkdown: (summary: ReleaseSummary) => string;
  };

describe('summarize-android-release.cjs', () => {
  const tempBaseDir = path.resolve(__dirname, '../node_modules/.cache/summarize-release-test');

  beforeAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
    fs.mkdirSync(tempBaseDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
  });

  test('extracts non-sensitive build metadata and marks complete artifact as success', () => {
    const dir = path.join(tempBaseDir, 'complete');
    fs.mkdirSync(path.join(dir, 'mapping'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'build-info.txt'),
      [
        'build_architectures=arm64-v8a',
        'root_dir=/should/not/appear/in/summary',
        'git_status:',
        '## main...origin/main',
        'runtime_version=de4796180df7fa62dafb772c678ca0e547326a8d',
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(dir, 'output-metadata.json'),
      JSON.stringify({
        elements: [{ versionName: '1.1.1', versionCode: 1 }],
      })
    );
    fs.writeFileSync(path.join(dir, 'app-release.apk'), 'fake-apk-bytes');
    fs.writeFileSync(
      path.join(dir, 'app-release.apk.sha256'),
      'abcdef1234567890  /tmp/app-release.apk\n'
    );
    fs.writeFileSync(path.join(dir, 'mapping/mapping.txt'), 'mapping-data');
    fs.writeFileSync(path.join(dir, 'mapping/seeds.txt'), 'seeds');
    fs.writeFileSync(path.join(dir, 'mapping/configuration.txt'), 'config');

    const summary = buildReleaseSummary({ artifactDir: dir });

    expect(summary).toEqual({
      success: true,
      signing_mode: 'debug-fallback',
      architectures: 'arm64-v8a',
      version_name: '1.1.1',
      version_code: 1,
      runtime_version: 'de4796180df7fa62dafb772c678ca0e547326a8d',
      apk_bytes: 14,
      apk_sha256: 'abcdef1234567890',
      mapping_txt_bytes: 12,
      mapping_txt_exists: true,
      seeds_txt_exists: true,
      configuration_txt_exists: true,
    });
    expect(JSON.stringify(summary)).not.toContain('/should/not/appear');

    const md = formatSummaryMarkdown(summary);
    expect(md).toContain('**PASS**');
    expect(md).toContain('de479618...');
    expect(md).toContain('debug-fallback');
  });

  test('marks summary as failed when APK, mapping.txt, or runtime_version is missing', () => {
    const dir = path.join(tempBaseDir, 'incomplete');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'build-info.txt'), 'build_architectures=arm64-v8a\n');

    const summary = buildReleaseSummary({ artifactDir: dir });
    expect(summary.success).toBe(false);
    expect(summary.apk_bytes).toBeNull();
    expect(summary.mapping_txt_exists).toBe(false);
    expect(summary.runtime_version).toBeNull();

    const md = formatSummaryMarkdown(summary);
    expect(md).toContain('**FAIL**');
    expect(md).toContain('欠落');
  });

  test.each([
    {
      label: 'seeds.txt',
      omitFile: 'mapping/seeds.txt',
      expectedSeeds: false,
      expectedConfig: true,
    },
    {
      label: 'configuration.txt',
      omitFile: 'mapping/configuration.txt',
      expectedSeeds: true,
      expectedConfig: false,
    },
  ])(
    'marks summary as failed when $label is missing even if APK, mapping.txt, and runtime_version exist',
    ({ label, omitFile, expectedSeeds, expectedConfig }) => {
      const dir = path.join(tempBaseDir, `missing-${label}`);
      fs.mkdirSync(path.join(dir, 'mapping'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'build-info.txt'),
        [
          'build_architectures=arm64-v8a',
          'runtime_version=de4796180df7fa62dafb772c678ca0e547326a8d',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(dir, 'output-metadata.json'),
        JSON.stringify({
          elements: [{ versionName: '1.1.1', versionCode: 1 }],
        })
      );
      fs.writeFileSync(path.join(dir, 'app-release.apk'), 'fake-apk-bytes');
      fs.writeFileSync(
        path.join(dir, 'app-release.apk.sha256'),
        'abcdef1234567890  /tmp/app-release.apk\n'
      );
      fs.writeFileSync(path.join(dir, 'mapping/mapping.txt'), 'mapping-data');
      fs.writeFileSync(path.join(dir, 'mapping/seeds.txt'), 'seeds');
      fs.writeFileSync(path.join(dir, 'mapping/configuration.txt'), 'config');
      fs.rmSync(path.join(dir, omitFile));

      const summary = buildReleaseSummary({ artifactDir: dir });

      expect(summary.success).toBe(false);
      expect(summary.apk_bytes).toBe(14);
      expect(summary.mapping_txt_exists).toBe(true);
      expect(summary.runtime_version).toBe('de4796180df7fa62dafb772c678ca0e547326a8d');
      expect(summary.seeds_txt_exists).toBe(expectedSeeds);
      expect(summary.configuration_txt_exists).toBe(expectedConfig);

      const md = formatSummaryMarkdown(summary);
      expect(md).toContain('**FAIL**');
    }
  );
});
