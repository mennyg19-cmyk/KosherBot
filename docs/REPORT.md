# Security review

A review of the first version of this project, what was changed, and what nobody has tested yet.

## Findings

| # | Severity | What was wrong | Status |
|---|----------|----------------|--------|
| 1 | Critical | Anyone with the web address could fetch a fresh pairing code and pair | Fixed. Codes come only from a command on the PC |
| 2 | Critical | The parent PIN was 0000 by default, weakly hashed, with unlimited tries | Fixed. No default, scrypt, growing lockouts that survive restarts |
| 3 | Critical | Live screen pictures were sent marked "safe" with no check. The picture check and word reading were stubs | Fixed. Four local checks run, and any failure hides the frame |
| 4 | High | Pictures were sent whenever the live screen was asked for | Fixed. The host keeps it locked and decides when it opens |
| 5 | High | Look-alike letters, invisible characters, number swaps and spaced letters got past the word list | Fixed for these. See remaining risks |
| 6 | High | A malformed moderation reply counted as safe, and a half-filled setup silently turned the service off | Fixed. Both now block |
| 7 | High | Pairing codes could be guessed over the live connection without limit | Fixed. A code dies after 5 wrong tries and works once |
| 8 | High | The phone's key was in the web address, where logs record it | Fixed. It is sent in the first message |
| 9 | High | Other websites could use the host through a visitor's browser | Fixed. Host and origin are checked for requests and live connections |
| 10 | High | The host listened on every network interface | Fixed. Loopback only |
| 11 | High | The installer piped downloads into a root shell, without checking them | Fixed. Versions and checksums are pinned |
| 12 | High | The service ran as the owner's own login | Fixed. It has its own locked-down user |
| 13 | High | 11 known-vulnerable packages, 3 of them critical | Fixed. `npm audit` finds none |
| 14 | High | Any program on the PC could drive the signed-in emulator through adb | Fixed. Only the service user can connect |
| 15 | Medium | A paired phone could not be removed, and parent access lasted as long as the pairing | Fixed. Removal is immediate, parent access lasts 10 minutes |
| 16 | Medium | Saving the word list from a phone erased the built-in words | Fixed. Phones can only add |
| 17 | Medium | The filter log kept up to 40 characters of blocked text | Fixed. It keeps the time and the check, never text |
| 18 | Medium | Messages from phones were not validated, and a profile name could become a file path | Fixed. Strict shapes, and only known profiles |
| 19 | Medium | Button labels were not tied to their message, so a press could hit something else | Fixed. The button is found again before it is pressed |
| 20 | Medium | An exception for "toy" switched off violence checks for the whole sentence | Fixed |
| 21 | Medium | No content security policy or other protective headers | Fixed |
| 22 | Medium | The service worker could keep app data on the phone | Fixed. There is none |
| 23 | Low | Errors could reach the phone with internal details | Fixed |
| 24 | Low | The app icons were broken files | Fixed |
| 25 | Low | CI used movable action versions and default permissions | Fixed |

## What was tested

- Automated tests cover the filter, lock, pairing, PIN, origin checks, input limits and adb quoting.
  The picture tests use the real models.
- The demo was driven in Chrome at iPhone size: pairing, a hidden choice, a refused message, an
  approval opening and relocking the live screen, the PIN, and adding a word. No picture arrived
  while it was locked.
- Eleven pictures of nudity, war and handguns, placed in an app screen, were all hidden. Of eleven
  harmless ones, two were hidden as well.
- The installer ran from start to finish on Ubuntu 24.04, with systemd and the firewall replaced by
  stand-ins. The adb rule was loaded for real: another user was refused and the service user was not.

- The installed Android image was started without hardware virtualization, which is far too slow to
  use. It was enough to show that the emulator accepts the installer's adb key, that text with shell
  characters arrives unchanged, that screenshots work, and that a real screen dump is read and
  recognised as "not the app". Tapping and typing on real Android were not tried.

## Not tested, because it needs the real PC, phone or accounts

- The Grok Bot app. **The names in its profile are guesses.** Until they are checked, the chat may
  be empty and the live screen may open too often.
- The emulator with hardware virtualization, and how quickly pictures arrive there.
- The services under real systemd, the firewall, and restarting after a power cut.
- Tailscale and Cloudflare end to end, and the helper's SSH login.
- iPhone Safari, the Home Screen app, dictation and the on-screen keyboard.
- Google Play sign-in. Google may ask for extra checks on an emulator.

## Remaining risks

- **No filter catches everything.** The word list is mostly English, with a few Hebrew words. A bad
  word cut into pieces of two or more letters can pass, and so can innuendo. Pictures with unusual
  styles, flat cartoons most of all, can fool the models.
- Words in pictures are read as English unless you add languages, and decorative lettering can be
  misread.
- The live screen also shows things inside the app that are not chat. A parent who opens it can
  reach the browser and Play Store, filtered picture by picture.
- A tap can land on something that changed in the second or two since the picture was taken. Be
  careful when approving things.
- Anyone at the PC, or with `sudo` on it, sees everything and controls the accounts.
- With Cloudflare, the address is public. Strangers can slow pairing down for everyone, since all
  visitors share one limit, or use up a code before you do. They cannot get a code.
- The phone's key is in the browser's storage. Someone with the unlocked phone can use it until it
  is removed.
- NudeNet is licensed AGPL-3.0. It is downloaded during install and is not in this repository. Get
  advice before offering Kosher Bot as a service to others.
