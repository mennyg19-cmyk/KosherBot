#!/usr/bin/env bash
# Sets up Kosher Bot on a dedicated Ubuntu 22.04 or 24.04 PC. Running it again updates it.
#
#   git clone https://github.com/mennyg19-cmyk/KosherBot.git && cd KosherBot
#   sudo ./scripts/bootstrap.sh
#
# Then choose how the phone reaches this PC (see docs/SETUP.md):
#   sudo ./scripts/bootstrap.sh --tailscale
#   sudo ./scripts/bootstrap.sh --cloudflare
#
# Optional remote help, off unless you turn it on:
#   sudo ./scripts/bootstrap.sh --helper-ssh /path/to/helper-key.pub
#   sudo ./scripts/bootstrap.sh --remove-helper-ssh
set -euo pipefail
umask 022

NODE_VERSION=24.24.0
NODE_SHA256=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
CLOUDFLARED_VERSION=2026.12.2
CLOUDFLARED_SHA256=a260a36f2ca67f64f71c8cdfda0e1c7a5c8bc32c6da0bb186f4a3e4481a11ac9
ANDROID_TOOLS_BUILD=17093898
ANDROID_TOOLS_SHA256=c71a5ad028f8cd0ed744b0876beb0007f93d082a7ba3e215685bb2b6420da9d3
ANDROID_IMAGE=system-images/android-35/google_apis_playstore/x86_64
TAILSCALE_KEY=2596A99EAAB33821893C0A79458CA832957F5868

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPT=/opt/kosher-bot
ETC=/etc/kosher-bot
STATE=/var/lib/kosher-bot
SDK=$OPT/android-sdk
SERVICE_USER=kosherbot
HELPER_USER=kosher-helper
SSHD_CONF=/etc/ssh/sshd_config.d/10-kosher-bot.conf

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

# fetch URL SHA256 FILE
fetch() {
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum --check --status || die "Checksum mismatch: $1"
}

as_service() {
  runuser -u "$SERVICE_USER" -- env -i HOME="$STATE/android" LANG=C.UTF-8 TERM="${TERM:-dumb}" \
    PATH="$SDK/platform-tools:/usr/bin:/bin" ANDROID_HOME="$SDK" "$@"
}

check_system() {
  [[ $EUID -eq 0 ]] || die 'Run this with sudo.'
  [[ $(uname -m) == x86_64 ]] || die 'This needs a 64-bit Intel or AMD PC.'
  # shellcheck source=/dev/null
  . /etc/os-release
  [[ ${ID:-} == ubuntu && ${VERSION_ID:-} =~ ^(22|24)\.04$ ]] ||
    die 'This needs Ubuntu 22.04 or 24.04.'
}

install_packages() {
  say 'Installing Ubuntu packages'
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends \
    ca-certificates curl gpg iproute2 nftables openjdk-17-jre-headless sudo tesseract-ocr ufw \
    unattended-upgrades unzip xz-utils \
    libasound2-data libgl1 libnss3 libpulse0 libx11-6 libxcb1 libxcursor1 libxi6 libxkbcommon0
}

create_user() {
  getent group kvm >/dev/null || groupadd --system kvm
  id "$SERVICE_USER" &>/dev/null ||
    useradd --system --user-group --home-dir "$STATE/android" --shell /usr/sbin/nologin "$SERVICE_USER"
  install -d -m 0755 "$OPT"
  install -d -m 0750 -g "$SERVICE_USER" "$ETC"
  install -d -m 0700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$STATE" "$STATE/host" "$STATE/android"
  [[ -e $ETC/host.env ]] ||
    install -m 0640 -g "$SERVICE_USER" "$SOURCE/.env.example" "$ETC/host.env"
}

install_node() {
  [[ $("$OPT/node/bin/node" --version 2>/dev/null) == "v$NODE_VERSION" ]] && return
  say "Installing Node.js $NODE_VERSION"
  local name=node-v$NODE_VERSION-linux-x64
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz" "$NODE_SHA256" "$WORK/node.tar.xz"
  tar -xJf "$WORK/node.tar.xz" -C "$WORK" --no-same-owner
  rm -rf "$OPT/node"
  mv "$WORK/$name" "$OPT/node"
}

