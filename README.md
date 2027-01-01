# Kosher Bot

Self-hosted, **fail-closed** filtering layer that lets you use Android assistant apps (first target: **Grok Bot**, `ai.x.grok.bot`) from an **iPhone PWA**, without crude, sexual, violent, or profane content reaching the screen.

## What’s in the repo

| Path | Purpose |
|------|---------|
| [apps/pwa](apps/pwa) | Installable iPhone web app (Chat + Stream + Admin) |
| [packages/host](packages/host) | Home PC service (pairing, WebSocket, demo/live) |
| [packages/filter](packages/filter) | Keyword, moderation, image safety pipeline |
| [profiles](profiles) | Grok Bot + generic stream profiles |
| [scripts/bootstrap.sh](scripts/bootstrap.sh) | Ubuntu one-line install |
| [docs](docs) | Setup, security, adding apps |

## Quick demo (no emulator)

```bash
npm install
npm run build
npm run demo
```

Open `http://127.0.0.1:8787`, pair with the **6-digit code** printed in the terminal, try Chat (fixture includes a blocked “Murder mystery” choice).

## Production path

1. Run [docs/SETUP.md](docs/SETUP.md) on an Ubuntu LTS PC with KVM.
2. Install Grok Bot in a Play Store emulator image yourself via **Stream**.
3. Reach the host over **Cloudflare Tunnel** or **Tailscale** (outbound-only).
4. Change the default admin PIN (`0000`).

## Security

Public repo — **never commit secrets**. See [docs/SECURITY.md](docs/SECURITY.md).

## Status

See [docs/REPORT.md](docs/REPORT.md) for verification scope and hardware-only testing.