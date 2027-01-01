# Security notes

## Threat model (practical)

Kosher Bot assumes:

- The **home PC is physically controlled** by the family (locked room / cabinet).
- The PC stays **signed in** to Google and the assistant app by design.
- The iPhone is the child’s or student’s daily device.

Kosher Bot **reduces risk of inappropriate content on the phone**; it does **not** turn the home PC into a high-assurance vault against a determined adult attacker.

## Network

- **No inbound firewall rules** required: tunnels (Cloudflare, Tailscale) are **outbound-only** from the PC.
- Pairing uses a **short-lived 6-digit code**; successful pairing issues a **random session token** stored on the phone.
- WebSocket connections **require** a valid session token (query param). Unauthenticated sockets do not receive chat data.
- **Rate limiting** on HTTP routes reduces brute force on pairing.

## Secrets

- **Never commit** API keys, tunnel tokens, or pairing secrets to this public repo.
- Optional moderation API keys live in **environment variables** on the host only.
- Default admin PIN is `0000` — **change it** before production use.

## Approvals and sign-in

- The system **does not** auto-accept OAuth, payment, vault, or permission dialogs.
- Users must use **Stream** view and tap themselves.

## Filter philosophy (fail closed)

If keyword, moderation, OCR, or image checks **error or time out**, content is **hidden or blurred**, not shown.

## Helper access

Remote helpers (install tech) should use **Tailscale SSH** with the **owner’s explicit consent** in the Tailscale admin console — not shared passwords in chat.

## Logs

Filter logs on the host store **redacted snippets** only. Full message text is not retained by default.