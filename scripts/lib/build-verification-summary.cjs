#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STICKY_MARKER = '<!-- dining-memory-verification-summary -->';
const CHECKLIST_PATH = 'docs/engineering/verification-checklist.md';

const TIER3_BLOCK_RULES = [
  {
    block: 'A',
    label: 'カメラ・撮影・保存・権限・共有',
    patterns: [
      /^src\/hooks\/cameraCapture\//,
      /^src\/components\/screens\/camera\//,
      /^src\/screens\/CameraScreen\//,
      /^src\/media\//,
      /^src\/utils\/mealPhotoRotation\.ts$/,
      /^android\/app\/src\/main\/java\/com\/tahosook\/diningmemory\/MealShare/,
    ],
  },
  {
    block: 'B',
    label: 'MediaPipe オンデバイス実推論・モデル',
    patterns: [
      /^android\/app\/src\/main\/java\/com\/tahosook\/diningmemory\/MediaPipeMealInputAssist/,
      /^android\/app\/src\/main\/assets\/mediapipe\//,
      /^src\/ai\/mealInputAssist\/mediapipeStaticImageProvider\.ts$/,
      /^src\/ai\/mealInputAssist\/modelConfig\.ts$/,
      /^src\/ai\/mealInputAssist\/installer\//,
    ],
  },
  {
    block: 'C',
    label: '署名済み Release APK・Gradle ビルド設定',
    patterns: [
      /^android\/app\/build\.gradle$/,
      /^android\/gradle\.properties$/,
      /^scripts\/build-android-release\.sh$/,
    ],
  },
  {
    block: 'D',
    label: 'EAS Update (OTA) 実配信・適用',
    patterns: [
      /^android\/app\/src\/main\/res\/values\/strings\.xml$/,
      /^android\/app\/src\/main\/AndroidManifest\.xml$/,
      /^src\/hooks\/settings\/useSettingsOtaUpdate\.ts$/,
    ],
  },
];

const TIER2_PATTERNS = [
  /^android\//,
  /^app\.json$/,
  /^app\.config\./,
  /^fingerprint\.config\./,
  /^\.fingerprintignore$/,
  /^babel\.config\./,
  /^metro\.config\./,
  /^eas\.json$/,
  /^scripts\/lib\/mediapipe-fingerprint-source\.cjs$/,
];

const TIER0_PATTERNS = [
  /^docs\//,
  /\.md$/,
  /^tests\//,
  /^scripts\//,
  /^\.github\//,
  /^\.rgignore$/,
];

