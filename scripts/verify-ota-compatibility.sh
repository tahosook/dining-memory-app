#!/usr/bin/env bash
set -euo pipefail

# -----------------------------------------------------------------------------
# verify-ota-compatibility.sh
#
# OTA (EAS Update) compatibility checker:
# 1. Ensures the git working tree is clean (unless --allow-dirty is passed).
# 2. Verifies runtimeVersion configuration alignment between app.json and strings.xml
#    (`{ policy: "fingerprint" }` <-> `file:fingerprint`, or matching explicit string).
# 3. Resolves current Android fingerprint when `policy: "fingerprint"` is active and
#    validates `--expected-fingerprint` / `OTA_EXPECTED_FINGERPRINT` if provided.
# 4. Compares changes against a base reference to ensure NO native-sensitive files
#    or Tier 1 native dependencies were altered.
# If native changes or fingerprint mismatch are detected, OTA update must be blocked
# and a full local build is required.
# -----------------------------------------------------------------------------

ROOT_DIR="${ROOT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
ALLOW_DIRTY=false
BASE_REF="${OTA_BASE_REF:-}"
EXPECTED_FINGERPRINT="${OTA_EXPECTED_FINGERPRINT:-}"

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
    -h|--help)
      echo "Usage: $0 [--base <git-ref>] [--expected-fingerprint <hash>] [--allow-dirty]"
      echo "Checks whether current changes are safe to publish via EAS Update (OTA)."
      exit 0
      ;;
    *)
      if [[ -z "$BASE_REF" ]]; then
        BASE_REF="$1"
      fi
      shift
      ;;
  esac
done

echo "🔍 Verifying OTA (EAS Update) compatibility..."

# 1. Clean working tree check
if [[ "$ALLOW_DIRTY" != "true" ]]; then
  if ! git -C "$ROOT_DIR" diff --quiet || ! git -C "$ROOT_DIR" diff --cached --quiet; then
    echo "❌ [OTA GATE FAIL] Working tree has uncommitted changes." >&2
    echo "   Please commit or stash your changes before publishing an OTA update," >&2
    echo "   or pass --allow-dirty for local exploratory testing." >&2
    exit 1
  fi
  echo "  ✓ Working tree is clean."
else
  echo "  ℹ Dirty working tree allowed via --allow-dirty."
fi

# 2. runtimeVersion alignment check
APP_JSON="$ROOT_DIR/app.json"
STRINGS_XML="$ROOT_DIR/android/app/src/main/res/values/strings.xml"

if [[ ! -f "$APP_JSON" ]]; then
  echo "❌ [OTA GATE FAIL] app.json not found at $APP_JSON" >&2
  exit 1
fi
if [[ ! -f "$STRINGS_XML" ]]; then
  echo "❌ [OTA GATE FAIL] strings.xml not found at $STRINGS_XML" >&2
  exit 1
fi

RUNTIME_META="$(node -e '
  const c = require(process.argv[1]);
  const rv = c?.expo?.runtimeVersion;
  if (typeof rv === "string" && rv.trim()) {
    console.log("string|" + rv.trim() + "|" + rv.trim());
  } else if (rv && typeof rv === "object" && !Array.isArray(rv)) {
    const policy = String(rv.policy ?? "").trim();
    const expected = policy === "fingerprint" ? "file:fingerprint" : "";
    console.log("policy|" + policy + "|" + expected);
  } else {
    console.log("invalid||");
  }
' "$APP_JSON")"
IFS='|' read -r RUNTIME_KIND RUNTIME_POLICY EXPECTED_STRINGS_RUNTIME_VERSION <<< "$RUNTIME_META"

if [[ "$RUNTIME_KIND" == "invalid" ]]; then
  echo "❌ [OTA GATE FAIL] expo.runtimeVersion is missing or empty in app.json" >&2
  exit 1
fi
if [[ "$RUNTIME_KIND" == "policy" && "$RUNTIME_POLICY" != "fingerprint" ]]; then
  echo "❌ [OTA GATE FAIL] Unsupported bare workflow runtimeVersion policy '$RUNTIME_POLICY' in app.json (expected 'fingerprint' or string)" >&2
  exit 1
fi

STRINGS_RUNTIME_VERSION="$(grep -E '<string[^>]*name="expo_runtime_version"[^>]*>' "$STRINGS_XML" | sed -E 's/.*<string[^>]*>([^<]+)<\/string>.*/\1/' | tr -d '[:space:]')"
if [[ -z "$STRINGS_RUNTIME_VERSION" ]]; then
  echo "❌ [OTA GATE FAIL] 'expo_runtime_version' string resource is missing in strings.xml" >&2
  exit 1
fi

if [[ "$EXPECTED_STRINGS_RUNTIME_VERSION" != "$STRINGS_RUNTIME_VERSION" ]]; then
  echo "❌ [OTA GATE FAIL] runtimeVersion mismatch: app.json ($EXPECTED_STRINGS_RUNTIME_VERSION) != strings.xml ($STRINGS_RUNTIME_VERSION)" >&2
  exit 1
fi

if [[ "$RUNTIME_POLICY" == "fingerprint" ]]; then
  echo "  ✓ runtimeVersion policy is fingerprint (strings.xml: $STRINGS_RUNTIME_VERSION)."
else
  echo "  ✓ runtimeVersion is consistent ($EXPECTED_STRINGS_RUNTIME_VERSION)."
fi

# 3. Resolve & verify current Android fingerprint when fingerprint policy is enabled
RESOLVE_FINGERPRINT_SCRIPT="${RESOLVE_FINGERPRINT_SCRIPT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/resolve-android-fingerprint.cjs}"
CURRENT_FINGERPRINT=""

