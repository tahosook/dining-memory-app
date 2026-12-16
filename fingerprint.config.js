const {
  buildMediaPipeModelFingerprintSources,
} = require('./scripts/lib/mediapipe-fingerprint-source.cjs');

/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  // Keep `balanced` preset skips while excluding volatile build-time `extra` metadata
  // (`commitHash` and `buildDate` injected by `app.config.js`) and `package.json` scripts.
  sourceSkips: [
    'ExpoConfigVersions',
    'ExpoConfigRuntimeVersionIfString',
    'ExpoConfigExtraSection',
    'PackageJsonScriptsAll',
    'EasJson',
    'Easignore',
    'AutolinkingConfigPaths',
  ],
  // Exclude raw untracked/generated artifacts under `android/` so missing gitignored `.task` files
  // on clean CI checkouts do not diverge from local builds; MediaPipe `.task` contents are tracked
  // deterministically via `extraSources` (`mediapipe-bundled-models-sha256`) below.
  ignorePaths: [
    'android/local.properties',
    'android/.kotlin/**/*',
    'android/app/src/main/assets/ggml-hexagon/**/*',
    'android/app/src/main/assets/mediapipe/*.task',
    'android/app/src/main/java/inline/**/*',
    'android/**/*.jsbundle',
    'android/**/*.iml',
    'android/**/*.hprof',
  ],
  extraSources: buildMediaPipeModelFingerprintSources(__dirname, process.env),
};
