#!/usr/bin/env bash
# Wire Firebase Cloud Messaging into the generated Android project when
# google-services.json is present (CI secret SHELF_GOOGLE_SERVICES_JSON).
# Safe no-op if the file is missing — builds still succeed without FCM.
set -euo pipefail

ROOT_GRADLE=android/build.gradle
APP_GRADLE=android/app/build.gradle
GSERVICES=android/app/google-services.json

if [[ ! -f "$GSERVICES" ]]; then
  echo "No google-services.json — skip FCM wiring"
  exit 0
fi

if [[ ! -f "$APP_GRADLE" ]]; then
  echo "No $APP_GRADLE — skip FCM wiring"
  exit 0
fi

# Root: Google services classpath
if [[ -f "$ROOT_GRADLE" ]] && ! grep -q 'com.google.gms:google-services' "$ROOT_GRADLE"; then
  if grep -q 'dependencies {' "$ROOT_GRADLE"; then
    sed -i '/dependencies {/a\        classpath '\''com.google.gms:google-services:4.4.2'\''' "$ROOT_GRADLE"
    echo "Added google-services classpath"
  else
    echo "WARN: no dependencies block in $ROOT_GRADLE"
  fi
fi

# App: apply plugin
if ! grep -q "com.google.gms.google-services" "$APP_GRADLE"; then
  if grep -q "^apply plugin" "$APP_GRADLE"; then
    sed -i '/^apply plugin: '\''com.android.application'\''/a apply plugin: '\''com.google.gms.google-services'\''' "$APP_GRADLE"
  else
    # Capacitor 7 often uses plugins { } block
    if grep -q 'plugins {' "$APP_GRADLE" && ! grep -q 'com.google.gms.google-services' "$APP_GRADLE"; then
      sed -i '/plugins {/a\    id '\''com.google.gms.google-services'\''' "$APP_GRADLE"
    else
      echo "apply plugin: 'com.google.gms.google-services'" >> "$APP_GRADLE"
    fi
  fi
  echo "Applied google-services plugin"
fi

# POST_NOTIFICATIONS is needed on Android 13+ for push display
MANIFEST=android/app/src/main/AndroidManifest.xml
if [[ -f "$MANIFEST" ]] && ! grep -q 'POST_NOTIFICATIONS' "$MANIFEST"; then
  sed -i 's|<application|    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n\n    <application|' "$MANIFEST"
  echo "Added POST_NOTIFICATIONS"
fi

echo "Patched Android for FCM (google-services.json present)."
