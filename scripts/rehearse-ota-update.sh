#!/usr/bin/env bash
set -euo pipefail

# -----------------------------------------------------------------------------
# rehearse-ota-update.sh
#
# Stage 1 OTA (EAS Update) Dry-Run rehearsal:
# 1. Runs verify-ota-compatibility.sh (clean tree, runtimeVersion alignment,
#    expected fingerprint match if supplied, native change blocking).
# 2. Compares Android runtimeVersion fingerprint between --base (detached temp
#    worktree) and HEAD to prove pure JS/TS changes do not alter fingerprint.
# 3. Exports a production-equivalent Android Metro/Hermes bundle into a temp
#    directory (`npx expo export --platform android`) and verifies metadata.json,
#    bundle size, and exported asset integrity.
# 4. Outputs a non-sensitive JSON summary (stdout and optional --summary-json)
#    and cleans up all temporary directories / worktrees on exit.
#
# Zero EAS account login, zero MAU consumption, zero production channel impact.
# -----------------------------------------------------------------------------

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="${ROOT_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
VERIFY_OTA_SCRIPT="${VERIFY_OTA_SCRIPT:-$SCRIPT_DIR/verify-ota-compatibility.sh}"
RESOLVE_FINGERPRINT_SCRIPT="${RESOLVE_FINGERPRINT_SCRIPT:-$SCRIPT_DIR/lib/resolve-android-fingerprint.cjs}"
ALLOW_DIRTY=false
BASE_REF="${OTA_BASE_REF:-}"
EXPECTED_FINGERPRINT="${OTA_EXPECTED_FINGERPRINT:-}"
SUMMARY_JSON_PATH=""
SKIP_EXPORT=false
SKIP_BASE_FINGERPRINT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --allow-dirty)
      ALLOW_DIRTY=true
      shift
      ;;
    --base)
      if [[ $# -lt 2 ]]; then
        echo "error: --base requires a git ref argument" >&2
        exit 1
      fi
      BASE_REF="$2"
      shift 2
      ;;
    --expected-fingerprint)
      if [[ $# -lt 2 ]]; then
        echo "error: --expected-fingerprint requires a hash argument" >&2
        exit 1
      fi
      EXPECTED_FINGERPRINT="$2"
      shift 2
      ;;
    --summary-json)
      if [[ $# -lt 2 ]]; then
        echo "error: --summary-json requires a file path argument" >&2
        exit 1
      fi
      SUMMARY_JSON_PATH="$2"
      shift 2
      ;;
    --skip-export)
      SKIP_EXPORT=true
      shift
      ;;
    --skip-base-fingerprint)
      SKIP_BASE_FINGERPRINT=true
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--base <git-ref>] [--expected-fingerprint <hash>] [--summary-json <path>] [--allow-dirty] [--skip-export] [--skip-base-fingerprint]"
      echo "Runs an offline Stage 1 OTA (EAS Update) dry-run rehearsal without publishing."
      exit 0
      ;;
    *)
      if [[ -z "$BASE_REF" ]]; then
        BASE_REF="$1"
      else
        echo "error: unknown argument: $1" >&2
        exit 1
      fi
      shift
      ;;
  esac
done

# Resolve default base ref identically to verify-ota-compatibility.sh
if [[ -z "$BASE_REF" ]]; then
  if git -C "$ROOT_DIR" rev-parse --verify origin/main >/dev/null 2>&1 && \
     [[ "$(git -C "$ROOT_DIR" rev-parse origin/main 2>/dev/null || true)" != "$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null || true)" ]]; then
    BASE_REF="origin/main"
  elif git -C "$ROOT_DIR" rev-parse --verify HEAD~1 >/dev/null 2>&1; then
    BASE_REF="HEAD~1"
  else
    BASE_REF="HEAD"
  fi
fi

TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dining-ota-rehearsal.XXXXXX")"
EXPORT_DIR="$TEMP_DIR/export"
BASE_WORKTREE_DIR="$TEMP_DIR/base-worktree"
WORKTREE_ADDED=false

cleanup() {
  if [[ "$WORKTREE_ADDED" == "true" ]]; then
    git -C "$ROOT_DIR" worktree remove --force "$BASE_WORKTREE_DIR" >/dev/null 2>&1 || true
  fi
  if [[ -n "$TEMP_DIR" && -d "$TEMP_DIR" ]]; then
    rm -rf "$TEMP_DIR"
  fi
}
trap cleanup EXIT

