# Kosher Bot — delivery report

## Architecture summary

See [ARCHITECTURE.md](./ARCHITECTURE.md). Monorepo: **filter** library, **host** service (Fastify + WebSocket), **PWA** (React + Vite), **profiles**, **bootstrap**, **fixtures**.

## Verified in this environment

| Area | Status |
|------|--------|
| Keyword filter + context exceptions | Unit tests pass (`packages/filter`) |
| Fail-closed moderation paths | Unit tests pass |
| PIN hashing / pairing timing-safe compare | Unit tests pass (`packages/host`) |
| TypeScript build (all packages + PWA) | `npm run build` |
| Demo host + filtered fixture chat | `npm run demo` |
| PWA pairing → WebSocket with session token | Manual / scripted smoke |

## Requires real home PC hardware

- KVM-accelerated Android emulator with **Play Store** image
- `scrcpy` / `adb` frame capture at 1–2 s latency
- `uiautomator` dumps matching `profiles/grok-bot.yaml` selectors for your app version
- Outbound **Cloudflare Tunnel** or **Tailscale Serve** to iPhone Safari
- Google / Grok sign-in performed by user in Stream view

## Risks and limitations

1. **UI selectors** for Grok Bot are illustrative; app updates may require profile tweaks → fall back to Stream.
2. **Image NSFW** uses pluggable providers; default stub **fails closed** (blur) until a local model or API is configured on the host.
3. **Physical access** to the home PC bypasses filtering for someone using the emulator directly.
4. **Session tokens** in `localStorage` on iPhone — mitigated by pairing + HTTPS; “Forget this device” clears token.
5. Default admin PIN **0000** must be changed for real deployments.
6. Optional HTTP moderation sends text to a **third-party API** only when operator configures env vars (never in repo).

## Demo artifacts

Screenshots of the PWA in demo mode:

![Chat demo](/opt/cursor/artifacts/pwa-demo-chat.png)

![Stream demo](/opt/cursor/artifacts/pwa-demo-stream.png)