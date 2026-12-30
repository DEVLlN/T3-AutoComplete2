# ![T3 AutoComplete²](assets/banner.png)

*Your Tab key has never been more grateful.*

T3 AutoComplete² accepts T3 Code’s **Tab** suggestion and sends it as your next message. Choose a turn limit or let it run until you stop it.

## Install

Use Node.js 22 or newer. Run one command from this repository on the computer running Codex. Choose a new output folder.

The builder also installs the [paired-device skill](skills/autocomplete/SKILL.md) in `$CODEX_HOME/skills/autocomplete/` (default `~/.codex/skills/autocomplete/`). It leaves existing skills and local edits untouched. Add `--no-skill` at the end of the command to skip installation.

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

The custom frontend handles these commands locally. Use the skill below from a paired client running standard T3.

## Paired phones

Use your existing T3 pairing. The builder installs the Markdown skill automatically. If you use a separate Codex profile, set `CODEX_HOME` to that profile when you build. Selecting an already-built folder in T3 does not install files on another computer.

1. Keep the same thread open in **one** T3 AutoComplete² desktop window with **Suggest next prompt** enabled. Leave the composer empty.
2. On your paired device, select **/skill:autocomplete**, type `2` and send. You can also type `$autocomplete 2` directly. Once the desktop counter appears, you can close the phone.
3. Use `$autocomplete inf` for unlimited sends or `$autocomplete stop` to stop. The desktop stop button also works.

The skill request goes to the model and can cost a turn, including for stop requests. The count covers only the automatic follow-ups. The frontend reads the new user command and sends T3’s next Tab suggestions. It waits if none appear. A new manual turn, switching threads or reloading ends the paired run.

Anyone who can send messages to that thread from a paired client can request a run while the skill is enabled. Each send uses the thread’s existing permissions and provider credits. Remove the skill folder and refresh T3 to disable paired commands.

Tested with two clients connected to the same Nightly desktop server. The stock web client at phone size started a run and disconnected before both automatic sends. Native iOS and Android apps remain unverified.

<details>
<summary>Alternative for stock clients without an open desktop frontend</summary>

On macOS, launch T3’s server from this repository. Use the name of your installed app. The following example enables T3’s LAN access for devices on a trusted network.

```sh
node host.mjs "/Applications/T3 Code.app" --lan
```

1. Keep the Mac awake and the terminal running. Use the pairing details T3 prints to connect to **this host** with permission to operate threads. A phone paired only to your usual desktop server won’t see the extension.
2. Configure your provider and enable **Suggest next prompt** on this host. Open an existing thread and send a normal prompt.
3. During a reply or when a Tab suggestion is ready, type `/ac 10` and send it. You can close the phone once the host accepts the command. Stock clients don’t add a menu or counter.
4. Send `/ac stop` in the same thread to prevent further sends. The current reply can finish. Sending a regular message, stopping the thread or restarting the host also ends auto-send.

The aliases, counts and unlimited options above work on the host. A bare `/ac` stops auto-send. Each send uses the thread’s model and permissions and can incur charges. The host waits for provider suggestions and cannot see unsent drafts on other devices. Use one auto-send session per thread.

The launcher loads the extension in memory and leaves the installed app unchanged. It defaults to a separate profile in `~/.t3-autocomplete` unless you set `T3CODE_HOME` or pass `--base-dir`. Never run two servers against the same profile. Omit `--lan` for local use. Press **Ctrl+C** to shut down.

The separate host was tested on macOS with `0.1.16-nightly.20261211.6081` and a paired stock web client. It depends on T3’s server internals and checks for compatible modules at startup.

</details>

## Compatibility

The builder adds T3 AutoComplete² to a copy of your frontend. It requires T3’s native composer, suggestion and Send controls. Custom builds must be self-contained, with `index.html` at the root and no symlinks.

Fixed turns and Unlimited were tested in T3 Nightly `0.1.16-nightly.20261211.6081` with Codex running GPT-6.3 Astra. The builder was also verified with T3 Nightly `0.1.19-nightly.20261227.6898` and T3DotCode `v1.8.0` for that version.

After updating T3 or your custom frontend, build from the updated original into a new folder and select it in T3.
