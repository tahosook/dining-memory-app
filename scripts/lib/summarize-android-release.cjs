#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function parseBuildInfo(text) {
  const info = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('git_status:')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    info[key] = value;
  }
  return info;
}

function getFileSizeOrNull(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const stat = fs.statSync(filePath);
  return stat.isFile() ? stat.size : null;
}

function buildReleaseSummary({ artifactDir, signingMode = 'debug-fallback' }) {
  const resolvedDir = path.resolve(artifactDir);
  const buildInfoPath = path.join(resolvedDir, 'build-info.txt');
  const outputMetaPath = path.join(resolvedDir, 'output-metadata.json');
  const shaPath = path.join(resolvedDir, 'app-release.apk.sha256');
  const apkPath = path.join(resolvedDir, 'app-release.apk');
  const mappingDir = path.join(resolvedDir, 'mapping');
  const mappingTxtPath = path.join(mappingDir, 'mapping.txt');
  const seedsTxtPath = path.join(mappingDir, 'seeds.txt');
  const configTxtPath = path.join(mappingDir, 'configuration.txt');

  const buildInfo = fs.existsSync(buildInfoPath)
    ? parseBuildInfo(fs.readFileSync(buildInfoPath, 'utf8'))
    : {};

  let versionName = null;
  let versionCode = null;
  if (fs.existsSync(outputMetaPath)) {
    const meta = JSON.parse(fs.readFileSync(outputMetaPath, 'utf8'));
    const elem = Array.isArray(meta.elements) ? meta.elements[0] : null;
    if (elem) {
      versionName = typeof elem.versionName === 'string' ? elem.versionName : null;
      versionCode = typeof elem.versionCode === 'number' ? elem.versionCode : null;
    }
  }

  let apkSha256 = null;
  if (fs.existsSync(shaPath)) {
    const firstToken = fs.readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0];
    apkSha256 = firstToken || null;
  }

  const apkBytes = getFileSizeOrNull(apkPath);
  const mappingTxtBytes = getFileSizeOrNull(mappingTxtPath);
  const seedsTxtBytes = getFileSizeOrNull(seedsTxtPath);
  const configTxtBytes = getFileSizeOrNull(configTxtPath);

  const mappingTxtExists = mappingTxtBytes !== null && mappingTxtBytes > 0;
  const seedsTxtExists = seedsTxtBytes !== null;
  const configTxtExists = configTxtBytes !== null;

  const success = Boolean(
    apkBytes !== null &&
      apkBytes > 0 &&
      mappingTxtExists &&
      seedsTxtExists &&
      configTxtExists &&
      buildInfo.runtime_version
  );

  return {
    success,
    signing_mode: signingMode,
    architectures: buildInfo.build_architectures || null,
    version_name: versionName,
    version_code: versionCode,
    runtime_version: buildInfo.runtime_version || null,
    apk_bytes: apkBytes,
    apk_sha256: apkSha256,
    mapping_txt_bytes: mappingTxtBytes,
    mapping_txt_exists: mappingTxtExists,
    seeds_txt_exists: seedsTxtExists,
    configuration_txt_exists: configTxtExists,
  };
}

function formatSummaryMarkdown(summary) {
  const mb = bytes => (bytes != null ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : 'N/A');
  const shortFp = summary.runtime_version
    ? `\`${summary.runtime_version.slice(0, 8)}...\``
    : 'N/A';
  const shortSha = summary.apk_sha256 ? `\`${summary.apk_sha256.slice(0, 12)}...\`` : 'N/A';

  return [
    '### Android Release Build Verification (debug-signing fallback)',
    '',
    `- 判定: **${summary.success ? 'PASS' : 'FAIL'}**`,
    `- 署名モード: \`${summary.signing_mode}\`（本番 Keystore 未使用）`,
    `- ABI: \`${summary.architectures || 'N/A'}\` / バージョン: \`${summary.version_name || 'N/A'}\` (code: \`${summary.version_code ?? 'N/A'}\`)`,
    `- Runtime Version (fingerprint): ${shortFp}`,
    `- APK サイズ: ${mb(summary.apk_bytes)} / SHA-256: ${shortSha}`,
    `- R8 Mapping (\`mapping.txt\`): ${summary.mapping_txt_exists ? `${mb(summary.mapping_txt_bytes)}` : '欠落'} / \`seeds.txt\`: \`${summary.seeds_txt_exists}\` / \`configuration.txt\`: \`${summary.configuration_txt_exists}\``,
  ].join('\n');
}

function parseCliArgs(argv) {
  let artifactDir = '';
  let summaryJsonPath = '';
  let signingMode = 'debug-fallback';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--artifact-dir' && argv[i + 1]) {
      artifactDir = argv[i + 1];
      i += 1;
    } else if (arg === '--summary-json' && argv[i + 1]) {
      summaryJsonPath = argv[i + 1];
      i += 1;
    } else if (arg === '--signing-mode' && argv[i + 1]) {
      signingMode = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!artifactDir) {
    throw new Error('--artifact-dir <dir> is required');
  }

  return {
    artifactDir,
    summaryJsonPath: summaryJsonPath || path.join(artifactDir, 'release-verify-summary.json'),
    signingMode,
  };
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const summary = buildReleaseSummary({
    artifactDir: options.artifactDir,
    signingMode: options.signingMode,
  });

  const json = JSON.stringify(summary, null, 2);
  fs.mkdirSync(path.dirname(path.resolve(options.summaryJsonPath)), { recursive: true });
  fs.writeFileSync(options.summaryJsonPath, json + '\n', 'utf8');

  console.log('--- Android Release Verification Summary ---');
  console.log(json);

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    fs.appendFileSync(stepSummaryPath, formatSummaryMarkdown(summary) + '\n');
  }

  if (!summary.success) {
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  parseBuildInfo,
  buildReleaseSummary,
  formatSummaryMarkdown,
};
