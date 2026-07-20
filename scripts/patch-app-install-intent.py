#!/usr/bin/env python3
"""Force ACTION_VIEW + MIME for APK installs (AppInstallPlugin)."""
from pathlib import Path
import sys

p = Path(sys.argv[1] if len(sys.argv) > 1 else
         "node_modules/@m430/capacitor-app-install/android/src/main/java/com/m430/plugins/app_install/AppInstallPlugin.java")
if not p.exists():
    print(f"skip: {p} missing")
    raise SystemExit(0)

text = p.read_text(encoding="utf-8")
old = """            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                // Android 7.0+ 使用 FileProvider
                Uri apkUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        apkFile);
                intent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                intent.setData(apkUri);
                intent.setFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                // Android 7.0 以下使用 file:// URI
                Uri apkUri = Uri.fromFile(apkFile);
                intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }"""
new = """            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                Uri apkUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        apkFile);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                Uri apkUri = Uri.fromFile(apkFile);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            }"""
if old in text:
    p.write_text(text.replace(old, new, 1), encoding="utf-8")
    print("Patched AppInstallPlugin to use ACTION_VIEW")
elif "ACTION_INSTALL_PACKAGE" not in text and "application/vnd.android.package-archive" in text:
    print("AppInstallPlugin already uses ACTION_VIEW")
else:
    print("WARN: AppInstallPlugin.java shape changed — install intent not patched")
