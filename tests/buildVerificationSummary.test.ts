/// <reference types="node" />
import fs from 'fs';
import path from 'path';

interface TierResult {
  tier: string;
  deviceCheckRequired: boolean;
  blocks: string[];
  blockLabels: string[];
  reason: string;
}

const {
  STICKY_MARKER,
  classifyVerificationTier,
  parseJestResults,
  parsePythonTestLog,
  parseKotlinJunitDir,
  fetchWorkflowArtifacts,
  renderVerificationSummaryMarkdown,
  upsertStickyPrComment,
} = require('../scripts/lib/build-verification-summary.cjs') as {
  STICKY_MARKER: string;
  classifyVerificationTier: (opts: {
    changedFiles: string[];
    nativeChanged?: boolean;
  }) => TierResult;
  parseJestResults: (json: Record<string, unknown> | null) => {
    totalSuites: number;
    passedSuites: number;
    failedSuites: number;
    totalTests: number;
    passedTests: number;
    failedTests: number;
    success: boolean;
  } | null;
  parsePythonTestLog: (text: string) => {
    ran: number;
    ok: boolean;
    skipped: number;
    failures: number;
    errors: number;
  } | null;
  parseKotlinJunitDir: (dirPath: string) => {
    suites: number;
    total: number;
    failures: number;
    errors: number;
    skipped: number;
  } | null;
  fetchWorkflowArtifacts: (opts: {
    token?: string;
    repository?: string;
    runId?: string | number;
    serverUrl?: string;
    apiBaseUrl?: string;
    fetchImpl?: typeof fetch;
  }) => Promise<{
    status: 'ok' | 'unavailable';
    artifacts: Array<{ id: number; name: string; url: string }>;
    reason: string;
  }>;
  renderVerificationSummaryMarkdown: (input: Record<string, unknown>) => string;
  upsertStickyPrComment: (opts: {
    token: string;
    repository: string;
    prNumber: string | number;
    body: string;
    fetchImpl: typeof fetch;
  }) => Promise<{ action: string; id: number | null }>;
};