# Built as `nobody` and then copied in as root, so neither the build nor the running service can
# change the installed program.
build_app() {
  say 'Building Kosher Bot'
  local build=$WORK/build
  mkdir "$build"
  tar -C "$SOURCE" --exclude=node_modules --exclude=dist --exclude=.git --exclude='.env*' \
    --exclude=./models -cf - . | tar -C "$build" -xf - --no-same-owner
  if [[ -d $OPT/app/models ]]; then cp -r "$OPT/app/models" "$build/models"; fi
  chmod 0711 "$WORK"
  chown -R nobody:nogroup "$build"
  # shellcheck disable=SC2016
  runuser -u nobody -- env -i HOME="$build/.home" LANG=C.UTF-8 PATH="$OPT/node/bin:/usr/bin:/bin" \
    bash -euc 'cd "$1"
      npm ci --ignore-scripts --no-audit --no-fund
      npm run build
      npm run fetch-models
      npm prune --omit=dev --ignore-scripts --no-audit --no-fund
      rm -rf .home' _ "$build"
  rm -rf "$OPT/app.new"
  cp -r --no-preserve=ownership "$build" "$OPT/app.new"
  chmod -R u=rwX,go=rX "$OPT/app.new"
  rm -rf "$OPT/app.old"
  if [[ -d $OPT/app ]]; then mv "$OPT/app" "$OPT/app.old"; fi
  mv "$OPT/app.new" "$OPT/app"
  rm -rf "$OPT/app.old"
}

install_command() {
  cat >/usr/local/bin/kosher <<EOF
#!/bin/sh
# Runs a Kosher Bot command as its service user: kosher pair, kosher devices, kosher set-pin ...
[ "\$(id -u)" -eq 0 ] || exec sudo /usr/local/bin/kosher "\$@"
case "\${1:-help}" in start) echo 'Use: sudo systemctl start kosher-host' >&2; exit 2 ;; esac
cd /
exec runuser -u $SERVICE_USER -- env -i PATH=/usr/bin:/bin LANG=C.UTF-8 TERM="\${TERM:-dumb}" \\
  KOSHER_DATA_DIR=$STATE/host $OPT/node/bin/node $OPT/app/packages/host/dist/cli.js "\${@:-help}"
EOF
  chmod 0755 /usr/local/bin/kosher
}

COMMON_HARDENING='NoNewPrivileges=yes
CapabilityBoundingSet=
AmbientCapabilities=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native
UMask=0077'

