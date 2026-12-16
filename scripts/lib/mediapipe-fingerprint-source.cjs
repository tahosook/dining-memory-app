'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Canonical SHA-256 digests for the bundled MediaPipe models under
 * `android/app/src/main/assets/mediapipe/`. Must stay aligned with
 * `android/app/build.gradle` (`verifyReleaseMediaPipeModelAsset`) and
 * `scripts/ensure-mediapipe-model.sh`.
 */
const BUNDLED_MEDIAPIPE_MODELS = [
  {
    fileName: 'meal-input-assist.task',
    envVars: ['MEDIAPIPE_MODEL_SHA256'],
    defaultSha256: '3b3916614aae9e8d6ea85358b4b26aba024c54902b9257ae28338c80eadaa601',
  },
  {
    fileName: 'universal_dining_23class.task',
    envVars: ['MEDIAPIPE_UNIVERSAL_MODEL_SHA256', 'MEDIAPIPE_UNIVERSAL_23CLASS_MODEL_SHA256'],
    defaultSha256: '37fb1f5a8580ef53cdcd813495c9fccee383145076ded003abed5373a0092df2',
  },
  {
    fileName: 'personal_main_dish.task',
    envVars: ['MEDIAPIPE_PERSONAL_MAIN_MODEL_SHA256'],
    defaultSha256: '2559d4cf62558ac7e736ea7c261382038eec5b0547bed7911c9b92ea4ee11bf9',
  },
  {
    fileName: 'personal_side_dish.task',
    envVars: ['MEDIAPIPE_PERSONAL_SIDE_MODEL_SHA256'],
    defaultSha256: '703b45489b434634b48a5b2358f880876c4db791a90258e5781c977a8d34967b',
  },
];

function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(65536);
  const fd = fs.openSync(filePath, 'r');
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function resolveExpectedSha256(model, env) {
  for (const key of model.envVars) {
    const value = env && env[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().toLowerCase();
    }
  }
  return model.defaultSha256;
}

/**
 * Build deterministic fingerprint `extraSources` representing bundled MediaPipe `.task` assets.
 * - When a `.task` file exists on disk under `android/app/src/main/assets/mediapipe`, its actual
 *   SHA-256 is hashed so replacing or corrupting a local model changes the fingerprint.
 * - When gitignored `.task` files are absent locally (clean CI / `eas update`), falls back to the
 *   pinned release SHA-256 that release builds enforce, keeping CI and local hashes identical.
 *
 * @param {string} projectRoot
 * @param {NodeJS.ProcessEnv} [env]
 */
function buildMediaPipeModelFingerprintSources(projectRoot, env = process.env) {
  const assetsDir = path.join(projectRoot, 'android', 'app', 'src', 'main', 'assets', 'mediapipe');
  const knownFileNames = new Set(BUNDLED_MEDIAPIPE_MODELS.map(model => model.fileName));
  const entries = [];

  for (const model of BUNDLED_MEDIAPIPE_MODELS) {
    const filePath = path.join(assetsDir, model.fileName);
    const hasLocalFile = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    const sha256 = hasLocalFile ? computeFileSha256(filePath) : resolveExpectedSha256(model, env);
    entries.push({ fileName: model.fileName, sha256 });
  }

  if (fs.existsSync(assetsDir) && fs.statSync(assetsDir).isDirectory()) {
    const extraTaskFiles = fs
      .readdirSync(assetsDir, { withFileTypes: true })
      .filter(
        entry => entry.isFile() && entry.name.endsWith('.task') && !knownFileNames.has(entry.name)
      )
      .map(entry => entry.name)
      .sort();

    for (const fileName of extraTaskFiles) {
      entries.push({
        fileName,
        sha256: computeFileSha256(path.join(assetsDir, fileName)),
      });
    }
  }

  return [
    {
      type: 'contents',
      id: 'mediapipe-bundled-models-sha256',
      contents: JSON.stringify(entries),
      reasons: ['mediapipe-bundled-models'],
    },
  ];
}

module.exports = {
  BUNDLED_MEDIAPIPE_MODELS,
  buildMediaPipeModelFingerprintSources,
  computeFileSha256,
};