write_summary() {
  local eligible="$1"
  local stage="$2"
  local reason="$3"
  local head_fp="$4"
  local base_fp="$5"
  local fp_unchanged="$6"
  local export_executed="$7"
  local bundle_path="$8"
  local bundle_bytes="$9"
  local asset_count="${10}"
  local total_assets_bytes="${11}"

  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const [
      summaryPath,
      eligible,
      stage,
      reason,
      baseRef,
      headFp,
      baseFp,
      fpUnchanged,
      exportExecuted,
      bundlePath,
      bundleBytes,
      assetCount,
      totalAssetsBytes,
    ] = process.argv.slice(1);

    const payload = {
      eligible: eligible === "true",
      stage,
      reason,
      base_ref: baseRef,
      head_fingerprint: headFp || null,
      base_fingerprint: baseFp || null,
      fingerprint_unchanged: fpUnchanged === "null" ? null : fpUnchanged === "true",
      export_executed: exportExecuted === "true",
      bundle_path: bundlePath || null,
      bundle_bytes: bundleBytes === "" ? null : Number(bundleBytes),
      asset_count: assetCount === "" ? null : Number(assetCount),
      total_assets_bytes: totalAssetsBytes === "" ? null : Number(totalAssetsBytes),
    };

    const json = JSON.stringify(payload, null, 2);
    if (summaryPath) {
      fs.mkdirSync(path.dirname(path.resolve(summaryPath)), { recursive: true });
      fs.writeFileSync(summaryPath, json + "\n", "utf8");
    }
    console.log("--- OTA Rehearsal Summary ---");
    console.log(json);
  ' "$SUMMARY_JSON_PATH" "$eligible" "$stage" "$reason" "$BASE_REF" "$head_fp" "$base_fp" "$fp_unchanged" "$export_executed" "$bundle_path" "$bundle_bytes" "$asset_count" "$total_assets_bytes"
}

echo "🧪 Starting Stage 1 OTA dry-run rehearsal (base: $BASE_REF)..."

# 1. Compatibility gate (delegates to verify-ota-compatibility.sh)
VERIFY_ARGS=(--base "$BASE_REF")
if [[ "$ALLOW_DIRTY" == "true" ]]; then
  VERIFY_ARGS+=(--allow-dirty)
fi
if [[ -n "$EXPECTED_FINGERPRINT" ]]; then
  VERIFY_ARGS+=(--expected-fingerprint "$EXPECTED_FINGERPRINT")
fi

if ! ROOT_DIR="$ROOT_DIR" bash "$VERIFY_OTA_SCRIPT" "${VERIFY_ARGS[@]}"; then
  write_summary "false" "compatibility_check" "ota_compatibility_failed" "" "" "null" "false" "" "" "" ""
  exit 1
fi

# 2. HEAD vs Base Android fingerprint invariance check
HEAD_FINGERPRINT=""
BASE_FINGERPRINT=""
FINGERPRINT_UNCHANGED="null"
TARGET_RESOLVER="${RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE:-$RESOLVE_FINGERPRINT_SCRIPT}"

if [[ "${OTA_SKIP_FINGERPRINT_CHECK:-false}" == "true" ]]; then
  echo "  ℹ Fingerprint invariance check skipped via OTA_SKIP_FINGERPRINT_CHECK=true."
elif [[ ! -d "$ROOT_DIR/node_modules/expo-updates" && -z "${RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE:-}" ]]; then
  echo "❌ [OTA REHEARSAL FAIL] expo-updates is not installed under $ROOT_DIR; cannot verify fingerprint invariance." >&2
  write_summary "false" "fingerprint_check" "expo_updates_missing" "" "" "null" "false" "" "" "" ""
  exit 1
elif [[ ! -f "$TARGET_RESOLVER" ]]; then
  echo "❌ [OTA REHEARSAL FAIL] fingerprint resolver script not found at $TARGET_RESOLVER" >&2
  write_summary "false" "fingerprint_check" "resolver_missing" "" "" "null" "false" "" "" "" ""
  exit 1
