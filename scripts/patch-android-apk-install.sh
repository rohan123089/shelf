#!/usr/bin/env bash
# Patch the generated Android project after `cap sync android`.
# android/ is gitignored and recreated in CI.
set -euo pipefail

MANIFEST=android/app/src/main/AndroidManifest.xml
GRADLE=android/app/build.gradle
XMLDIR=android/app/src/main/res/xml

if [[ ! -f "$MANIFEST" ]]; then
  echo "No AndroidManifest at $MANIFEST — skip"
  exit 0
fi

mkdir -p "$XMLDIR"

# --- Phone permissions that must appear in Settings ---
# Calendar + Contacts plugins declare @Permission in code but leave AndroidManifest
# empty / incomplete; without uses-permission here, Android never shows the toggles.
# SMS is declared on the messages plugin; ensure it lands on the app too.
add_perm() {
  local perm="$1"
  if ! grep -q "$perm" "$MANIFEST"; then
    sed -i "s|<application|    <uses-permission android:name=\"$perm\" />\n\n    <application|" "$MANIFEST"
    echo "Added $perm"
  fi
}
add_perm 'android.permission.READ_CALENDAR'
add_perm 'android.permission.WRITE_CALENDAR'
add_perm 'android.permission.READ_CONTACTS'
add_perm 'android.permission.WRITE_CONTACTS'
add_perm 'android.permission.READ_SMS'

# --- APK install ---
if ! grep -q 'android.permission.REQUEST_INSTALL_PACKAGES' "$MANIFEST"; then
  sed -i 's|<application|    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application|' "$MANIFEST"
fi

if ! grep -q 'SCHEDULE_EXACT_ALARM' "$MANIFEST"; then
  sed -i 's|<application|    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />\n\n    <application|' "$MANIFEST"
fi

if ! grep -q '\.fileprovider"' "$MANIFEST"; then
  sed -i 's|</application>|        <provider\n            android:name="androidx.core.content.FileProvider"\n            android:authorities="${applicationId}.fileprovider"\n            android:exported="false"\n            android:grantUriPermissions="true">\n            <meta-data\n                android:name="android.support.FILE_PROVIDER_PATHS"\n                android:resource="@xml/file_paths" />\n        </provider>\n    </application>|' "$MANIFEST"
fi

cat > "$XMLDIR/file_paths.xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="cache" path="." />
    <files-path name="files" path="." />
    <external-cache-path name="external_cache" path="." />
    <external-files-path name="external_files" path="." />
</paths>
EOF

# --- Background Runner AAR path ---
if [[ -f "$GRADLE" ]] && ! grep -q 'background-runner/android/src/main/libs' "$GRADLE"; then
  if grep -q "dirs '../capacitor-cordova-android-plugins/src/main/libs', 'libs'" "$GRADLE"; then
    sed -i "s|dirs '../capacitor-cordova-android-plugins/src/main/libs', 'libs'|dirs '../capacitor-cordova-android-plugins/src/main/libs', 'libs'\\n        dirs '../../node_modules/@capacitor/background-runner/android/src/main/libs', 'libs'|" "$GRADLE"
  fi
fi

# --- Google Accounts / AppAuth redirect (generic-oauth2) ---
# Manifest merger requires this placeholder; scheme must match Accounts.redirectUrl
# (com.rohan.shelf:/ → scheme com.rohan.shelf).
if [[ -f "$GRADLE" ]] && ! grep -q 'appAuthRedirectScheme' "$GRADLE"; then
  if grep -q 'defaultConfig {' "$GRADLE"; then
    sed -i '/defaultConfig {/a\        manifestPlaceholders = [appAuthRedirectScheme: "com.rohan.shelf"]' "$GRADLE"
    echo "Set appAuthRedirectScheme for OAuth"
  else
    echo "WARN: no defaultConfig in $GRADLE — OAuth build may fail"
  fi
fi

STRINGS=android/app/src/main/res/values/strings.xml
if [[ -f "$STRINGS" ]]; then
  if grep -q 'name="custom_url_scheme"' "$STRINGS"; then
    sed -i 's|<string name="custom_url_scheme">[^<]*</string>|<string name="custom_url_scheme">com.rohan.shelf</string>|' "$STRINGS"
  else
    sed -i 's|</resources>|    <string name="custom_url_scheme">com.rohan.shelf</string>\n</resources>|' "$STRINGS"
  fi
fi

# --- Stable CI signing (debug builds) ---
# ~/.android/debug.keystore alone did NOT stick on GitHub runners — releases
# 1.0.25 / 27 / 28 each had a different cert, so Get update always failed with
# "App not installed". Wire an explicit signingConfig instead.
if [[ -f "$GRADLE" && -f scripts/debug.keystore.b64 ]]; then
  base64 -d scripts/debug.keystore.b64 > android/app/shelf-ci.keystore
  python3 scripts/wire-ci-signing.py "$GRADLE"
fi

# Prefer ACTION_VIEW + MIME for APK installs — ACTION_INSTALL_PACKAGE is deprecated
# and on some phones fails with a bare "App not installed".
INSTALL_JAVA=node_modules/@m430/capacitor-app-install/android/src/main/java/com/m430/plugins/app_install/AppInstallPlugin.java
if [[ -f "$INSTALL_JAVA" ]]; then
  python3 scripts/patch-app-install-intent.py "$INSTALL_JAVA"
fi

# --- Share / PROCESS_TEXT / HTML VIEW → MainActivity (not bare BridgeActivity) ---
# Incoming plugin declares filters on com.rohan.shelf.MainActivity; this patch
# keeps singleTask + configChanges, injects filters if missing, and tools:node
# removes any leftover BridgeActivity share target. No WebView / Store wipe.
python3 scripts/patch-android-share-mainactivity.py "$MANIFEST"

echo "Patched Android for permissions + APK install + background jobs + OAuth redirect + CI signing + share→MainActivity."
