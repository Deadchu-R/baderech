#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SDK_DIR="${ANDROID_HOME:-/home/roeetal/.gemini/antigravity/scratch/android-sdk}"
BUILD_TOOLS="$SDK_DIR/build-tools/35.0.0"
PLATFORM_JAR="$SDK_DIR/platforms/android-34/android.jar"
JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"

# Load optional local signing secrets (never committed to git)
if [ -f "$SCRIPT_DIR/.keystore.env" ]; then
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/.keystore.env"
fi

BUILD_DIR="$SCRIPT_DIR/build"
WWW_DIR="$SCRIPT_DIR/assets/www"
KEYSTORE="${KEYSTORE_PATH:-$SCRIPT_DIR/baderech-release.keystore}"
KEY_ALIAS="${KEY_ALIAS:-baderech}"
KEY_PASS="${KEYSTORE_PASS:-}"
OUT_APK="$PROJECT_DIR/baderech.apk"

if [ -z "$KEY_PASS" ]; then
  echo "Error: KEYSTORE_PASS is not set. Export KEYSTORE_PASS or create android-app/.keystore.env" >&2
  exit 1
fi

# 1. Refresh bundled web assets from project root (keep local vendor/leaflet)
mkdir -p "$WWW_DIR/js" "$WWW_DIR/icons" "$WWW_DIR/vendor"
cp "$PROJECT_DIR/index.html" "$PROJECT_DIR/styles.css" "$WWW_DIR/"
cp "$PROJECT_DIR"/js/*.js "$WWW_DIR/js/"
cp "$PROJECT_DIR"/icons/* "$WWW_DIR/icons/"
WWW_INDEX="$WWW_DIR/index.html" python3 - <<'PY'
import re, os
p = os.environ["WWW_INDEX"]
html = open(p, encoding="utf-8").read()
# Use local bundled Leaflet inside APK
html = re.sub(
    r'<link[^>]*href="https://unpkg\.com/leaflet@1\.9\.4/dist/leaflet\.css"[^>]*>',
    '<link rel="stylesheet" href="vendor/leaflet.css" />',
    html,
)
html = re.sub(
    r'<script[^>]*src="https://unpkg\.com/leaflet@1\.9\.4/dist/leaflet\.js"[^>]*></script>',
    '<script src="vendor/leaflet.js"></script>',
    html,
)
# Tighten CSP inside APK: scripts come strictly from 'self' (zero external JS!)
html = html.replace("script-src 'self' https://unpkg.com;", "script-src 'self';")
html = html.replace("style-src 'self' 'unsafe-inline' https://unpkg.com", "style-src 'self' 'unsafe-inline'")
open(p, "w", encoding="utf-8").write(html)
PY

# 2. Clean build output
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/res_compiled"

# 3. Compile Android resources with aapt2
"$BUILD_TOOLS/aapt2" compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res_compiled.zip"

# 4. Link resources + AndroidManifest + assets into base APK and generate R.java
"$BUILD_TOOLS/aapt2" link \
  -o "$BUILD_DIR/base.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -A "$SCRIPT_DIR/assets" \
  "$BUILD_DIR/res_compiled.zip"

# 5. Compile Java sources
"$JAVA_HOME/bin/javac" \
  --release 11 \
  -cp "$PLATFORM_JAR" \
  -d "$BUILD_DIR/classes" \
  $(find "$SCRIPT_DIR/src" "$BUILD_DIR/gen" -name "*.java")

# 6. Convert bytecode to Dalvik DEX using d8
"$BUILD_TOOLS/d8" \
  --lib "$PLATFORM_JAR" \
  --min-api 24 \
  --output "$BUILD_DIR/dex" \
  $(find "$BUILD_DIR/classes" -name "*.class")

# 7. Add classes.dex to base APK
BASE_APK="$BUILD_DIR/base.apk" DEX_FILE="$BUILD_DIR/dex/classes.dex" python3 - <<'PY'
import os, zipfile
with zipfile.ZipFile(os.environ["BASE_APK"], "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(os.environ["DEX_FILE"], "classes.dex")
PY

# 8. Zipalign for Android runtime optimization
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/base.apk" "$BUILD_DIR/aligned.apk"

# 9. Generate signing keystore if missing
if [ ! -f "$KEYSTORE" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -dname "CN=Baderech App, O=Baderech, C=IL" > /dev/null 2>&1
fi

# 10. Sign APK with V2 + V3 schemes
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --v1-signing-enabled false \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

"$BUILD_TOOLS/apksigner" verify "$OUT_APK"
echo "Built and verified hardened APK: $OUT_APK"
ls -lh "$OUT_APK"