install_services() {
  say 'Installing services'
  # Without a moderation service the host has no reason to reach the internet at all.
  local network='IPAddressDeny=any
IPAddressAllow=localhost'
  if grep -Eq '^KOSHER_MODERATION_URL=.' "$ETC/host.env"; then network=; fi

  cat >/etc/systemd/system/kosher-host.service <<EOF
[Unit]
Description=Kosher Bot host
Wants=kosher-emulator.service
Requires=kosher-adb-guard.service
After=kosher-adb-guard.service network.target
StartLimitIntervalSec=0

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
EnvironmentFile=$ETC/host.env
Environment=NODE_ENV=production HOME=$STATE/android
Environment=KOSHER_DATA_DIR=$STATE/host KOSHER_ADB_PATH=$SDK/platform-tools/adb
ExecStart=$OPT/node/bin/node $OPT/app/packages/host/dist/cli.js start
Restart=on-failure
RestartSec=5
# 78: a person has to do something first, such as choosing the PIN.
RestartPreventExitStatus=78
ReadWritePaths=$STATE
PrivateDevices=yes
ProtectProc=invisible
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
MemoryMax=3G
TasksMax=256
$network
$COMMON_HARDENING

[Install]
WantedBy=multi-user.target
EOF

  cat >/etc/systemd/system/kosher-emulator.service <<EOF
[Unit]
Description=Android emulator for Kosher Bot
Requires=kosher-adb-guard.service
After=kosher-adb-guard.service network-online.target
Wants=network-online.target
ConditionPathExists=$SDK/emulator/emulator
ConditionPathExists=$STATE/android/.android/avd/kosher.ini

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
SupplementaryGroups=kvm
Environment=HOME=$STATE/android ANDROID_HOME=$SDK
Environment=ANDROID_SDK_ROOT=$SDK ANDROID_EMULATOR_HOME=$STATE/android/.android
ExecStart=$SDK/emulator/emulator -avd kosher -port 5554 -no-window -no-audio -no-boot-anim \\
  -no-snapshot -no-metrics -gpu swiftshader_indirect -camera-back none -camera-front none
Restart=on-failure
RestartSec=15
TimeoutStopSec=60
ReadWritePaths=$STATE/android
InaccessiblePaths=$STATE/host $ETC
DevicePolicy=closed
DeviceAllow=/dev/kvm rw
$COMMON_HARDENING

[Install]
WantedBy=multi-user.target
EOF

  # adb listens on loopback with no password of its own, so any program on this PC could drive the
  # signed-in phone and skip the filter. Only the service user may connect to it.
  cat >"$ETC/adb-guard.nft" <<EOF
table inet kosher_bot
delete table inet kosher_bot
table inet kosher_bot {
  chain output {
    type filter hook output priority 0; policy accept;
    oifname "lo" tcp dport { 5037, 5554, 5555, 8554 } meta skuid != "$SERVICE_USER" reject with tcp reset
  }
}
EOF
  cat >/etc/systemd/system/kosher-adb-guard.service <<EOF
[Unit]
Description=Keep other programs away from the Kosher Bot emulator
Before=kosher-host.service kosher-emulator.service
After=nftables.service ufw.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f $ETC/adb-guard.nft
ExecReload=/usr/sbin/nft -f $ETC/adb-guard.nft

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable kosher-adb-guard.service kosher-host.service kosher-emulator.service
  systemctl restart kosher-adb-guard.service
}

enable_firewall() {
  say 'Turning on the firewall'
  if [[ -n $(ss -Htn state established '( sport = :22 )') ]] &&
    ! ufw status | grep -Eq '(^| )22(/tcp)? .*ALLOW|OpenSSH.*ALLOW'; then
    warn 'Someone is connected over SSH, so the firewall was left alone to avoid cutting them off.
         From the PC itself, run: sudo ufw default deny incoming && sudo ufw enable'
    return
  fi
  ufw default deny incoming
  ufw default allow outgoing
  ufw --force enable
}

choose_pin() {
  if grep -q '"salt"' "$STATE/host/state.json" 2>/dev/null; then return; fi
  say 'Choose the parent PIN'
  echo 'It opens the live screen and the parent controls. Keep it from whoever this protects.'
  /usr/local/bin/kosher set-pin
}

install_android() {
  say 'Installing the Android emulator'
  if [[ ! -x $SDK/cmdline-tools/latest/bin/sdkmanager ]]; then
    fetch "https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_TOOLS_BUILD}_latest.zip" \
      "$ANDROID_TOOLS_SHA256" "$WORK/android.zip"
    unzip -q "$WORK/android.zip" -d "$WORK/android"
    install -d "$SDK/cmdline-tools"
    mv "$WORK/android/cmdline-tools" "$SDK/cmdline-tools/latest"
    chown -R root:root "$SDK"
  fi
  local tools=$SDK/cmdline-tools/latest/bin
  if [[ ! -d $SDK/$ANDROID_IMAGE || ! -x $SDK/emulator/emulator ]]; then
    echo "This downloads about 2 GB of Google's Android software under these terms:"
    echo '  https://developer.android.com/studio/terms'
    local answer
    read -rp 'Type yes to accept them: ' answer
    [[ $answer == yes ]] || die 'The emulator was not installed. Run this again when ready.'
  fi
  systemctl stop kosher-emulator.service
  # Google's installer fetches and runs more tools of its own, so it does not get to be root.
  mkdir -p "$WORK/android-home"
  chmod 0711 "$WORK"
  chown -R nobody:nogroup "$SDK" "$WORK/android-home"
  runuser -u nobody -- env -i HOME="$WORK/android-home" LANG=C.UTF-8 PATH=/usr/bin:/bin \
    "$tools/android" --no-metrics --sdk="$SDK" sdk install platform-tools emulator "$ANDROID_IMAGE"
  chown -R root:root "$SDK"
  chmod -R u+rwX,go+rX,go-w "$SDK"

  # The emulator trusts this key when it first starts, so it has to exist before then.
  as_service mkdir -p "$STATE/android/.android"
  [[ -e $STATE/android/.android/adbkey ]] ||
    as_service "$SDK/platform-tools/adb" keygen "$STATE/android/.android/adbkey"
  [[ -e $STATE/android/.android/avd/kosher.ini ]] ||
    as_service "$tools/avdmanager" create avd -n kosher -k "${ANDROID_IMAGE//\//;}" -d pixel_6 </dev/null
}

