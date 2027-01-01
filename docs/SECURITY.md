# Security

## What matters most

The emulator stays signed in to your Google and assistant accounts. **Whoever controls the home PC
controls those accounts, and can see everything unfiltered.** Keep it locked away, give nobody else
a login, and install nothing else on it.

Kosher Bot protects against bad content reaching the phone, strangers reaching the PC, and someone
with a paired phone trying to get around the filter. It does not protect against someone sitting at
the PC.

## Who can connect

- The host listens only on the PC itself. Phones come in through a tunnel the PC opens outwards.
- Pairing codes appear only on the PC. Each works once, for 5 minutes, and dies after 5 wrong tries.
- Each phone gets its own random key, sent in the first message and never in an address. The PC
  keeps only a hash. Keys are replaced regularly and expire.
- Removing a phone cuts it off at once.
- Requests from other websites are refused, both for pairing and for the live connection.

## The parent PIN

- There is no default. The host will not start until one is set.
- It is stored with scrypt. Wrong tries bring longer and longer lockouts that survive a restart.
- Parent access lasts 10 minutes, on that phone only.
- The built-in word list cannot be shortened from a phone.

## What is kept

| Where | What |
|-------|------|
| PC, readable only by the service | PIN hash, phone names and key hashes, your extra words |
| PC, in memory | When something was blocked and which check caught it. Never the text |
| iPhone | The phone's key. Messages and pictures are never saved |
| Inside the emulator | Your accounts and chats, as on any Android phone |

There is no service worker, so nothing is cached for offline use.

## On the PC

- The services run as `kosherbot`, which cannot log in or change the program.
- The host cannot reach the internet unless you set up a moderation service.
- Only `kosherbot` may talk to the emulator's control ports.
- The firewall refuses incoming connections. Tailscale adds its own rule for your Tailscale network,
  so limit who is in it.
- Downloads have pinned versions and checksums, except for these: Ubuntu packages, Tailscale
  (checked by signing key), and Android packages (fetched from Google by its own installer, without
  root).

## If something goes wrong

- **Phone lost:** `kosher revoke ID`, and change the PIN if it may have been seen.
- **PC stolen or touched by someone you do not trust:** from another device, sign out all sessions
  for Google and the assistant app and change both passwords.
- **Tunnel token leaked:** rotate it in the Cloudflare dashboard.

Please report security problems privately through GitHub's security advisories, not public issues.