else
  if ! HEAD_FINGERPRINT="$(node "$TARGET_RESOLVER" --root "$ROOT_DIR")"; then
    echo "❌ [OTA REHEARSAL FAIL] Failed to resolve HEAD Android fingerprint." >&2
    write_summary "false" "fingerprint_check" "head_fingerprint_failed" "" "" "null" "false" "" "" "" ""
    exit 1
  fi
  HEAD_FINGERPRINT="$(printf '%s' "$HEAD_FINGERPRINT" | tr -d '[:space:]')"
  if [[ -z "$HEAD_FINGERPRINT" ]]; then
    echo "❌ [OTA REHEARSAL FAIL] Resolved HEAD Android fingerprint is empty." >&2
    write_summary "false" "fingerprint_check" "head_fingerprint_empty" "" "" "null" "false" "" "" "" ""
    exit 1
  fi

  if [[ "$SKIP_BASE_FINGERPRINT" == "true" ]]; then
    echo "  ℹ Base fingerprint comparison skipped via --skip-base-fingerprint."
  else
    BASE_COMMIT="$(git -C "$ROOT_DIR" rev-parse --verify "$BASE_REF" 2>/dev/null || true)"
    HEAD_COMMIT="$(git -C "$ROOT_DIR" rev-parse --verify HEAD 2>/dev/null || true)"
    if [[ -z "$BASE_COMMIT" || -z "$HEAD_COMMIT" ]]; then
      echo "❌ [OTA REHEARSAL FAIL] Could not resolve base ($BASE_REF) or HEAD commit." >&2
      write_summary "false" "fingerprint_check" "git_ref_unresolved" "$HEAD_FINGERPRINT" "" "null" "false" "" "" "" ""
      exit 1
    fi

    if [[ "$BASE_COMMIT" == "$HEAD_COMMIT" && "$ALLOW_DIRTY" != "true" ]]; then
      BASE_FINGERPRINT="$HEAD_FINGERPRINT"
      FINGERPRINT_UNCHANGED="true"
      echo "  ✓ Base commit equals HEAD ($HEAD_COMMIT); fingerprint unchanged ($HEAD_FINGERPRINT)."
    else
      if ! git -C "$ROOT_DIR" worktree add --detach "$BASE_WORKTREE_DIR" "$BASE_COMMIT" >/dev/null 2>&1; then
        echo "❌ [OTA REHEARSAL FAIL] Failed to create detached worktree for base commit $BASE_COMMIT." >&2
        write_summary "false" "fingerprint_check" "worktree_create_failed" "$HEAD_FINGERPRINT" "" "null" "false" "" "" "" ""
        exit 1
      fi
      WORKTREE_ADDED=true

      if [[ -d "$ROOT_DIR/node_modules" ]]; then
        ln -s "$ROOT_DIR/node_modules" "$BASE_WORKTREE_DIR/node_modules"
      fi

      if ! BASE_FINGERPRINT="$(node "$TARGET_RESOLVER" --root "$BASE_WORKTREE_DIR")"; then
        echo "❌ [OTA REHEARSAL FAIL] Failed to resolve base ($BASE_REF) Android fingerprint." >&2
        write_summary "false" "fingerprint_check" "base_fingerprint_failed" "$HEAD_FINGERPRINT" "" "null" "false" "" "" "" ""
        exit 1
      fi
      BASE_FINGERPRINT="$(printf '%s' "$BASE_FINGERPRINT" | tr -d '[:space:]')"

      git -C "$ROOT_DIR" worktree remove --force "$BASE_WORKTREE_DIR" >/dev/null 2>&1 || true
      WORKTREE_ADDED=false

      if [[ -z "$BASE_FINGERPRINT" ]]; then
        echo "❌ [OTA REHEARSAL FAIL] Resolved base ($BASE_REF) Android fingerprint is empty." >&2
        write_summary "false" "fingerprint_check" "base_fingerprint_empty" "$HEAD_FINGERPRINT" "" "null" "false" "" "" "" ""
        exit 1
      fi

      if [[ "$HEAD_FINGERPRINT" != "$BASE_FINGERPRINT" ]]; then
        echo "❌ [OTA REHEARSAL FAIL] Android fingerprint drifted! base ($BASE_FINGERPRINT) != HEAD ($HEAD_FINGERPRINT)." >&2
        echo "   A pure-JS OTA update must not change the native runtimeVersion fingerprint." >&2
        echo "   Either exclude volatile metadata in fingerprint.config.js or rebuild the APK (npm run release:android)." >&2
        write_summary "false" "fingerprint_check" "fingerprint_drifted" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "false" "false" "" "" "" ""
        exit 1
      fi
      FINGERPRINT_UNCHANGED="true"
      echo "  ✓ Android fingerprint invariant across $BASE_REF..HEAD ($HEAD_FINGERPRINT)."
    fi
  fi
fi

# 3. Production-equivalent Android bundle export (Expo Metro / Hermes)
BUNDLE_PATH=""
BUNDLE_BYTES=""
ASSET_COUNT=""
TOTAL_ASSETS_BYTES=""
EXPORT_EXECUTED="false"

if [[ "$SKIP_EXPORT" == "true" ]]; then
  echo "  ℹ Bundle export skipped via --skip-export."
  write_summary "true" "passed" "ok_export_skipped" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "$FINGERPRINT_UNCHANGED" "false" "" "" "" ""
  echo "✅ Stage 1 OTA dry-run rehearsal passed (export skipped)."
  exit 0
fi

