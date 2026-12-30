# ![T3 AutoComplete²](assets/banner.png)

<p align="center"><em>Your Tab key has never been more grateful.</em></p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#controls">Controls</a> ·
  <a href="#paired-devices">Paired devices</a> ·
  <a href="docs/compatibility.md">Compatibility &amp; troubleshooting</a>
</p>

**T3 AutoComplete² sends T3 Code’s Tab suggestions for you.** Type `/ac 2` to send the next two suggestions and leave the third for you. Choose a different limit or let it run until you stop it.

<p align="center">
  <img src="assets/demo.webp" width="560" alt="A two-turn run answers two bookshop questions, then leaves the next Tab suggestion in the composer.">
</p>

The custom frontend uses T3’s own suggestion and Send controls. It runs in the open thread with your existing provider, permissions and billing. No separate server, API key or background service is required.

## Install

Install **Node.js 22+** on the computer running Codex. Clone this repository or choose **Code → Download ZIP** and extract it. Open a terminal in the repository folder and run one of the commands below. Use a new output folder.

**Bundled T3 Code on macOS**

```sh
node build.mjs "/Applications/T3 Code.app/Contents/Resources/app.asar" ./dist
```

Use the exact name of your installed app. On Windows or Linux, pass the path to `resources/app.asar` and keep `app.asar.unpacked` beside it.

**Existing custom frontend**, including T3DotCode

```sh
node build.mjs "/path/to/Frontend" ./dist
```

The [builder](build.mjs) creates a separate copy and installs the [paired-device skill](skills/autocomplete/SKILL.md) in your local Codex profile. It preserves the original frontend and existing skills. Append `--no-skill` to skip skill installation.

1. Save your drafts. In T3 Code, choose **View → Use Custom Frontend…** and select the output folder printed by the builder.
2. Review the prompt and choose **Trust and Use**.
3. Enable **Settings → Threads → Suggest next prompt**. Open an existing thread and try `/ac 1`.

## Controls

![The repeat button beside the model picker opens the auto-send controls over the composer.](assets/composer.png)

Click the repeat button beside the model picker. A preset starts immediately. For a custom limit, type a number or use **−** and **+**, then press **Enter** or click **Start**. The button shows how many sends remain. Click it again to stop.

| Desktop command | What happens |
| --- | --- |
| `/autocomplete` | Opens the picker or stops an active run |
| `/ac 2` | Sends the next two suggestions |
| `/ac inf` | Continues until you stop it |
| `/ac stop` | Prevents further automatic sends |

Use `/ac`, `/autocomp` or `/autocomplete` with any whole number from **1 to 9,999,999**. Unlimited also accepts `infinite`, `infinity`, `unlimited` and `∞`.

> [!IMPORTANT]
> A visible suggestion can send immediately. Each send starts a normal provider turn and can use credits or trigger tools under the thread’s current permissions. Stopping auto-send leaves the current reply running.

Automatic messages have a tinted bubble and a repeat icon. The frontend waits if T3 offers no suggestion, if you have a draft or if context is attached. Switching threads or reloading ends the run.

## Paired devices

Keep the same thread open in **one desktop window** with an empty composer. From a standard T3 client paired to that environment, select **/skill:autocomplete** and enter a count, or type the command directly.

| Paired command | Action |
| --- | --- |
| `$autocomplete 2` | Send two suggestions |
| `$autocomplete inf` | Run until stopped |
| `$autocomplete stop` | Stop automatic sends |

Once the desktop counter appears, you can close the paired client. The desktop must stay awake with the thread open. A new manual message ends a paired run.

Desktop slash commands run locally. **Paired commands go through the model**, so even a stop request can use a turn. The limit counts only the automatic follow-ups. Anyone who can send messages to that thread from a paired client can request a run while the skill is enabled.

Tested with a paired web client at phone size. Native iOS and Android apps remain unverified.

## Update or remove

After a T3 or custom frontend update, rebuild from the updated original into a new folder and select it in T3. See [tested versions and troubleshooting](docs/compatibility.md).

To switch back, select your previous frontend or choose **View → Restore Bundled Frontend**. To remove the paired skill, verify that the installed file matches [this project’s skill](skills/autocomplete/SKILL.md), then remove its `autocomplete` folder and refresh T3. The `--no-skill` option skips installation and leaves previously installed skills in place.
