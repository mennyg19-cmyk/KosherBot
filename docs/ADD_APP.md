# Adding or fixing an app profile

A profile tells the host where an app keeps its messages and which of its screens need the live
view. `generic-stream.yaml` works with any app, but only through the live screen and the parent PIN.

## Look at the app

With the app open on the screen you care about, on the home PC:

```bash
sudo -u kosherbot HOME=/var/lib/kosher-bot/android \
  /opt/kosher-bot/android-sdk/platform-tools/adb exec-out uiautomator dump /dev/tty
```

The output holds whatever is on the screen, so do not post it anywhere.

## Write the profile

Copy `profiles/grok-bot.yaml`. Selectors are `id:` plus the full `resource-id`, or `class:` plus the
class name.

| Key | Points to |
|-----|-----------|
| `messageList` | The scrolling list. Text outside it is never shown as chat |
| `userBubble`, `assistantBubble` | The text of one message |
| `choiceButton` | Buttons inside the list |
| `inputField`, `sendButton` | Where the host types and what it presses |

Under `screens`, list what the chat cannot show. `text` must match a whole label, and labels inside
messages are ignored, so nothing the assistant says can open the live screen. An app screen that
matches nothing and has no message box counts as unknown, which also opens it.

Run `sudo ./scripts/bootstrap.sh` to install the change. A parent can then pick the app in Parent
controls.

## Check it

- Chat messages and buttons appear, each once and in order.
- The live screen stays locked in the chat, and while the keyboard is open.
- Each approval, sign-in and vault screen opens it, and leaving that screen locks it.
- A message that says "Approve" does not open it.
