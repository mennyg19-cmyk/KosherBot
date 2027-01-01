# Kosher Bot setup (non-technical guide)

Kosher Bot lets you use the **Grok Bot** Android app from your **iPhone** through a **safe, filtered** web app you install on your Home Screen. A small computer at home runs the real Android app; your phone never talks to Google or xAI directly.

## What you need

### Best option: old Windows PC (~$0 if you already have one)

- Intel i3/i5 (or similar), **8–16 GB RAM**, **128–256 GB SSD**
- **Virtualization** enabled in BIOS (see below)
- **Wired Ethernet** to your router (Wi‑Fi works but Ethernet is more reliable)

### Backup option: Raspberry Pi + old Android phone

- Raspberry Pi 4/5 with Ubuntu, plus an Android **9+** phone running the app
- Uses **stream-only** mode (no native chat rebuild). Slower but cheaper.

You also need:

- An **iPhone** with Safari (for “Add to Home Screen”)
- A **Google account** you trust on the home PC only (you sign in yourself; Kosher Bot never stores your password)

## Part 1 — Check virtualization (Windows, before Ubuntu)

1. Open **Task Manager** → **Performance** → **CPU**.
2. Look for **Virtualization: Enabled**.
3. If it says **Disabled**, restart into BIOS/UEFI and enable **Intel VT-x** or **AMD-V**, then save.

## Part 2 — Install Ubuntu from Windows

1. Download **Ubuntu LTS** (24.04 or 22.04) from [ubuntu.com](https://ubuntu.com/download/desktop).
2. Use **Rufus** to write the ISO to a USB stick (8 GB+).
3. Boot the PC from USB → **Install Ubuntu** → erase disk (only on the dedicated PC!).
4. Create your user password. Enable **install updates** when asked.
5. Log in and connect **Ethernet**.

## Part 3 — One bootstrap command

Open **Terminal** on Ubuntu and run (replace the URL with this repository’s `main` branch raw script when published):

```bash
curl -fsSL https://raw.githubusercontent.com/mennyg19-cmyk/KosherBot/main/scripts/bootstrap.sh | bash
```

Or, if you already cloned the repo:

```bash
cd ~/kosher-bot && ./scripts/bootstrap.sh
```

This installs:

- Android platform tools (`adb`, `scrcpy`)
- KVM / emulator prerequisites
- Node.js and the **Kosher Bot host service**
- A background service on port **8787**

When it finishes, get a **pairing code**:

```bash
curl -s http://127.0.0.1:8787/api/pairing
```

Write down the **6-digit code**.

## Part 4 — Reach your PC from the iPhone (no router changes)

Pick **one** free outbound tunnel (install on the Ubuntu PC):

**Cloudflare Tunnel (quick test):**

```bash
sudo apt install cloudflared
cloudflared tunnel --url http://127.0.0.1:8787
```

Copy the `https://….trycloudflare.com` URL.

**Tailscale (nice for families):**

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale serve --bg --https=443 http://127.0.0.1:8787
```

Open the HTTPS URL Tailscale shows on your iPhone (with Tailscale app installed).

## Part 5 — Pair the iPhone

1. On iPhone Safari, open your tunnel URL.
2. Enter the **pairing code** from the PC.
3. Tap **Add to Home Screen** → name it **Kosher Bot**.

## Part 6 — Install Grok Bot (you do this, not automation)

1. On the Ubuntu PC, create an Android emulator with a **Google Play** system image (Android Studio or `avdmanager`).
2. Start the emulator (KVM accelerated).
3. On the iPhone, open Kosher Bot → **Stream** tab.
4. Sign in to **Google Play** and install **Grok Bot** (`ai.x.grok.bot`) yourself.
5. Sign in to Grok inside the app yourself.

Kosher Bot **never** auto-taps approvals, vault prompts, or sign-in buttons.

## Part 7 — Parent / admin PIN

On first boot the host uses PIN **`0000`** unless you set:

```bash
export KOSHER_ADMIN_PIN='your-pin'
```

Add that to `~/.config/systemd/user/kosher-host.service` under `[Service]`, then:

```bash
systemctl --user daemon-reload && systemctl --user restart kosher-host
```

Use **Admin** in the PWA to edit blocked words and view **redacted** filter logs.

## Demo mode (no emulator)

On a laptop for testing:

```bash
cd kosher-bot && npm install && npm run build && npm run demo
```

Open `http://127.0.0.1:8787`, pair with the printed code.

See [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) and [SECURITY.md](./SECURITY.md).