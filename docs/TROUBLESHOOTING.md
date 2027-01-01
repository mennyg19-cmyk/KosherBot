# Troubleshooting

Start here:

```bash
sudo systemctl status kosher-host kosher-emulator
sudo journalctl -u kosher-host -u kosher-emulator -n 50
```

| What you see | What to do |
|--------------|------------|
| `No parent PIN is set` | `kosher set-pin`, then `sudo systemctl start kosher-host` |
| `{"error":"wrong_host"}` in the browser | The PC does not know this address: `kosher set-url https://your.address` |
| The pairing code fails | Get a new one with `kosher pair`. Codes last 5 minutes and work once |
| Paired in Safari, but the Home Screen app asks again | They do not share a login. Pair in the Home Screen app |
| "Connecting to your home PC…" stays | Check that the PC is on and the tunnel is up: `tailscale status` or `systemctl status kosher-tunnel` |
| "Too many wrong tries" | Wait, or run `kosher reset-lockout` on the PC |
| "Waiting for the app at home to start" | The emulator is down or still starting. Look at `kosher-emulator` |
| The emulator will not start | `ls /dev/kvm`. If it is missing, turn on virtualization in the BIOS |
| The chat is empty, or the live screen keeps opening | The profile does not match the app version. See [ADD_APP.md](ADD_APP.md) |
| Every picture is hidden "because the picture safety check is not working" | Run the installer again. It fetches the image models |
| Everything in the chat is hidden | A moderation service is set but not answering. Check `/etc/kosher-bot/host.env` |
| Something harmless is hidden | The filter prefers hiding too much. Built-in words cannot be turned off from a phone |
| Something bad got through | Add the word in Parent controls, and report it privately without a screenshot |
| Hebrew cannot be typed | Not supported yet. Reading Hebrew works |
