#!/usr/bin/env bash
# Make Shelf's real release signing key. Run this on YOUR computer, once.
#
#   scripts/make-release-keystore.sh [output-dir]
#
# Why: until GitHub has a KEYSTORE secret, CI signs every APK with the public
# debug key in scripts/debug.keystore.b64 (password "android"). Anyone can sign
# an APK with that key, and Android will accept it as an update to Shelf.
#
# Writes into output-dir (default ~/shelf-signing, never inside a git checkout):
#   shelf-release.jks         the key. LOSE IT AND NO INSTALL CAN EVER BE UPDATED.
#   shelf-release.password    its password, mode 600
#   shelf-release.jks.b64     one line, the value for the KEYSTORE secret
# Then it prints the next steps. Nothing is uploaded unless you pass --set-secrets
# (uses the gh CLI against the repo in OWNER_REPO, default rohan123089/shelf).
set -euo pipefail

SET_SECRETS=0
OUT=""
for a in "$@"; do
  case "$a" in
    --set-secrets) SET_SECRETS=1 ;;
    -h|--help) sed -n 2,16p "$0"; exit 0 ;;
    *) OUT="$a" ;;
  esac
done
OUT="${OUT:-$HOME/shelf-signing}"
ALIAS="${KEY_ALIAS:-shelf}"
REPO="${OWNER_REPO:-rohan123089/shelf}"

command -v keytool >/dev/null || { echo "keytool not found. Install a JDK (it ships with Android Studio)." >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl not found." >&2; exit 1; }

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
if git -C "$OUT" rev-parse --show-toplevel >/dev/null 2>&1; then
  echo "Refusing: $OUT is inside a git checkout. Pick a folder outside any repo." >&2
  exit 1
fi
if [ -e "$OUT/shelf-release.jks" ]; then
  echo "Refusing to overwrite $OUT/shelf-release.jks. Move it away first (or keep using it)." >&2
  exit 1
fi

umask 077
PASS="$(openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-24)"
printf '%s' "$PASS" > "$OUT/shelf-release.password"

keytool -genkeypair -noprompt \
  -keystore "$OUT/shelf-release.jks" -storetype PKCS12 \
  -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 36500 \
  -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=Shelf, O=Shelf, C=US" >/dev/null

base64 < "$OUT/shelf-release.jks" | tr -d '\n' > "$OUT/shelf-release.jks.b64"

FP="$(keytool -list -v -keystore "$OUT/shelf-release.jks" -storepass "$PASS" -alias "$ALIAS" | awk '/SHA256:/{print $2; exit}')"
DEBUG_FP="$(tr -d ' \r\n' < "$(dirname "$0")/expected-debug-cert.sha256" 2>/dev/null || true)"

echo
echo "Made $OUT/shelf-release.jks   (alias: $ALIAS)"
echo "Certificate SHA-256: $FP"
echo
echo "1. BACK UP the folder $OUT somewhere you will still have in five years"
echo "   (password manager + an offline copy). It is the only copy."
echo
if [ "$SET_SECRETS" = 1 ]; then
  command -v gh >/dev/null || { echo "gh CLI not found; add the secrets by hand (step 2)." >&2; exit 1; }
  gh secret set KEYSTORE          --repo "$REPO" < "$OUT/shelf-release.jks.b64"
  gh secret set KEYSTORE_PASSWORD --repo "$REPO" < "$OUT/shelf-release.password"
  gh secret set KEY_ALIAS         --repo "$REPO" --body "$ALIAS"
  echo "2. Set KEYSTORE, KEYSTORE_PASSWORD, KEY_ALIAS on $REPO."
else
  echo "2. GitHub → $REPO → Settings → Secrets and variables → Actions → New secret:"
  echo "     KEYSTORE           contents of $OUT/shelf-release.jks.b64"
  echo "     KEYSTORE_PASSWORD  contents of $OUT/shelf-release.password"
  echo "     KEY_ALIAS          $ALIAS"
  echo "   Or re-run with --set-secrets (needs 'gh auth login')."
fi
echo
echo "3. Push or re-run the build. The log should say 'Signed with the release key'."
echo "   Any phone that has an older debug-signed Shelf must uninstall it once first."
[ -n "$DEBUG_FP" ] && [ "$(echo "$FP" | tr -d ':' | tr 'A-F' 'a-f')" = "$DEBUG_FP" ] && { echo "BUG: new key equals the public debug key." >&2; exit 1; }
exit 0
