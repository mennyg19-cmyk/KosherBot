# Setup

You need a PC you can leave on at home, an iPhone, and a little comfort with typing commands.

**The PC:** Intel or AMD, made in the last ten years or so, with 16 GB of memory and a 128 GB SSD.
Use it for nothing else, give nobody else an account on it, and keep it somewhere locked.

## 1. Turn on virtualization

In the BIOS, turn on **Intel VT-x** or **AMD-V** (sometimes called SVM). In Windows you can check
under Task Manager → Performance → CPU → Virtualization.

## 2. Install Ubuntu

Install **Ubuntu 24.04** from [ubuntu.com](https://ubuntu.com/download/desktop). This erases the
PC. Turn on disk encryption if you can type its password after a power cut. Choose a strong login
password.

## 3. Install Kosher Bot

```bash
sudo apt install git
git clone https://github.com/mennyg19-cmyk/KosherBot.git
cd KosherBot
sudo ./scripts/bootstrap.sh
```

It asks you to choose a **parent PIN** of 6 to 12 digits and to accept Google's Android terms.
There is no default PIN. Keep it from whoever the filter is for.

## 4. Let the phone reach the PC

Nothing on your router needs to change. Pick one:

**Tailscale (recommended).** Only phones signed in to your Tailscale network can even see the PC.
Install the Tailscale app on the iPhone too.

```bash
sudo ./scripts/bootstrap.sh --tailscale
```

**Cloudflare.** Works without an app on the phone, but the address is on the public internet, so
pairing is all that protects it. You need your own domain on Cloudflare. In its dashboard create a
tunnel whose service is `http://127.0.0.1:8787`, then:

```bash
sudo ./scripts/bootstrap.sh --cloudflare
```

Do not use `tailscale funnel` or a temporary `trycloudflare.com` address.

## 5. Pair the iPhone

1. Open the address in Safari, then Share → **Add to Home Screen**.
2. Open **Kosher Bot** from the Home Screen. Pair there, not in Safari: the two do not share a
   login.
3. On the PC run `kosher pair` and type the code into the phone. It works once, for 5 minutes.

## 6. Install the assistant app

1. On the phone: menu → **Parent controls** → PIN → **Open live screen**.
2. Open the Play Store, sign in to Google, and install **Grok Bot**.
3. Open it and sign in.

You do all the signing in. Kosher Bot never does, and never stores those passwords. If a sign-in
opens in a browser it needs the parent PIN again, because browsers stay locked.

## 7. Check the profile

The names in `profiles/grok-bot.yaml` are placeholders until someone checks them against the real
app. Until then the chat may stay empty and the live screen may open more often than it should.
Follow [ADD_APP.md](ADD_APP.md), then run the installer again.

## Everyday commands

| Command | Does |
|---------|------|
| `kosher pair` | Shows a code to add a phone |
| `kosher devices` | Lists paired phones |
| `kosher revoke ID` | Removes a phone at once |
| `kosher set-pin` | Changes the parent PIN |
| `kosher reset-lockout` | Clears a lockout after wrong PINs |
| `sudo systemctl status kosher-host kosher-emulator` | Shows whether it is running |

Settings are in `/etc/kosher-bot/host.env`. After changing them, or to update Kosher Bot, run:

```bash
git pull
sudo ./scripts/bootstrap.sh
```

## Letting someone help remotely

Off unless you turn it on. Ask the helper for their **public** SSH key, save it as `helper.pub`, and
share this PC with them in the Tailscale admin console.

```bash
sudo ./scripts/bootstrap.sh --helper-ssh helper.pub
sudo ./scripts/bootstrap.sh --remove-helper-ssh     # when they are done
```

They get an account without `sudo` that cannot reach the emulator. This turns off SSH passwords for
everyone on the PC. Do not give them `sudo` unless you would trust them with your accounts.
