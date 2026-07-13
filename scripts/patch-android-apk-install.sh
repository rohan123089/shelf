#!/usr/bin/env bash
# Patch the generated Android project so Shelf can download + install an APK.
# android/ is gitignored and recreated in CI — run this after `cap sync android`.
set -euo pipefail

MANIFEST=android/app/src/main/AndroidManifest.xml
XMLDIR=android/app/src/main/res/xml

if [[ ! -f "$MANIFEST" ]]; then
  echo "No AndroidManifest at $MANIFEST — skip"
  exit 0
fi

mkdir -p "$XMLDIR"

if ! grep -q 'android.permission.REQUEST_INSTALL_PACKAGES' "$MANIFEST"; then
  # Insert permission just before <application
  sed -i 's|<application|    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application|' "$MANIFEST"
fi

if ! grep -q '\.fileprovider"' "$MANIFEST"; then
  # Insert FileProvider before </application>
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

echo "Patched Android for in-app APK install."