function classifyVerificationTier({ changedFiles = [], nativeChanged = false }) {
  const files = changedFiles.map(f => String(f || '').trim()).filter(Boolean);
  const blocks = new Set();
  const blockLabels = [];

  for (const rule of TIER3_BLOCK_RULES) {
    if (files.some(file => rule.patterns.some(pattern => pattern.test(file)))) {
      blocks.add(rule.block);
      blockLabels.push(`ブロック ${rule.block}（${rule.label}）`);
    }
  }

  if (blocks.size > 0) {
    return {
      tier: 'Tier 3',
      deviceCheckRequired: true,
      blocks: Array.from(blocks).sort(),
      blockLabels,
      reason: 'カメラ・MediaPipe・Release ビルド設定・OTA 設定のいずれかに変更あり',
    };
  }

  const hasTier2Path = files.some(file => TIER2_PATTERNS.some(pattern => pattern.test(file)));
  if (nativeChanged || hasTier2Path) {
    return {
      tier: 'Tier 2',
      deviceCheckRequired: true,
      blocks: ['A', 'B', 'C'],
      blockLabels: ['変更対象ネイティブ境界に応じたブロック A〜C の該当項目'],
      reason: nativeChanged
        ? 'ネイティブ影響ファイルまたはネイティブ依存の変更を検出'
        : 'ネイティブ／ビルド構成ファイルの変更を検出',
    };
  }

  const isTier0Only =
    files.length > 0 && files.every(file => TIER0_PATTERNS.some(pattern => pattern.test(file)));
  if (isTier0Only) {
    return {
      tier: 'Tier 0',
      deviceCheckRequired: false,
      blocks: [],
      blockLabels: [],
      reason: 'ドキュメント・テスト・スクリプト・CI 設定のみの変更',
    };
  }

  return {
    tier: 'Tier 1',
    deviceCheckRequired: false,
    blocks: [],
    blockLabels: [],
    reason: '日常の JS/TS・UI・純粋 JS 依存のみの変更（機械検証で代替）',
  };
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function parseJestResults(jestJson) {
  if (!jestJson || typeof jestJson !== 'object') {
    return null;
  }
  return {
    totalSuites: Number(jestJson.numTotalTestSuites ?? 0),
    passedSuites: Number(jestJson.numPassedTestSuites ?? 0),
    failedSuites: Number(jestJson.numFailedTestSuites ?? 0),
    totalTests: Number(jestJson.numTotalTests ?? 0),
    passedTests: Number(jestJson.numPassedTests ?? 0),
    failedTests: Number(jestJson.numFailedTests ?? 0),
    success: Boolean(jestJson.success),
  };
}

function parsePythonTestLog(text) {
  if (!text || typeof text !== 'string') {
    return null;
  }
  const ranMatch = text.match(/Ran\s+(\d+)\s+tests?\s+in\s+[\d.]+s/);
  if (!ranMatch) {
    return null;
  }
  const skippedMatch = text.match(/skipped=(\d+)/);
  const failedMatch = text.match(/failures=(\d+)/);
  const errorMatch = text.match(/errors=(\d+)/);
  const ok = /\nOK(?:\s*\([^)]*\))?\s*$/m.test(text) || /^OK(?:\s*\([^)]*\))?\s*$/m.test(text);
  return {
    ran: Number(ranMatch[1]),
    ok,
    skipped: skippedMatch ? Number(skippedMatch[1]) : 0,
    failures: failedMatch ? Number(failedMatch[1]) : 0,
    errors: errorMatch ? Number(errorMatch[1]) : 0,
  };
}

function parseKotlinJunitDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return null;
  }
  const files = fs
    .readdirSync(dirPath)
    .filter(f => f.endsWith('.xml'))
    .sort();
  if (files.length === 0) {
    return null;
  }

  let total = 0;
  let failures = 0;
  let errors = 0;
  let skipped = 0;
  let suites = 0;

  for (const file of files) {
    const xml = fs.readFileSync(path.join(dirPath, file), 'utf8');
    const tagMatch = xml.match(/<testsuite\b[^>]*>/);
    if (!tagMatch) {
      continue;
    }
    const tag = tagMatch[0];
    const readAttr = name => {
      const m = tag.match(new RegExp(`${name}="([^"]*)"`));
      return m ? Number(m[1]) : 0;
    };
    suites += 1;
    total += readAttr('tests');
    failures += readAttr('failures');
    errors += readAttr('errors');
    skipped += readAttr('skipped');
  }

  if (suites === 0) {
    return null;
  }

  return { suites, total, failures, errors, skipped };
}

function formatOutcome(outcome) {
  switch (outcome) {
    case 'success':
      return '✅ Pass';
    case 'failure':
      return '❌ Fail';
    case 'cancelled':
      return '⚪ Cancelled';
    case 'warning':
      return '⚠️ Warning';
    case 'skipped':
      return '⏭️ Skipped';
    default:
      return '— N/A';
  }
}

