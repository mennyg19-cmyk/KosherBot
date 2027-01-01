# Adding another Android app profile

Kosher Bot supports:

1. **`generic-stream`** — works with any app via the filtered **Stream** view only.
2. **Per-app profiles** — map accessibility/UI nodes to the native **Chat** view.

## Steps

1. Copy `profiles/grok-bot.yaml` to `profiles/your-app.yaml`.
2. Set `id`, `displayName`, and `packageName` (Android package id).
3. Set `mode`:
   - `chat` when selectors reliably find messages and buttons.
   - `stream-only` when UI is too dynamic or heavily graphical.
4. Fill `selectors` using `adb shell uiautomator dump` while the app is open on the emulator:
   - `id:com.example:id/resource_name`
   - `class:android.widget.Button`
5. Add a fixture under `fixtures/demo/` for CI/demo mode (optional but recommended).
6. Restart the host service. Admins can pick the profile in the PWA **Admin** tab (after PIN).

## Filtering

All profiles use the same **fail-closed** pipeline:

- Editable keyword list (`config/blocklist.json`, created on first admin save)
- Moderation layer (local heuristic by default; optional HTTP API via env vars)
- Stream frames: OCR + image safety hooks (blur on error)

Incoming user messages are filtered **before** relay to the emulator.

## Optional second AI check

Set on the host (not committed to git):

```bash
KOSHER_EXTRA_AI_URL=...
KOSHER_EXTRA_AI_KEY=...
```

Wire through `FilterPipeline` `extraAiCheck` in host config when enabling organization-specific policies.