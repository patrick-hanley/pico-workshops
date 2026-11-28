#!/usr/bin/env bash
# Installs the SFO Airspace lab (p6-airspace) into the PICO WebSpatial Academy kit on this Mac.
# Usage: bash install-p6.sh [kit-parent-dir]      (default: ~, i.e. ~/pico-workshops)
# Safe to re-run. Does NOT install Node, Android Studio or the emulator: see the checks it prints.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"           # folder containing this script = the p6-airspace bundle
PARENT="${1:-$HOME}"
KIT="$PARENT/pico-workshops/webspatial-academy"
LABS="$KIT/labs"
ok()   { printf '  \033[32mOK\033[0m    %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m  %s\n' "$*"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; exit 1; }

echo "== Checking this Mac"
if [ "$(uname -m)" = "arm64" ]; then ok "Apple Silicon: the PICO emulator can run here"
elif [ "${SKIP_ARCH_CHECK:-}" = 1 ]; then warn "Not Apple Silicon (check skipped): no emulator on this machine"
else fail "This is an Intel Mac ($(uname -m)). The PICO emulator needs Apple Silicon. (SKIP_ARCH_CHECK=1 to install anyway for the flat version.)"; fi
RAM_GB=$(( $(sysctl -n hw.memsize) / 1073741824 ))
[ "$RAM_GB" -ge 16 ] && ok "RAM ${RAM_GB} GB" || warn "RAM ${RAM_GB} GB: PICO asks for 16 GB"
command -v git >/dev/null || fail "git missing: run  xcode-select --install"
command -v node >/dev/null || fail "Node missing: install Node 24 LTS (https://nodejs.org or  brew install node@24), then re-run"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)||(a===20&&b>=19)?0:1)' \
  && ok "Node $(node -v)" || fail "Node $(node -v) is too old: need 20.19+ or 22.12+ (24 recommended)"

echo "== Kit"
if [ -f "$KIT/CLAUDE.md" ]; then ok "found $KIT"
else
  echo "  cloning the kit into $PARENT/pico-workshops"
  git clone --depth 1 https://github.com/RayyanZahid/pico-workshops.git "$PARENT/pico-workshops"
fi

echo "== Copying the lab"
mkdir -p "$LABS/p6-airspace"
# Copy everything except this bundle's own junk; never overwrite recordings on the target.
rsync -a --exclude node_modules --exclude dist --exclude recordings --exclude '*.zip' "$HERE/" "$LABS/p6-airspace/"
ok "labs/p6-airspace"

echo "== Registering the workspace"
node -e '
const fs = require("fs"), p = process.argv[1], j = JSON.parse(fs.readFileSync(p, "utf8"))
if (!j.workspaces.includes("p6-airspace/start")) { j.workspaces.push("p6-airspace/start"); fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n"); console.log("  added p6-airspace/start") }
else console.log("  already registered")' "$LABS/package.json"

echo "== Installing packages (a few hundred MB the first time)"
( cd "$LABS" && npm install --no-audit --no-fund --loglevel=error )
ok "installed"

echo "== Checking the lab"
( cd "$LABS/p6-airspace/start" && npm test >/tmp/p6-test.log 2>&1 ) && ok "unit tests pass" || { tail -20 /tmp/p6-test.log; fail "unit tests failed (log: /tmp/p6-test.log)"; }
( cd "$LABS/p6-airspace/start" && npm run build >/tmp/p6-build.log 2>&1 ) && ok "build passes" || { tail -20 /tmp/p6-build.log; fail "build failed (log: /tmp/p6-build.log)"; }

echo "== Emulator prerequisites (not installed by this script)"
command -v pico-cli >/dev/null && ok "$(pico-cli --version)" || warn "pico-cli missing:  npm install -g @picoxr/pico-cli"
AS=""
for d in "/Applications/Android Studio.app" "$HOME/Applications/Android Studio 2025.1.app" "${ANDROID_STUDIO_PATH:-/nonexistent}"; do [ -d "$d" ] && AS="$d" && break; done
if [ -n "$AS" ]; then
  V=$(defaults read "$AS/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo "?")
  case "$V" in 2025.1*) ok "Android Studio $V";; *) warn "Android Studio $V found; PICO needs 2025.1.x (2025.1.4.8): https://edgedl.me.gvt1.com/edgedl/android/studio/install/2025.1.4.8/android-studio-2025.1.4.8-mac_arm.dmg";; esac
else warn "Android Studio 2025.1.4.8 missing: https://edgedl.me.gvt1.com/edgedl/android/studio/install/2025.1.4.8/android-studio-2025.1.4.8-mac_arm.dmg"; fi
echo "  Then, once:  pico-cli emulator setup   (~4.3 GB, 20-40 min)"

cat <<NEXT

== Next
  pico-cli emulator start
  cd "$LABS/p6-airspace/start" && npm run dev:xr
  # second terminal:
  cd "$KIT" && node setup/launch.mjs 6
  In the emulator browser: monitor icon left of the star -> Install -> "Open 3D diorama".
NEXT