install_all() {
  [[ -e /dev/kvm ]] ||
    warn 'Virtualization is off. Turn on VT-x or AMD-V in the BIOS, or the emulator cannot run.'
  install_packages
  create_user
  install_node
  build_app
  install_command
  install_services
  enable_firewall
  choose_pin
  systemctl restart kosher-host.service
  install_android
  systemctl restart kosher-emulator.service kosher-host.service
  say 'Done'
  cat <<'EOF'
Next, let the phone reach this PC. Tailscale is the more private choice:
  sudo ./scripts/bootstrap.sh --tailscale
  sudo ./scripts/bootstrap.sh --cloudflare
Then get a pairing code with: kosher pair
EOF
}

need_install() {
  [[ -x /usr/local/bin/kosher ]] || die 'Install Kosher Bot first: sudo ./scripts/bootstrap.sh'
}

setup_tailscale() {
  need_install
  say 'Installing Tailscale'
  # shellcheck source=/dev/null
  . /etc/os-release
  local keyring=/usr/share/keyrings/tailscale-archive-keyring.gpg
  curl --proto '=https' -fsSL -o "$WORK/tailscale.gpg" \
    "https://pkgs.tailscale.com/stable/ubuntu/$VERSION_CODENAME.noarmor.gpg"
  local primary
  primary="$(gpg --homedir "$WORK" --show-keys --with-colons "$WORK/tailscale.gpg" 2>/dev/null |
    awk -F: '$1 == "pub" { want = 1 } $1 == "fpr" && want { print $10; want = 0 }')"
  [[ $primary == "$TAILSCALE_KEY" ]] || die 'The Tailscale signing key is not the expected one.'
  install -m 0644 "$WORK/tailscale.gpg" "$keyring"
  echo "deb [signed-by=$keyring] https://pkgs.tailscale.com/stable/ubuntu $VERSION_CODENAME main" \
    >/etc/apt/sources.list.d/tailscale.list
  apt-get update -q
  apt-get install -yq tailscale
  tailscale up
  # `serve` is visible only to your own Tailscale network. `funnel` would be public; do not use it.
  tailscale serve --bg http://127.0.0.1:8787
  local name
  name="$(tailscale status --json | "$OPT/node/bin/node" -p \
    'JSON.parse(require("fs").readFileSync(0, "utf8")).Self.DNSName.replace(/\.$/, "")')"
  kosher set-url "https://$name"
  say "On the iPhone, open https://$name"
}

