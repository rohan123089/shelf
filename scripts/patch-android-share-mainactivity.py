#!/usr/bin/env python3
"""
Route Android share / open / PROCESS_TEXT intents to MainActivity.

Root cause: @shelf/incoming used to declare filters on com.getcapacitor.BridgeActivity.
The manifest merger kept that as a *second* activity (no configChanges), so shares
opened a fresh WebView and rotate reloaded tools. Filters belong on
com.rohan.shelf.MainActivity (singleTask + full configChanges).

This patch runs after `cap sync` because android/ is generated:
  1. Keep MainActivity launchMode=singleTask and configChanges (never strip them).
  2. tools:node=remove any bare BridgeActivity so share cannot target it.
  3. If MainActivity is missing ACTION_SEND, inject the Incoming share filters
     (belt-and-suspenders when the plugin manifest did not merge yet).

Does NOT touch WebView data, IndexedDB, SharedPreferences, or tool storage.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

MANIFEST = Path(sys.argv[1] if len(sys.argv) > 1 else "android/app/src/main/AndroidManifest.xml")

CONFIG_CHANGES = (
    "orientation|keyboardHidden|keyboard|screenSize|locale|"
    "smallestScreenSize|screenLayout|uiMode|navigation"
)

SHARE_FILTERS = """
            <!-- Incoming: share / open HTML / select-text → MainActivity (not BridgeActivity) -->
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/html" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" android:mimeType="text/html" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="file" android:mimeType="text/html" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/html" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/csv" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/comma-separated-values" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/json" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter android:label="Shelf">
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
"""

BRIDGE_REMOVE = """
        <!-- Agent C: never export bare BridgeActivity as a share target -->
        <activity
            android:name="com.getcapacitor.BridgeActivity"
            tools:node="remove" />
"""

MAIN_OPEN = re.compile(
    r"<activity\b(?=[^>]*android:name=\"(?:\.MainActivity|com\.rohan\.shelf\.MainActivity)\")[^>]*>",
    re.DOTALL,
)

MAIN_BLOCK = re.compile(
    r"<activity\b(?=[^>]*android:name=\"(?:\.MainActivity|com\.rohan\.shelf\.MainActivity)\")[^>]*>"
    r"(.*?)</activity>",
    re.DOTALL,
)

BRIDGE_REMOVE_RE = re.compile(
    r"<activity\b[^>]*android:name=\"com\.getcapacitor\.BridgeActivity\"[^>]*tools:node=\"remove\"[^>]*/>"
    r"|<activity\b[^>]*tools:node=\"remove\"[^>]*android:name=\"com\.getcapacitor\.BridgeActivity\"[^>]*/>",
    re.DOTALL,
)


def ensure_tools_xmlns(text: str) -> str:
    if "xmlns:tools=" in text:
        return text
    return text.replace(
        'xmlns:android="http://schemas.android.com/apk/res/android"',
        'xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    xmlns:tools="http://schemas.android.com/tools"',
        1,
    )


def set_attr(tag: str, name: str, value: str) -> str:
    """Set or replace an android: attr on an opening activity tag."""
    pat = re.compile(rf'\s*android:{name}="[^"]*"')
    if pat.search(tag):
        return pat.sub(f'\n            android:{name}="{value}"', tag, count=1)
    if tag.endswith("/>"):
        return tag[:-2] + f'\n            android:{name}="{value}" />'
    if tag.endswith(">"):
        return tag[:-1] + f'\n            android:{name}="{value}">'
    return tag


def patch_main_activity_attrs(text: str) -> str:
    """Force singleTask + configChanges on MainActivity; never strip them."""

    def fix_tag(m: re.Match[str]) -> str:
        tag = m.group(0)
        tag = set_attr(tag, "launchMode", "singleTask")
        tag = set_attr(tag, "configChanges", CONFIG_CHANGES)
        tag = set_attr(tag, "exported", "true")
        return tag

    new_text, n = MAIN_OPEN.subn(fix_tag, text, count=1)
    if n == 0:
        print("WARN: MainActivity not found — share patch skipped attrs")
        return text
    return new_text


def main_activity_has_send(text: str) -> bool:
    m = MAIN_BLOCK.search(text)
    return bool(m and "android.intent.action.SEND" in m.group(1))


def inject_share_filters(text: str) -> str:
    if main_activity_has_send(text):
        print("MainActivity already has SEND filters")
        return text
    m = MAIN_OPEN.search(text)
    if not m:
        print("WARN: could not inject share filters — MainActivity missing")
        return text
    return text[: m.end()] + SHARE_FILTERS + text[m.end() :]


def ensure_bridge_remove(text: str) -> str:
    if BRIDGE_REMOVE_RE.search(text):
        print("BridgeActivity tools:node=remove already present")
        return text
    m = re.search(r"<application\b[^>]*>", text)
    if not m:
        print("WARN: no <application> — cannot add BridgeActivity remove")
        return text
    return text[: m.end()] + BRIDGE_REMOVE + text[m.end() :]


def main() -> int:
    if not MANIFEST.is_file():
        print(f"No AndroidManifest at {MANIFEST} — skip share patch")
        return 0

    text = MANIFEST.read_text(encoding="utf-8")
    text = ensure_tools_xmlns(text)
    text = patch_main_activity_attrs(text)
    text = inject_share_filters(text)
    text = ensure_bridge_remove(text)
    MANIFEST.write_text(text, encoding="utf-8")
    print(f"Patched share intents onto MainActivity in {MANIFEST}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
