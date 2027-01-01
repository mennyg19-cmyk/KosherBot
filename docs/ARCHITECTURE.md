# Architecture

```mermaid
flowchart LR
  subgraph phone [iPhone PWA]
    Chat[Chat view]
    Stream[Stream view]
    Admin[Admin PIN]
  end
  subgraph home [Ubuntu home PC]
    Host[Kosher Host]
    Filter[Filter pipeline]
    Prof[App profiles]
    Adb[adb / scrcpy / uiautomator]
    Emu[Android emulator Play image]
    App[Grok Bot APK]
  end
  Tunnel[Cloudflare or Tailscale outbound]
  phone --> Tunnel --> Host
  Host --> Filter
  Host --> Prof
  Host --> Adb --> Emu --> App
  Filter --> Host
```

## Components

| Piece | Role |
|--------|------|
| `apps/pwa` | Installable PWA; Chat + Stream + Admin |
| `packages/host` | Fastify HTTP/WS, pairing, sessions, demo/live |
| `packages/filter` | Keywords, moderation, image/OCR hooks |
| `packages/shared` | Wire protocol types |
| `profiles/*.yaml` | Per-app UI mapping |
| `scripts/bootstrap.sh` | Ubuntu one-shot install |

## Data flow (outbound from app)

1. Emulator screen + accessibility tree captured.
2. Text and frames pass `FilterPipeline` (fail closed).
3. Profile maps safe UI text → `chat_state` messages.
4. Unsafe or complex UI → blurred `stream_frame`.
5. PWA renders native bubbles and choice buttons.

## Data flow (inbound from user)

1. PWA sends `client_input` (text, tap, choice).
2. Host filters text **before** `adb input` / tap injection.
3. Approvals always require user action on Stream (no auto-accept).

## Multi-app

- `generic-stream.yaml` — stream-only for any package.
- Additional YAML profiles enable Chat view when selectors are stable.

## Demo mode

`KOSHER_MODE=demo` serves fixtures from `fixtures/demo/` with no emulator.