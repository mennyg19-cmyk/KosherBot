# How it works

```mermaid
flowchart LR
  subgraph phone [iPhone]
    PWA[Kosher Bot web app]
  end
  subgraph home [Home PC, all on loopback]
    Tunnel[Tailscale or cloudflared]
    Host[Host]
    Gate[Live screen lock]
    Filter[Filter]
    Emu[Android emulator with the real app]
  end
  PWA <-->|outbound tunnel| Tunnel <--> Host
  Host --> Gate --> Filter
  Host <-->|adb: read screen, tap, type| Emu
```

| Piece | Job |
|-------|-----|
| `packages/shared` | The messages the phone and host exchange |
| `packages/filter` | Decides whether text or a picture may be shown |
| `packages/host` | Pairing, PIN, the lock, and talking to the emulator |
| `apps/pwa` | Draws what the host sends. Makes no safety decisions |
| `profiles/*.yaml` | Where an app keeps its messages, and which screens need the live view |

## From the app to the phone

1. About once a second the host reads the accessibility tree and decides which screen is showing:
   chat, sign-in, approval, vault, permission, unknown, or another app.
2. **Chat:** it takes out the messages and buttons, filters each one, and sends only those that
   pass. The rest become "Hidden". `Relay` is the only code that sends app content to a phone.
3. **Any other screen in the app:** it opens the live screen and sends filtered pictures.

## The live screen lock

`StreamGate` in the host holds the lock. While it is shut no picture is taken or sent.

| Opens | Shuts |
|-------|-------|
| A sign-in, approval, vault, permission or unknown screen appears | That screen is gone |
| A parent enters the PIN and asks for it (that phone only) | 90 seconds pass without a tap |
| | 15 minutes pass after a parent opened it, or parent access ends |
| | The screen cannot be read |

Another app, such as a browser or the launcher, does not open it. That needs the PIN. If a picture
is still being checked when the lock shuts, it is thrown away.

## The filter

**Text** is folded to plain letters first, which undoes look-alike alphabets, invisible characters,
accents, number swaps and letters spaced apart. It is then matched against the built-in and parent
word lists, checked for risky phrases, and optionally sent to a moderation service.

**Pictures** go through four local checks:

1. Tesseract reads the words, which go through the text filter.
2. NudeNet looks for nudity.
3. CLIP compares the picture with descriptions of sexual, violent and crude scenes.
4. Photographs are painted over, whatever the other checks say.

If a check is missing, fails or takes too long, the whole frame is hidden.

## From the phone to the app

The phone can send a tap, some text, or a choice it was shown. Nothing else reaches the emulator.

- A tap names the frame it was aimed at. It is refused if that frame is old, hidden or locked.
- Text is filtered, then typed. Only English letters, numbers and punctuation work for now.
- A choice is found again on the current screen before it is pressed.

`DeviceBridge` has only these actions, so there is no way to ask for a shell command. Kosher Bot
never approves, signs in or accepts anything itself.

## Demo mode

`npm run demo` swaps the emulator for a script in `fixtures/demo`. Everything else, including the
filter and the lock, is the same code.