mkdir -p "$EXPORT_DIR"
echo "  ⏳ Exporting production-equivalent Android bundle into temporary directory..."
if [[ -n "${EXPO_EXPORT_CMD:-}" ]]; then
  if ! (cd "$ROOT_DIR" && EXPO_NO_TELEMETRY=1 "$EXPO_EXPORT_CMD" --platform android --output-dir "$EXPORT_DIR"); then
    echo "❌ [OTA REHEARSAL FAIL] Android bundle export command failed." >&2
    write_summary "false" "bundle_export" "export_failed" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "$FINGERPRINT_UNCHANGED" "true" "" "" "" ""
    exit 1
  fi
else
  if ! (cd "$ROOT_DIR" && EXPO_NO_TELEMETRY=1 npx expo export --platform android --output-dir "$EXPORT_DIR"); then
    echo "❌ [OTA REHEARSAL FAIL] 'npx expo export --platform android' failed." >&2
    write_summary "false" "bundle_export" "export_failed" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "$FINGERPRINT_UNCHANGED" "true" "" "" "" ""
    exit 1
  fi
fi
EXPORT_EXECUTED="true"

# 4. Validate exported metadata.json, Hermes bundle, and assets
INSPECT_OUTPUT="$(node -e '
  const fs = require("node:fs");
  const path = require("node:path");

  const exportDir = path.resolve(process.argv[1]);
  const metadataPath = path.join(exportDir, "metadata.json");
  if (!fs.existsSync(metadataPath)) {
    console.error("metadata.json is missing from expo export output");
    process.exit(1);
  }

  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  } catch (err) {
    console.error("Failed to parse metadata.json: " + err.message);
    process.exit(1);
  }

  const androidMeta = metadata && metadata.fileMetadata && metadata.fileMetadata.android;
  if (!androidMeta || typeof androidMeta.bundle !== "string" || !androidMeta.bundle.trim()) {
    console.error("metadata.json is missing fileMetadata.android.bundle");
    process.exit(1);
  }

  const resolveSafe = (rel) => {
    const resolved = path.resolve(exportDir, rel);
    if (resolved !== exportDir && !resolved.startsWith(exportDir + path.sep)) {
      console.error("Exported path escapes export directory: " + rel);
      process.exit(1);
    }
    return resolved;
  };

  const bundleFile = resolveSafe(androidMeta.bundle);
  if (!fs.existsSync(bundleFile) || !fs.statSync(bundleFile).isFile()) {
    console.error("Exported bundle file is missing: " + androidMeta.bundle);
    process.exit(1);
  }
  const bundleBytes = fs.statSync(bundleFile).size;
  if (bundleBytes <= 0) {
    console.error("Exported bundle file is empty: " + androidMeta.bundle);
    process.exit(1);
  }

  if (!Array.isArray(androidMeta.assets)) {
    console.error("metadata.json fileMetadata.android.assets must be an array");
    process.exit(1);
  }
  const assets = androidMeta.assets;
  let totalAssetsBytes = 0;
  for (const asset of assets) {
    if (!asset || typeof asset.path !== "string" || !asset.path.trim()) {
      console.error("metadata.json contains invalid asset entry");
      process.exit(1);
    }
    const assetFile = resolveSafe(asset.path);
    if (!fs.existsSync(assetFile) || !fs.statSync(assetFile).isFile()) {
      console.error("Exported asset file is missing: " + asset.path);
      process.exit(1);
    }
    const size = fs.statSync(assetFile).size;
    if (size <= 0) {
      console.error("Exported asset file is empty: " + asset.path);
      process.exit(1);
    }
    totalAssetsBytes += size;
  }

  console.log([androidMeta.bundle, bundleBytes, assets.length, totalAssetsBytes].join("|"));
' "$EXPORT_DIR")" || {
  echo "❌ [OTA REHEARSAL FAIL] Exported bundle validation failed." >&2
  write_summary "false" "bundle_validation" "metadata_or_asset_invalid" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "$FINGERPRINT_UNCHANGED" "true" "" "" "" ""
  exit 1
}

IFS='|' read -r BUNDLE_PATH BUNDLE_BYTES ASSET_COUNT TOTAL_ASSETS_BYTES <<< "$INSPECT_OUTPUT"
echo "  ✓ Export validated: bundle=$BUNDLE_PATH ($BUNDLE_BYTES bytes), assets=$ASSET_COUNT ($TOTAL_ASSETS_BYTES bytes)."

write_summary "true" "passed" "ok" "$HEAD_FINGERPRINT" "$BASE_FINGERPRINT" "$FINGERPRINT_UNCHANGED" "$EXPORT_EXECUTED" "$BUNDLE_PATH" "$BUNDLE_BYTES" "$ASSET_COUNT" "$TOTAL_ASSETS_BYTES"
echo "✅ Stage 1 OTA dry-run rehearsal passed (zero publish, zero MAU consumed)."
exit 0