function formatBytesMiB(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) {
    return 'N/A';
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatBytesKiB(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) {
    return 'N/A';
  }
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function renderVerificationSummaryMarkdown({
  commitSha = '',
  runUrl = '',
  checklistUrl = '',
  jobResults = {},
  staticSummary = null,
  testSummary = null,
  nativeMeta = null,
  releaseSummary = null,
  otaSummary = null,
  artifactLinks = null,
  artifactsUnavailable = false,
  artifactsUnavailableReason = '',
}) {
  const hasStaticSummary = Boolean(staticSummary && Array.isArray(staticSummary.changed_files));
  const changedFiles = hasStaticSummary ? staticSummary.changed_files : [];
  const nativeChanged = Boolean(nativeMeta?.native_changed);
  const tierInfo = hasStaticSummary
    ? classifyVerificationTier({ changedFiles, nativeChanged })
    : {
        tier: '未判定',
        deviceCheckRequired: false,
        indeterminate: true,
        blocks: [],
        blockLabels: [],
        reason: 'static-analysis-summary が未取得のため自動分類できませんでした',
      };

  const shortSha = commitSha ? `\`${commitSha.slice(0, 7)}\`` : 'N/A';
  const checklistLink = checklistUrl ? `[${CHECKLIST_PATH}](${checklistUrl})` : `\`${CHECKLIST_PATH}\``;
  const lines = [STICKY_MARKER, '## Verification Summary', ''];

  if (tierInfo.deviceCheckRequired) {
    lines.push(
      '> [!IMPORTANT]',
      `> **実機確認が必要です（${tierInfo.tier}）** — ${tierInfo.reason}。`,
      `> ${checklistLink} の以下を実施し、非機密フォーマットで証跡を記録してください: ${tierInfo.blockLabels.join(' / ')}。`,
      ''
    );
  } else if (tierInfo.indeterminate) {
    lines.push(
      '> [!WARNING]',
      `> **検証区分を自動判定できませんでした** — ${tierInfo.reason}。`,
      `> 差分内容に応じて ${checklistLink} で実機確認要否（Tier 0〜3）を手動確認してください。`,
      ''
    );
  }

  const deviceCheckLabel = tierInfo.deviceCheckRequired
    ? `必須（${tierInfo.blockLabels.join(' / ')}）`
    : tierInfo.indeterminate
      ? `手動確認要（${checklistLink} 参照）`
      : tierInfo.tier === 'Tier 0'
        ? '不要（機械検証で代替）'
        : '原則不要（機械検証＋OTA Dry-Run で代替）';

  lines.push(
    `- **検証区分**: **${tierInfo.tier}**（${tierInfo.reason}）`,
    `- **実機確認要否**: ${deviceCheckLabel}`,
    `- **対象コミット**: ${shortSha}`,
    ''
  );

  // 1. Gates & Jobs table
  const gates = staticSummary?.gates || {};
  lines.push(
    '### ゲート結果',
    '| 区分 | 結果 |',
    '| :--- | :--- |',
    `| Job: \`static-analysis\` | ${formatOutcome(jobResults.staticAnalysis)} |`,
    `| Job: \`test\` | ${formatOutcome(jobResults.test)} |`,
    `| Job: \`native-build\` | ${formatOutcome(jobResults.nativeBuild)} |`,
    `| \`verify:pr-gates\` | ${formatOutcome(gates.pr_gates)} |`,
    `| \`check:docs\` | ${formatOutcome(gates.docs)} |`,
    `| \`check:react-versions\` / \`check:deps\` | ${formatOutcome(gates.react_versions)} / ${formatOutcome(gates.deps)} |`,
    `| \`type-check\` / \`lint\` / \`format:check\` | ${formatOutcome(gates.type_check)} / ${formatOutcome(gates.lint)} / ${formatOutcome(gates.format)} |`,
    `| \`check:expo-doctor\` (non-blocking) | ${formatOutcome(gates.expo_doctor)} |`,
    ''
  );

  // 2. Test counts
  const jestLine = testSummary?.jest
    ? `${testSummary.jest.passedSuites}/${testSummary.jest.totalSuites} suites, ${testSummary.jest.passedTests}/${testSummary.jest.totalTests} passed${testSummary.jest.failedTests > 0 ? ` (failed: ${testSummary.jest.failedTests})` : ''}`
    : testSummary?.docs_only
      ? '⏭️ Skipped (docs-only)'
      : '— N/A';

  const pythonLine = testSummary?.python
    ? `${testSummary.python.ok ? '✅' : '❌'} ${testSummary.python.ran} tests (skipped: ${testSummary.python.skipped}, failures: ${testSummary.python.failures}, errors: ${testSummary.python.errors})`
    : testSummary?.docs_only
      ? '⏭️ Skipped (docs-only)'
      : '⏭️ Skipped / N/A';

  const kotlinStats = nativeMeta?.kotlin_tests;
  const kotlinLine = kotlinStats
    ? `${kotlinStats.failures === 0 && kotlinStats.errors === 0 ? '✅' : '❌'} ${kotlinStats.suites} suites, ${kotlinStats.total} tests (skipped: ${kotlinStats.skipped}, failures: ${kotlinStats.failures}, errors: ${kotlinStats.errors})`
    : nativeMeta?.kotlin_outcome
      ? formatOutcome(nativeMeta.kotlin_outcome)
      : '⏭️ Skipped';

  lines.push(
    '### テスト件数',
    '| スイート | 結果 |',
    '| :--- | :--- |',
    `| Jest | ${jestLine} |`,
    `| Python (\`test:python:fast\`) | ${pythonLine} |`,
    `| Android Kotlin (\`test:android\`) | ${kotlinLine} |`,
    ''
  );

  // 3. Release verification
  lines.push('### Android Release 検証（debug 署名フォールバック）');
  if (releaseSummary) {
    const fp = releaseSummary.runtime_version
      ? `\`${String(releaseSummary.runtime_version).slice(0, 8)}...\``
      : 'N/A';
    lines.push(
      `- 判定: **${releaseSummary.success ? '✅ PASS' : '❌ FAIL'}**（署名モード: \`${releaseSummary.signing_mode}\`・ABI: \`${releaseSummary.architectures || 'N/A'}\`）`,
      `- Runtime Version: ${fp} / APK: ${formatBytesMiB(releaseSummary.apk_bytes)} / \`mapping.txt\`: ${releaseSummary.mapping_txt_exists ? formatBytesMiB(releaseSummary.mapping_txt_bytes) : '欠落'} / \`seeds.txt\`: \`${releaseSummary.seeds_txt_exists}\` / \`configuration.txt\`: \`${releaseSummary.configuration_txt_exists}\``
    );
  } else {
    const outcome = nativeMeta?.release_build_outcome;
    lines.push(`- 状態: ${formatOutcome(outcome || 'skipped')}（Release 検証対象外）`);
  }
  lines.push('');

  // 4. OTA rehearsal
  lines.push('### OTA リハーサル（Stage 1 Dry-Run）');
  if (otaSummary) {
    const fp = otaSummary.head_fingerprint
      ? `\`${String(otaSummary.head_fingerprint).slice(0, 8)}...\``
      : 'N/A';
    lines.push(
      `- 配信適格性: **${otaSummary.eligible ? '✅ 可 (eligible)' : '❌ 不可 (blocked)'}**（\`${otaSummary.stage}\` / \`${otaSummary.reason}\`）`,
      `- Fingerprint: ${fp}（base 不変: \`${otaSummary.fingerprint_unchanged}\`） / Hermes Bundle: ${formatBytesKiB(otaSummary.bundle_bytes)} / アセット: \`${otaSummary.asset_count ?? 'N/A'}\` 件`
    );
  } else if (nativeChanged) {
    lines.push('- 状態: ⏭️ スキップ（OTA 非対象・APK 再ビルド要）');
  } else {
    lines.push(`- 状態: ${formatOutcome(nativeMeta?.ota_rehearsal_outcome || 'skipped')}`);
  }
  lines.push('');

  // 5. Artifacts & Run link
  lines.push('### Artifacts / 実行ログ');
  if (runUrl) {
    lines.push(`- Workflow Run: [Actions 実行ページ](${runUrl})`);
  }
  const validArtifactLinks = Array.isArray(artifactLinks)
    ? artifactLinks
        .filter(
          a =>
            a &&
            typeof a.name === 'string' &&
            a.name.trim() !== '' &&
            typeof a.url === 'string' &&
            a.url.trim() !== ''
        )
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  if (validArtifactLinks.length > 0) {
    lines.push(
      `- Artifacts: ${validArtifactLinks.map(a => `[${a.name}](${a.url})`).join(', ')}`
    );
  } else if (artifactsUnavailable) {
    const suffix = artifactsUnavailableReason ? `（${artifactsUnavailableReason}）` : '';
    lines.push(`- Artifacts: 取得不可${suffix}`);
  } else {
    lines.push('- Artifacts: なし');
  }
  lines.push(
    '',
    '_※ このコメントは CI により自動更新されます。写真・メモ・位置情報・生 AI 出力・API キー等の機微情報は含まれません。_'
  );

  return lines.join('\n') + '\n';
}

async function fetchWorkflowArtifacts({
  token,
  repository,
  runId,
  serverUrl = 'https://github.com',
  apiBaseUrl = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
}) {
  if (!token || !repository || !runId) {
    return { status: 'unavailable', artifacts: [], reason: 'metadata 取得パラメータ不足' };
  }
  const [owner, repo] = repository.split('/');
  if (!owner || !repo) {
    return { status: 'unavailable', artifacts: [], reason: 'repository 形式不正' };
  }

  const normalizedServer = serverUrl.replace(/\/+$/, '');
  const normalizedApiBase = apiBaseUrl.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'dining-memory-ci-summary',
  };

  const artifacts = [];
  let page = 1;
  try {
    while (true) {
      const url = `${normalizedApiBase}/repos/${owner}/${repo}/actions/runs/${runId}/artifacts?per_page=100&page=${page}`;
      const res = await fetchImpl(url, { method: 'GET', headers });
      if (!res.ok) {
        return {
          status: 'unavailable',
          artifacts: [],
          reason: `HTTP ${res.status}`,
        };
      }
      const data = await res.json();
      const batch = Array.isArray(data?.artifacts) ? data.artifacts : null;
      if (!batch) {
        return { status: 'unavailable', artifacts: [], reason: 'レスポンス形式不正' };
      }
      for (const item of batch) {
        if (!item || item.expired || !item.id || !item.name) {
          continue;
        }
        artifacts.push({
          id: Number(item.id),
          name: String(item.name),
          url: `${normalizedServer}/${owner}/${repo}/actions/runs/${runId}/artifacts/${item.id}`,
        });
      }
      if (batch.length < 100) {
        break;
      }
      page += 1;
    }
  } catch {
    return { status: 'unavailable', artifacts: [], reason: 'API 通信失敗' };
  }

  artifacts.sort((a, b) => a.name.localeCompare(b.name));
  return { status: 'ok', artifacts, reason: '' };
}

