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
  // Exclude untracked or build-generated local artifacts under `android/` so clean CI
  // checkouts, `eas update`, and local Gradle builds compute identical fingerprints.
  // Model checksums remain covered by `android/app/build.gradle`.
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
};
