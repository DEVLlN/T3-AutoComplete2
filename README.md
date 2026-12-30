# ![T3 AutoComplete²](assets/banner.png)

*Your Tab key has never been more grateful.*

T3 AutoComplete² accepts T3 Code’s **Tab** suggestion and sends it as your next message. Choose a turn limit or let it run until you stop it.

## Install

Use Node.js 22 or newer. From this repository, run one command with the path to your current frontend. The output folder must be new.

**Custom frontend** such as T3DotCode

```sh
node build.mjs "/path/to/Frontend" ./dist
```

**Bundled T3 Code** on macOS

```sh
node build.mjs "/Applications/T3 Code.app/Contents/Resources/app.asar" ./dist
```

Use your installed app’s name. On Windows and Linux, use the path to `resources/app.asar`. Keep `app.asar.unpacked` beside it.

Save your drafts. In **View → Use Custom Frontend…**, select the folder printed by the command and choose **Trust and Use**. To switch back, select your original folder or choose **View → Restore Bundled Frontend**. [T3 custom frontend guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md)

## Auto-send

![Auto-send settings over the prompt field, aligned with the repeat icon beside the model picker](assets/composer.png)

1. Enable **Settings → Threads → Suggest next prompt** in the environment you use.
2. In an existing thread, click the repeat icon next to the model picker.
3. Select **1**, **3**, **5**, **10**, or **∞** (Unlimited) to begin immediately. For a custom count, click the number and type a replacement or use **+** or **−**. Click **Start** in the bottom right or press **Enter** to confirm. A visible suggestion can send right away.
4. Click the stop button to end the session. It shows the remaining turns or **∞**.

Each automatic send starts a normal provider turn. Its chat bubble has a subtle tint and a repeat icon. The marker stays with the message after a reload, without adding anything to the prompt. Manually accepted Tab suggestions keep their normal bubbles.

If the provider offers no suggestion, auto-send waits. A draft or attached context blocks automatic sending. Switching threads or reloading ends the session.

## Slash commands

In an existing thread, type `/` and tap **/autocomplete**. The shortcuts `/ac` and `/autocomp` work the same way. To start directly, type a space and a whole number from 1 to 9,999,999 after the command, then press Send.

| Command | Action |
| --- | --- |
| `/autocomplete` | Open the turn picker, or stop an active run |
| `/ac 1`, `/ac 2`, `/ac 3` | Start with one, two or three turns |
| `/autocomp 9999999` | Start with the maximum turn count |
| `/ac inf`, `/ac infinity`, `/ac infinite` | Continue until stopped. `∞` and `unlimited` also work |
| `/ac stop` | Stop auto-send |

Commands run locally. On mobile, open the frontend built with T3 AutoComplete². Selecting it on a desktop does not install it on a separate mobile client.

## Compatibility

The builder adds T3 AutoComplete² to a copy of your frontend. It requires T3’s native composer, suggestion and Send controls. Custom builds must be self-contained, with `index.html` at the root and no symlinks.

Fixed turns and Unlimited were tested in T3 Nightly `0.1.16-nightly.20261211.6081` with Codex running GPT-6.3 Astra. The builder was also verified with T3 Nightly `0.1.19-nightly.20261227.6898` and T3DotCode `v1.8.0` for that version.

After updating T3 or your custom frontend, build from the updated original into a new folder and select it in T3.
