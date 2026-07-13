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

echo "Patched Android for APK install + background jobs."