async function upsertStickyPrComment({
  token,
  repository,
  prNumber,
  body,
  fetchImpl = globalThis.fetch,
}) {
  if (!token || !repository || !prNumber) {
    throw new Error('token, repository, and prNumber are required for sticky PR comment');
  }
  const [owner, repo] = repository.split('/');
  if (!owner || !repo) {
    throw new Error(`Invalid repository format: ${repository}`);
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'dining-memory-ci-summary',
  };

  let existingCommentId = null;
  let page = 1;
  while (existingCommentId === null) {
    const listUrl = `https://api.github.com/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`;
    const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
    if (!listRes.ok) {
      throw new Error(`Failed to list PR comments (HTTP ${listRes.status}): ${await listRes.text()}`);
    }
    const comments = await listRes.json();
    if (!Array.isArray(comments) || comments.length === 0) {
      break;
    }
    const found = comments.find(
      c => c && typeof c.body === 'string' && c.body.includes(STICKY_MARKER)
    );
    if (found && found.id) {
      existingCommentId = found.id;
      break;
    }
    if (comments.length < 100) {
      break;
    }
    page += 1;
  }

  if (existingCommentId !== null) {
    const updateUrl = `https://api.github.com/repos/${owner}/${repo}/issues/comments/${existingCommentId}`;
    const updateRes = await fetchImpl(updateUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body }),
    });
    if (!updateRes.ok) {
      throw new Error(
        `Failed to update sticky PR comment (HTTP ${updateRes.status}): ${await updateRes.text()}`
      );
    }
    return { action: 'updated', id: existingCommentId };
  }

  const createUrl = `https://api.github.com/repos/${owner}/${repo}/issues/${prNumber}/comments`;
  const createRes = await fetchImpl(createUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body }),
  });
  if (!createRes.ok) {
    throw new Error(
      `Failed to create sticky PR comment (HTTP ${createRes.status}): ${await createRes.text()}`
    );
  }
  const created = await createRes.json();
  return { action: 'created', id: created && created.id ? created.id : null };
}

