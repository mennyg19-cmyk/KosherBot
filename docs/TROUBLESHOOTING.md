# Troubleshooting

## Pairing code does not work

- Codes expire after **10 minutes**. Run `curl -s http://127.0.0.1:8787/api/pairing` on the PC for a fresh code.
- Each successful pair invalidates the old code.
- Ensure phone and PC clocks are roughly correct (automatic time on both).

## iPhone shows “offline”

- Tunnel URL must be **HTTPS** (Cloudflare / Tailscale Serve).
- Check host: `curl -s http://127.0.0.1:8787/health`
- Restart: `systemctl --user restart kosher-host`

## Emulator not visible in Stream

- Verify `adb devices` lists the emulator.
- Install `scrcpy` and test: `scrcpy --no-audio`
- Live capture pipeline is configured in `packages/host/src/emulator-bridge.ts` (see host logs).

## Chat view empty but Stream works

- UI selectors in `profiles/grok-bot.yaml` may not match your app version.
- Use **generic-stream** profile temporarily.
- Capture a new `uiautomator dump` and update selectors.

## Everything blocked / “safety check unavailable”

- Fail-closed mode hides content when moderation HTTP is misconfigured.
- Remove invalid `KOSHER_MODERATION_*` env vars or supply valid keys.
- Check Admin → filter logs (redacted).

## KVM / emulator slow

- Confirm virtualization in BIOS.
- Add user to `kvm` group: `sudo usermod -aG kvm $USER` (log out/in).

## PWA won’t install

- Use **Safari** → Share → **Add to Home Screen**.
- `manifest` icons require PNG; run `npm run build` in `apps/pwa` (generates icons).