#!/usr/bin/env bash
# Kosher Bot one-line bootstrap for Ubuntu LTS (22.04/24.04).
# Usage: curl -fsSL <raw-url>/scripts/bootstrap.sh | bash
# Or from a cloned repo: ./scripts/bootstrap.sh
set -euo pipefail

KOSHER_USER="${SUDO_USER:-$USER}"
KOSHER_HOME="$(getent passwd "$KOSHER_USER" | cut -d: -f6)"
REPO_DIR="${KOSHER_REPO:-$KOSHER_HOME/kosher-bot}"

echo "==> Kosher Bot bootstrap (user: $KOSHER_USER)"

if ! grep -Eq 'vmx|svm' /proc/cpuinfo 2>/dev/null; then
  echo "WARNING: CPU virtualization not detected. Enable VT-x/AMD-V in BIOS for the Android emulator."
fi

sudo apt-get update
sudo apt-get install -y \
  curl git ca-certificates gnupg qemu-kvm libvirt-daemon-system bridge-utils \
  android-tools-adb scrcpy openjdk-17-jre-headless

# Node.js 20 LTS
if ! command -v node >/dev/null || [[ "$(node -p process.versions.node.split('.')[0])" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Android command-line tools (emulator + platform-tools); user completes sdkmanager licenses interactively once.
ANDROID_ROOT="$KOSHER_HOME/Android/Sdk"
if [[ ! -d "$ANDROID_ROOT/cmdline-tools/latest" ]]; then
  sudo -u "$KOSHER_USER" mkdir -p "$ANDROID_ROOT/cmdline-tools"
  TMP_ZIP="$(mktemp)"
  curl -fsSL -o "$TMP_ZIP" https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
  sudo -u "$KOSHER_USER" unzip -q "$TMP_ZIP" -d "$ANDROID_ROOT/cmdline-tools"
  sudo -u "$KOSHER_USER" mv "$ANDROID_ROOT/cmdline-tools/cmdline-tools" "$ANDROID_ROOT/cmdline-tools/latest"
  rm -f "$TMP_ZIP"
fi

PROFILE_SNIPPET="# Kosher Bot Android SDK
export ANDROID_HOME=\"$ANDROID_ROOT\"
export PATH=\"\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/emulator:\$ANDROID_HOME/cmdline-tools/latest/bin:\$PATH\""
grep -q 'Kosher Bot Android SDK' "$KOSHER_HOME/.bashrc" 2>/dev/null || echo "$PROFILE_SNIPPET" | sudo -u "$KOSHER_USER" tee -a "$KOSHER_HOME/.bashrc" >/dev/null

if [[ ! -d "$REPO_DIR/.git" ]]; then
  echo "Clone KosherBot into $REPO_DIR (set KOSHER_REPO to override)."
  sudo -u "$KOSHER_USER" git clone https://github.com/mennyg19-cmyk/KosherBot.git "$REPO_DIR" || true
fi

if [[ -d "$REPO_DIR" ]]; then
  sudo -u "$KOSHER_USER" bash -lc "cd '$REPO_DIR' && npm install && npm run build"
fi

# systemd user service
UNIT_DIR="$KOSHER_HOME/.config/systemd/user"
sudo -u "$KOSHER_USER" mkdir -p "$UNIT_DIR"
cat <<UNIT | sudo -u "$KOSHER_USER" tee "$UNIT_DIR/kosher-host.service" >/dev/null
[Unit]
Description=Kosher Bot host service
After=network-online.target

[Service]
WorkingDirectory=$REPO_DIR
Environment=KOSHER_MODE=live
Environment=KOSHER_PORT=8787
ExecStart=/usr/bin/node $REPO_DIR/packages/host/dist/cli.js
Restart=on-failure

[Install]
WantedBy=default.target
UNIT

sudo -u "$KOSHER_USER" systemctl --user daemon-reload
sudo -u "$KOSHER_USER" systemctl --user enable --now kosher-host.service || true

echo ""
echo "==> Optional outbound tunnel (pick ONE):"
echo "  Cloudflare: cloudflared tunnel --url http://127.0.0.1:8787"
echo "  Tailscale:  tailscale serve --bg --https=443 http://127.0.0.1:8787"
echo ""
echo "==> Optional helper SSH (owner consent):"
echo "  sudo apt install -y tailscale && sudo tailscale up"
echo "  Enable Tailscale SSH in admin console, then share node name with helper."
echo ""
echo "Pairing code: curl -s http://127.0.0.1:8787/api/pairing"
echo "Install Play Store Grok Bot in the emulator yourself via Stream view — never automated login."