function collectAvailableArtifacts(artifactsRoot) {
  if (!artifactsRoot || !fs.existsSync(artifactsRoot)) {
    return [];
  }
  return fs
    .readdirSync(artifactsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
}

function parseCliArgs(argv) {
  const opts = {
    artifactsDir: '',
    outputPath: '',
    postComment: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--artifacts-dir' && argv[i + 1]) {
      opts.artifactsDir = argv[i + 1];
      i += 1;
    } else if (arg === '--output' && argv[i + 1]) {
      opts.outputPath = argv[i + 1];
      i += 1;
    } else if (arg === '--post-comment') {
      opts.postComment = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const artifactsDir = opts.artifactsDir ? path.resolve(opts.artifactsDir) : '';

  const staticSummary = readJsonIfExists(
    artifactsDir ? path.join(artifactsDir, 'static-analysis-summary', 'static-analysis-summary.json') : ''
  );
  const testSummary = readJsonIfExists(
    artifactsDir ? path.join(artifactsDir, 'test-summary', 'test-summary.json') : ''
  );
  const nativeMeta = readJsonIfExists(
    artifactsDir ? path.join(artifactsDir, 'native-build-meta', 'native-build-meta.json') : ''
  );
  const releaseSummary = readJsonIfExists(
    artifactsDir
      ? path.join(artifactsDir, 'android-release-verify-metadata', 'release-verify-summary.json')
      : ''
  );
  const otaSummary = readJsonIfExists(
    artifactsDir ? path.join(artifactsDir, 'ota-rehearsal-summary', 'ota-rehearsal-summary.json') : ''
  );

  const availableArtifacts = collectAvailableArtifacts(artifactsDir);
  const commitSha = process.env.COMMIT_SHA || '';
  const serverUrl = (process.env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '');
  const apiBaseUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const repository = process.env.GITHUB_REPOSITORY || '';
  const token = process.env.GH_TOKEN || '';
  const runId = process.env.GITHUB_RUN_ID || '';
  const checklistUrl =
    repository && commitSha ? `${serverUrl}/${repository}/blob/${commitSha}/${CHECKLIST_PATH}` : '';

  const artifactResult = await fetchWorkflowArtifacts({
    token,
    repository,
    runId,
    serverUrl,
    apiBaseUrl,
  });
  const artifactsUnavailable =
    artifactResult.status !== 'ok' ||
    (artifactResult.artifacts.length === 0 && availableArtifacts.length > 0);
  const artifactsUnavailableReason =
    artifactResult.status !== 'ok'
      ? artifactResult.reason
      : availableArtifacts.length > 0 && artifactResult.artifacts.length === 0
        ? 'API 応答に artifact metadata なし'
        : '';

  const markdown = renderVerificationSummaryMarkdown({
    commitSha,
    runUrl: process.env.RUN_URL || '',
    checklistUrl,
    jobResults: {
      staticAnalysis: process.env.STATIC_ANALYSIS_RESULT || '',
      test: process.env.TEST_RESULT || '',
      nativeBuild: process.env.NATIVE_BUILD_RESULT || '',
    },
    staticSummary,
    testSummary,
    nativeMeta,
    releaseSummary,
    otaSummary,
    artifactLinks: artifactResult.artifacts,
    artifactsUnavailable,
    artifactsUnavailableReason,
  });

  if (opts.outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outputPath)), { recursive: true });
    fs.writeFileSync(opts.outputPath, markdown, 'utf8');
  }

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    fs.appendFileSync(stepSummaryPath, markdown + '\n');
  }

  if (opts.postComment) {
    const result = await upsertStickyPrComment({
      token: process.env.GH_TOKEN || '',
      repository: process.env.GITHUB_REPOSITORY || '',
      prNumber: process.env.PR_NUMBER || '',
      body: markdown,
    });
    console.log(`Sticky PR verification comment ${result.action} (id: ${result.id ?? 'unknown'}).`);
  } else {
    console.log('Step Summary updated (sticky PR comment skipped).');
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = {
  STICKY_MARKER,
  classifyVerificationTier,
  parseJestResults,
  parsePythonTestLog,
  parseKotlinJunitDir,
  fetchWorkflowArtifacts,
  renderVerificationSummaryMarkdown,
  upsertStickyPrComment,
};