describe('build-verification-summary.cjs', () => {
  const tempBaseDir = path.resolve(__dirname, '../node_modules/.cache/verification-summary-test');

  beforeAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
    fs.mkdirSync(tempBaseDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(tempBaseDir, { recursive: true, force: true });
  });

  describe('classifyVerificationTier', () => {
    test('classifies docs, tests, scripts, and workflows as Tier 0 without device check', () => {
      const result = classifyVerificationTier({
        changedFiles: [
          'docs/engineering/verification-checklist.md',
          '.github/workflows/ci.yml',
          'scripts/lib/build-verification-summary.cjs',
          'tests/buildVerificationSummary.test.ts',
        ],
      });
      expect(result.tier).toBe('Tier 0');
      expect(result.deviceCheckRequired).toBe(false);
      expect(result.blocks).toEqual([]);
    });

    test('classifies everyday JS/TS UI changes as Tier 1 without device check', () => {
      const result = classifyVerificationTier({
        changedFiles: ['src/screens/RecordsScreen/RecordsScreen.tsx', 'src/utils/cookingLevel.ts'],
        nativeChanged: false,
      });
      expect(result.tier).toBe('Tier 1');
      expect(result.deviceCheckRequired).toBe(false);
    });

    test('promotes dependency changes to Tier 2 when nativeChanged is true', () => {
      const result = classifyVerificationTier({
        changedFiles: ['package.json', 'package-lock.json'],
        nativeChanged: true,
      });
      expect(result.tier).toBe('Tier 2');
      expect(result.deviceCheckRequired).toBe(true);
      expect(result.blocks).toEqual(['A', 'B', 'C']);
    });

    test.each(['app.json', 'app.config.ts', 'fingerprint.config.js', '.fingerprintignore'])(
      'classifies %s alone as Tier 2 (build config) without requiring Block D',
      file => {
        const result = classifyVerificationTier({ changedFiles: [file] });
        expect(result.tier).toBe('Tier 2');
        expect(result.deviceCheckRequired).toBe(true);
        expect(result.blocks).toEqual(['A', 'B', 'C']);
        expect(result.blocks).not.toContain('D');
      }
    );

    test('classifies camera, MediaPipe, release build, and OTA apply paths as Tier 3 with exact blocks', () => {
      const result = classifyVerificationTier({
        changedFiles: [
          'src/media/photoExif.ts',
          'android/app/src/main/java/com/tahosook/diningmemory/MediaPipeMealInputAssistModule.kt',
          'android/app/build.gradle',
          'src/hooks/settings/useSettingsOtaUpdate.ts',
        ],
      });
      expect(result.tier).toBe('Tier 3');
      expect(result.deviceCheckRequired).toBe(true);
      expect(result.blocks).toEqual(['A', 'B', 'C', 'D']);
    });
  });

  describe('parsers', () => {
    test('parses Jest, Python, and Kotlin JUnit outputs accurately', () => {
      expect(
        parseJestResults({
          numTotalTestSuites: 56,
          numPassedTestSuites: 56,
          numFailedTestSuites: 0,
          numTotalTests: 786,
          numPassedTests: 786,
          numFailedTests: 0,
          success: true,
        })
      ).toEqual({
        totalSuites: 56,
        passedSuites: 56,
        failedSuites: 0,
        totalTests: 786,
        passedTests: 786,
        failedTests: 0,
        success: true,
      });

      expect(parsePythonTestLog('...\nRan 340 tests in 17.2s\n\nOK (skipped=4)\n')).toEqual({
        ran: 340,
        ok: true,
        skipped: 4,
        failures: 0,
        errors: 0,
      });

      const junitDir = path.join(tempBaseDir, 'junit');
      fs.mkdirSync(junitDir, { recursive: true });
      fs.writeFileSync(
        path.join(junitDir, 'TEST-Sample.xml'),
        '<testsuite name="com.example.SampleTest" tests="13" skipped="0" failures="0" errors="0"></testsuite>'
      );
      expect(parseKotlinJunitDir(junitDir)).toEqual({
        suites: 1,
        total: 13,
        failures: 0,
        errors: 0,
        skipped: 0,
      });
      expect(parseKotlinJunitDir(path.join(tempBaseDir, 'nonexistent'))).toBeNull();
    });
  });

  describe('renderVerificationSummaryMarkdown', () => {
    test('omits IMPORTANT banner for Tier 0 / Tier 1 PRs', () => {
      const md = renderVerificationSummaryMarkdown({
        commitSha: 'abcdef1234567890',
        runUrl: 'https://github.com/owner/repo/actions/runs/123',
        jobResults: {
          staticAnalysis: 'success',
          test: 'success',
          nativeBuild: 'success',
        },
        staticSummary: {
          changed_files: ['src/screens/StatsScreen/StatsScreen.tsx'],
          gates: {
            pr_gates: 'success',
            docs: 'success',
            react_versions: 'success',
            deps: 'success',
            type_check: 'success',
            lint: 'success',
            format: 'success',
            expo_doctor: 'skipped',
          },
        },
        testSummary: {
          docs_only: false,
          jest: {
            totalSuites: 56,
            passedSuites: 56,
            failedSuites: 0,
            totalTests: 786,
            passedTests: 786,
            failedTests: 0,
          },
          python: null,
        },
        nativeMeta: {
          native_changed: false,
          kotlin_tests: null,
          release_build_outcome: 'skipped',
          ota_rehearsal_outcome: 'success',
        },
        releaseSummary: null,
        otaSummary: {
          eligible: true,
          stage: 'passed',
          reason: 'ok',
          head_fingerprint: 'de4796180df7fa62dafb772c678ca0e547326a8d',
          fingerprint_unchanged: true,
          bundle_bytes: 4592640,
          asset_count: 36,
        },
        artifactLinks: [
          {
            id: 102,
            name: 'static-analysis-summary',
            url: 'https://github.com/owner/repo/actions/runs/123/artifacts/102',
          },
          {
            id: 101,
            name: 'ota-rehearsal-summary',
            url: 'https://github.com/owner/repo/actions/runs/123/artifacts/101',
          },
        ],
      });

      expect(md.startsWith(STICKY_MARKER)).toBe(true);
      expect(md).toContain('**Tier 1**');
      expect(md).not.toContain('> [!IMPORTANT]');
      expect(md).toContain('56/56 suites, 786/786 passed');
      expect(md).toContain('de479618...');
      expect(md).toContain(
        '[ota-rehearsal-summary](https://github.com/owner/repo/actions/runs/123/artifacts/101)'
      );
      expect(md).toContain(
        '[static-analysis-summary](https://github.com/owner/repo/actions/runs/123/artifacts/102)'
      );
      expect(md).toContain('https://github.com/owner/repo/actions/runs/123');
    });

    test('renders IMPORTANT banner with checklist blocks for Tier 3 PRs', () => {
      const md = renderVerificationSummaryMarkdown({
        commitSha: '1234567890abcdef',
        runUrl: 'https://github.com/owner/repo/actions/runs/456',
        checklistUrl:
          'https://github.com/owner/repo/blob/1234567890abcdef/docs/engineering/verification-checklist.md',
        jobResults: {
          staticAnalysis: 'success',
          test: 'success',
          nativeBuild: 'success',
        },
        staticSummary: {
          changed_files: ['src/media/photoExif.ts'],
          gates: { pr_gates: 'success', docs: 'success' },
        },
        nativeMeta: {
          native_changed: true,
          kotlin_tests: { suites: 3, total: 29, failures: 0, errors: 0, skipped: 0 },
        },
        releaseSummary: {
          success: true,
          signing_mode: 'debug-fallback',
          architectures: 'arm64-v8a',
          runtime_version: 'de4796180df7fa62dafb772c678ca0e547326a8d',
          apk_bytes: 156237824,
          mapping_txt_bytes: 91234567,
          mapping_txt_exists: true,
          seeds_txt_exists: true,
          configuration_txt_exists: true,
        },
        otaSummary: null,
        artifactLinks: [
          {
            id: 201,
            name: 'android-release-verify-metadata',
            url: 'https://github.com/owner/repo/actions/runs/456/artifacts/201',
          },
        ],
      });

      expect(md).toContain('> [!IMPORTANT]');
      expect(md).toContain('**実機確認が必要です（Tier 3）**');
      expect(md).toContain('ブロック A');
      expect(md).toContain(
        '[docs/engineering/verification-checklist.md](https://github.com/owner/repo/blob/1234567890abcdef/docs/engineering/verification-checklist.md)'
      );
      expect(md).toContain('debug-fallback');
      expect(md).toContain('OTA 非対象・APK 再ビルド要');
    });

    test('renders WARNING banner when static-analysis-summary is unavailable', () => {
      const md = renderVerificationSummaryMarkdown({
        commitSha: 'abcdef1234567890',
        jobResults: {
          staticAnalysis: 'failure',
          test: 'success',
          nativeBuild: 'success',
        },
        staticSummary: null,
      });

      expect(md).toContain('> [!WARNING]');
      expect(md).toContain('**未判定**');
      expect(md).toContain('手動確認要');
      expect(md).not.toContain('**Tier 1**');
    });

    test('renders explicit unavailable text instead of unlinked artifact names when metadata fetch fails', () => {
      const md = renderVerificationSummaryMarkdown({
        commitSha: 'abcdef1234567890',
        jobResults: {
          staticAnalysis: 'success',
          test: 'success',
          nativeBuild: 'success',
        },
        staticSummary: {
          changed_files: ['docs/index.md'],
          gates: { pr_gates: 'success', docs: 'success' },
        },
        artifactLinks: [],
        artifactsUnavailable: true,
        artifactsUnavailableReason: 'HTTP 403',
      });

      expect(md).toContain('- Artifacts: 取得不可（HTTP 403）');
      expect(md).not.toContain('`static-analysis-summary`');
    });
  });

  describe('fetchWorkflowArtifacts', () => {
    test('returns sorted artifact links across pagination', async () => {
      const page1 = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `z-artifact-${String(i).padStart(3, '0')}`,
        expired: false,
      }));
      const page2 = [
        { id: 501, name: 'a-first', expired: false },
        { id: 502, name: 'expired-one', expired: true },
      ];
      const mockFetch = (async (url: string) => {
        if (new URL(url).searchParams.get('page') === '1') {
          return new Response(JSON.stringify({ artifacts: page1 }), { status: 200 });
        }
        return new Response(JSON.stringify({ artifacts: page2 }), { status: 200 });
      }) as unknown as typeof fetch;

      const res = await fetchWorkflowArtifacts({
        token: 'fake-token',
        repository: 'tahosook/dining-memory-app',
        runId: 12345,
        fetchImpl: mockFetch,
      });

      expect(res.status).toBe('ok');
      expect(res.artifacts).toHaveLength(101);
      expect(res.artifacts[0]).toEqual({
        id: 501,
        name: 'a-first',
        url: 'https://github.com/tahosook/dining-memory-app/actions/runs/12345/artifacts/501',
      });
    });

    test('returns unavailable when API responds non-OK or parameters are missing', async () => {
      const missing = await fetchWorkflowArtifacts({
        token: '',
        repository: 'tahosook/dining-memory-app',
        runId: 12345,
      });
      expect(missing.status).toBe('unavailable');

      const mockFetch = (async () =>
        new Response('forbidden', { status: 403 })) as unknown as typeof fetch;
      const forbidden = await fetchWorkflowArtifacts({
        token: 'fake-token',
        repository: 'tahosook/dining-memory-app',
        runId: 12345,
        fetchImpl: mockFetch,
      });
      expect(forbidden).toEqual({ status: 'unavailable', artifacts: [], reason: 'HTTP 403' });
    });
  });

  describe('upsertStickyPrComment', () => {
    test('creates a new comment via POST when no sticky marker exists', async () => {
      const calls: Array<{ url: string; method: string; body?: string }> = [];
      const mockFetch = (async (url: string, init?: RequestInit) => {
        calls.push({
          url,
          method: init?.method || 'GET',
          body: init?.body as string | undefined,
        });
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ id: 999 }), { status: 201 });
        }
        return new Response(JSON.stringify([{ id: 1, body: 'unrelated comment' }]), {
          status: 200,
        });
      }) as unknown as typeof fetch;

      const res = await upsertStickyPrComment({
        token: 'fake-token',
        repository: 'tahosook/dining-memory-app',
        prNumber: 375,
        body: `${STICKY_MARKER}\nhello`,
        fetchImpl: mockFetch,
      });

      expect(res).toEqual({ action: 'created', id: 999 });
      expect(calls).toHaveLength(2);
      expect(calls[1].method).toBe('POST');
      expect(calls[1].url).toContain('/issues/375/comments');
    });

    test('updates existing sticky comment via PATCH across pagination without duplicating', async () => {
      const calls: Array<{ url: string; method: string }> = [];
      const page1 = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: 'other' }));
      const page2 = [{ id: 205, body: `${STICKY_MARKER}\nold body` }];

      const mockFetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method || 'GET' });
        if (init?.method === 'PATCH') {
          return new Response(JSON.stringify({ id: 205 }), { status: 200 });
        }
        if (new URL(url).searchParams.get('page') === '1') {
          return new Response(JSON.stringify(page1), { status: 200 });
        }
        return new Response(JSON.stringify(page2), { status: 200 });
      }) as unknown as typeof fetch;

      const res = await upsertStickyPrComment({
        token: 'fake-token',
        repository: 'tahosook/dining-memory-app',
        prNumber: 375,
        body: `${STICKY_MARKER}\nnew body`,
        fetchImpl: mockFetch,
      });

      expect(res).toEqual({ action: 'updated', id: 205 });
      expect(calls).toHaveLength(3);
      expect(calls[2].method).toBe('PATCH');
      expect(calls[2].url).toContain('/issues/comments/205');
    });
  });
});