setup_cloudflare() {
  need_install
  say "Installing cloudflared $CLOUDFLARED_VERSION"
  fetch "https://github.com/cloudflare/cloudflared/releases/download/$CLOUDFLARED_VERSION/cloudflared-linux-amd64.deb" \
    "$CLOUDFLARED_SHA256" "$WORK/cloudflared.deb"
  dpkg -i "$WORK/cloudflared.deb"
  echo 'In the Cloudflare dashboard, create a tunnel whose service is http://127.0.0.1:8787'
  local host token
  read -rp 'Its public hostname (for example kosher.example.com): ' host
  read -rsp 'Its token (not shown): ' token
  echo
  [[ $host && $token ]] || die 'Both are needed.'
  kosher set-url "https://$host"
  (umask 077 && printf '%s' "$token" >"$ETC/cloudflared-token")
  cat >/etc/systemd/system/kosher-tunnel.service <<EOF
[Unit]
Description=Cloudflare tunnel for Kosher Bot
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
LoadCredential=token:$ETC/cloudflared-token
ExecStart=/usr/bin/cloudflared --no-autoupdate tunnel run --token-file %d/token
Restart=always
RestartSec=5
PrivateDevices=yes
ProtectProc=invisible
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallFilter=@system-service
$COMMON_HARDENING

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable kosher-tunnel.service
  systemctl restart kosher-tunnel.service
  say "On the iPhone, open https://$host"
}

add_helper() {
  need_install
  local key=${1:-}
  [[ -r $key ]] || die 'Give the helper public key file: --helper-ssh /path/to/key.pub'
  if [[ $(grep -c . "$key") -ne 1 ]] || ! ssh-keygen -lf "$key" &>/dev/null ||
    ! grep -Eq '^(ssh-ed25519|sk-ssh-ed25519@openssh\.com|ssh-rsa|ecdsa-sha2-nistp[0-9]+) ' "$key"; then
    die 'That file must hold exactly one SSH public key.'
  fi
  ip link show tailscale0 &>/dev/null || die 'Helper access works only over Tailscale. Set it up first.'
  ufw status | grep -q '^Status: active' || die 'Turn on the firewall first: sudo ufw enable'

  echo 'The helper will be able to log in to this PC from your Tailscale network, without sudo.'
  echo 'Password logins over SSH will be turned off for everyone on this PC.'
  local answer
  read -rp 'Type yes to go on: ' answer
  [[ $answer == yes ]] || die 'Nothing was changed.'

  # In place before the server is installed, so it never runs with password logins on.
  install -d -m 0755 /etc/ssh/sshd_config.d
  cat >"$SSHD_CONF" <<EOF
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
Match User $HELPER_USER
  AllowTcpForwarding no
  AllowStreamLocalForwarding no
  AllowAgentForwarding no
  X11Forwarding no
  PermitTunnel no
EOF
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -yq openssh-server
  sshd -t
  id "$HELPER_USER" &>/dev/null || useradd --create-home --shell /bin/bash "$HELPER_USER"
  usermod -aG systemd-journal "$HELPER_USER"
  install -d -m 0700 -o "$HELPER_USER" -g "$HELPER_USER" "/home/$HELPER_USER/.ssh"
  install -m 0600 -o "$HELPER_USER" -g "$HELPER_USER" "$key" "/home/$HELPER_USER/.ssh/authorized_keys"
  ufw allow in on tailscale0 to any port 22 proto tcp comment 'kosher helper'
  systemctl reload-or-restart ssh
  say "The helper can connect with: ssh $HELPER_USER@$(tailscale ip -4)"
  echo 'To end access: sudo ./scripts/bootstrap.sh --remove-helper-ssh'
}

remove_helper() {
  if id "$HELPER_USER" &>/dev/null; then
    pkill -KILL -u "$HELPER_USER" || true
    userdel --remove "$HELPER_USER" 2>/dev/null
  fi
  ufw delete allow in on tailscale0 to any port 22 proto tcp || true
  # The settings file stays: it only turns password logins off.
  say 'The helper can no longer log in.'
  echo 'If nobody else uses SSH on this PC, also run: sudo apt-get remove openssh-server'
}

check_system
case "${1:-}" in
  '') install_all ;;
  --tailscale) setup_tailscale ;;
  --cloudflare) setup_cloudflare ;;
  --helper-ssh) add_helper "${2:-}" ;;
  --remove-helper-ssh) remove_helper ;;
  *) die "Unknown option: $1" ;;
esac