if [[ "$RUNTIME_POLICY" == "fingerprint" ]]; then
  if [[ "${OTA_SKIP_FINGERPRINT_CHECK:-false}" == "true" ]]; then
    if [[ -n "$EXPECTED_FINGERPRINT" ]]; then
      echo "❌ [OTA GATE FAIL] Cannot verify --expected-fingerprint when OTA_SKIP_FINGERPRINT_CHECK=true." >&2
      exit 1
    fi
    echo "  ℹ Live fingerprint resolution skipped via OTA_SKIP_FINGERPRINT_CHECK=true."
  elif [[ -d "$ROOT_DIR/node_modules/expo-updates" || -n "${RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE:-}" ]]; then
    TARGET_RESOLVER="${RESOLVE_FINGERPRINT_SCRIPT_OVERRIDE:-$RESOLVE_FINGERPRINT_SCRIPT}"
    if ! CURRENT_FINGERPRINT="$(node "$TARGET_RESOLVER" --root "$ROOT_DIR")"; then
      echo "❌ [OTA GATE FAIL] Failed to compute Android fingerprint runtimeVersion." >&2
      exit 1
    fi
    CURRENT_FINGERPRINT="$(echo "$CURRENT_FINGERPRINT" | tr -d '[:space:]')"
    if [[ -z "$CURRENT_FINGERPRINT" ]]; then
      echo "❌ [OTA GATE FAIL] Computed Android fingerprint is empty." >&2
      exit 1
    fi
    echo "  ✓ Current Android fingerprint: $CURRENT_FINGERPRINT"
  elif [[ -n "$EXPECTED_FINGERPRINT" ]]; then
    echo "❌ [OTA GATE FAIL] expo-updates is not installed under $ROOT_DIR; cannot verify --expected-fingerprint." >&2
    exit 1
  else
    echo "  ℹ expo-updates not installed under $ROOT_DIR; skipping live fingerprint computation."
  fi

  if [[ -n "$EXPECTED_FINGERPRINT" ]]; then
    EXPECTED_FINGERPRINT="$(echo "$EXPECTED_FINGERPRINT" | tr -d '[:space:]')"
    if [[ "$CURRENT_FINGERPRINT" != "$EXPECTED_FINGERPRINT" ]]; then
      echo "❌ [OTA GATE FAIL] Android fingerprint mismatch! current ($CURRENT_FINGERPRINT) != expected ($EXPECTED_FINGERPRINT)." >&2
      echo "   The installed APK's native runtimeVersion differs from HEAD and CANNOT safely receive this OTA update." >&2
      echo "   Rebuild and reinstall the Android APK locally: npm run release:android" >&2
      exit 1
    fi
    echo "  ✓ Android fingerprint matches expected device runtimeVersion ($EXPECTED_FINGERPRINT)."
  fi
elif [[ -n "$EXPECTED_FINGERPRINT" ]]; then
  echo "❌ [OTA GATE FAIL] --expected-fingerprint requires app.json runtimeVersion policy 'fingerprint'." >&2
  exit 1
fi

# 4. Determine base ref for native change comparison
if [[ -z "$BASE_REF" ]]; then
  if [[ "$RUNTIME_POLICY" == "fingerprint" ]]; then
    if git -C "$ROOT_DIR" rev-parse --verify origin/main >/dev/null 2>&1 && \
       [[ "$(git -C "$ROOT_DIR" rev-parse origin/main 2>/dev/null || true)" != "$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null || true)" ]]; then
      BASE_REF="origin/main"
    elif git -C "$ROOT_DIR" rev-parse --verify HEAD~1 >/dev/null 2>&1; then
      BASE_REF="HEAD~1"
    else
      BASE_REF="HEAD"
    fi
  else
    LAST_RUNTIME_COMMIT="$(git -C "$ROOT_DIR" log -n 1 --format=%H -S "runtimeVersion" "$APP_JSON" 2>/dev/null || true)"
    if [[ -n "$LAST_RUNTIME_COMMIT" && "$LAST_RUNTIME_COMMIT" != "$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null || true)" ]]; then
      BASE_REF="$LAST_RUNTIME_COMMIT"
    elif git -C "$ROOT_DIR" rev-parse --verify origin/main >/dev/null 2>&1; then
      BASE_REF="origin/main"
    elif git -C "$ROOT_DIR" rev-parse --verify HEAD~1 >/dev/null 2>&1; then
      BASE_REF="HEAD~1"
    else
      BASE_REF="HEAD"
    fi
  fi
fi

echo "  ℹ Comparing native-sensitive changes against base: $BASE_REF"

CHECK_NATIVE_SCRIPT="${CHECK_NATIVE_SCRIPT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/check-native-changes.cjs}"

set +e
node "$CHECK_NATIVE_SCRIPT" --mode ota --root "$ROOT_DIR" --base "$BASE_REF"
NATIVE_CHECK_STATUS=$?
set -e

if [[ "$NATIVE_CHECK_STATUS" -ne 0 ]]; then
  echo "" >&2
  echo "   [Action Required]" >&2
  echo "   These changes affect the native binary (or could not be safely verified) and CANNOT be delivered via OTA update." >&2
  if [[ "$RUNTIME_POLICY" == "fingerprint" ]]; then
    echo "   1. Rebuild and reinstall the Android APK locally (fingerprint updates automatically): npm run release:android" >&2
  else
    echo "   1. Bump 'runtimeVersion' in app.json and strings.xml." >&2
    echo "   2. Rebuild and reinstall the Android APK locally: npm run release:android" >&2
  fi
  exit 1
fi

echo "  ✓ No native changes detected. All diffs are safe JS/TS logic or assets."
echo "✅ OTA compatibility check passed (safe for EAS Update)."
exit 0
