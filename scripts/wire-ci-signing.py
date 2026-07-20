#!/usr/bin/env python3
"""Wire scripts/debug.keystore into android/app/build.gradle as signingConfigs.ci."""
from pathlib import Path
import re
import sys

p = Path(sys.argv[1] if len(sys.argv) > 1 else "android/app/build.gradle")
text = p.read_text(encoding="utf-8")
if "shelf-ci.keystore" in text:
    print("signingConfigs.ci already present")
    raise SystemExit(0)

signing = """
    signingConfigs {
        ci {
            storeFile file('shelf-ci.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
"""
if "buildTypes {" not in text:
    raise SystemExit(f"no buildTypes block in {p}")
text = text.replace("buildTypes {", signing + "\n    buildTypes {", 1)


def ensure_signing(block_name, src):
    m = re.search(rf"{block_name}\s*\{{", src)
    if not m:
        if block_name == "debug":
            return src.replace(
                "buildTypes {",
                "buildTypes {\n        debug {\n            signingConfig signingConfigs.ci\n        }",
                1,
            )
        return src
    insert_at = m.end()
    depth = 1
    i = insert_at
    while i < len(src) and depth:
        if src[i] == "{":
            depth += 1
        elif src[i] == "}":
            depth -= 1
        i += 1
    body = src[m.start():i]
    if "signingConfig signingConfigs.ci" in body:
        return src
    return src[:insert_at] + "\n            signingConfig signingConfigs.ci" + src[insert_at:]


text = ensure_signing("debug", text)
text = ensure_signing("release", text)
p.write_text(text, encoding="utf-8")
print(f"Wired shelf-ci.keystore into {p} (debug + release)")
