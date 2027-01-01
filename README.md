# Kosher Bot

Use an Android assistant app (first: **Grok Bot**) from an iPhone, with crude, sexual, violent and
profane content filtered out. A PC at home runs the real app. The phone sees only what passes the
filter there, and anything that cannot be checked stays hidden.

This is an independent project. It is not made by or affiliated with xAI.

| Path | What it is |
|------|------------|
| [apps/pwa](apps/pwa) | The iPhone web app |
| [packages/host](packages/host) | The service on the home PC |
| [packages/filter](packages/filter) | Text and picture checks |
| [profiles](profiles) | How to read each Android app |
| [scripts/bootstrap.sh](scripts/bootstrap.sh) | Ubuntu installer |

## Try the demo

Needs Node 22.12 or newer. No emulator is needed.

```bash
sudo apt install tesseract-ocr unzip
npm ci --ignore-scripts
npm run build
npm run fetch-models
npm run demo
```

Open `http://127.0.0.1:8787`. The pairing code and parent PIN are printed in the terminal and are
new each time.

## Use it for real

Follow [docs/SETUP.md](docs/SETUP.md). Read [docs/SECURITY.md](docs/SECURITY.md) first: the home PC
stays signed in to your real accounts, so it matters who can touch it.

## More

- [How it works](docs/ARCHITECTURE.md)
- [Security review and what is still untested](docs/REPORT.md)
- [Adding another app](docs/ADD_APP.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

This repository is public. Never commit keys, tokens, PINs or screenshots of real chats.
