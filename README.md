# ![T3 AutoComplete²](assets/banner.png)

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#controls">Controls</a> ·
  <a href="#paired-devices">Paired devices</a> ·
  <a href="docs/compatibility.md">Compatibility &amp; troubleshooting</a>
</p>

**T3 AutoComplete² is a custom frontend for T3 Code that sends Tab suggestions for you.** You can build it from T3’s bundled frontend or add it to a copy of another [compatible custom frontend](docs/compatibility.md#tested-versions).

Type `/ac 2` to send the next two suggestions and leave the third for you. Choose a different limit or let it run until you stop it.

<p align="center">
  <img src="assets/demo.webp" width="560" alt="T3 sends two suggestions and leaves the third in the composer. Choosing Undo on the first message asks the agent to revert only the spacing change.">
</p>

Switch chats while a run continues in its original thread. AutoComplete² uses T3’s suggestions, provider, permissions and billing. No separate server, API key or background service is required.

## Install

Install **Node.js 22+** on the computer running Codex. Clone this repository or choose **Code → Download ZIP** and extract it. Open a terminal in the repository folder and run one of the commands below. Use a new output folder.

**Bundled T3 Code on macOS**

```sh
node build.mjs "/Applications/T3 Code.app/Contents/Resources/app.asar" ./dist
```

Use the exact name of your installed app. On Windows or Linux, pass the path to `resources/app.asar` and keep `app.asar.unpacked` beside it.

**Existing custom frontend**

Point the builder at the built frontend folder containing `index.html`. It must use T3’s native composer, Tab suggestions, thread data and Send controls.

```sh
node build.mjs "/path/to/Frontend" ./dist
```

The [builder](build.mjs) creates a separate copy and installs the [paired-device skill](skills/autocomplete/SKILL.md) in your local Codex profile. It preserves the original frontend and updates only an unmodified copy of the previous bundled skill. Append `--no-skill` to skip skill installation.

1. Save your drafts. In T3 Code, choose **View → Use Custom Frontend…** and select the output folder printed by the builder.
2. Review the prompt and choose **Trust and Use**.
3. Enable **Settings → Threads → Suggest next prompt**. Open an existing thread and try `/ac 1`.

## Controls

![The ⇥ button beside the model picker opens the auto-send controls over the composer.](assets/composer.png)

Click **⇥** beside the model picker. A preset starts immediately. For a custom limit, type a number or use **−** and **+**, then press **Enter** or click **Start**. The button shows how many sends remain. Click it again to stop.

| Desktop command | What happens |
| --- | --- |
| `/autocomplete` | Opens the picker or stops an active run |
| `/ac N` | Auto-sends for N turns |
| `/ac inf` | Continues until you stop it |
| `/ac stop` | Prevents further automatic sends |

Replace `N` with a whole number from **1 to 9,999,999**. You can also use `/autocomp` or `/autocomplete` in place of `/ac`. Unlimited also accepts `infinite`, `infinity`, `unlimited` and `∞`.

> [!IMPORTANT]
> A visible suggestion can send immediately. Each send starts a normal provider turn and can use credits or trigger tools under the thread’s current permissions. Stopping auto-send leaves the current reply running.

Auto-sent messages have a thin solid outline and a small Tab icon (⇥). Queued messages keep T3’s dashed outline.

Hover over an auto-sent message or focus its actions and choose **Undo auto-send** beside Edit and Copy. On touchscreens, tap the curved arrow below the message. This stops auto-send in that thread and asks the agent to revert only that prompt’s changes. T3 queues the request behind any running turn and leaves your draft intact. A checkmark means T3 accepted the request. Check the agent’s reply for the result.

The frontend waits if T3 offers no suggestion, if you have a draft or if context is attached. Return to the original thread to see the remaining count or stop the run. Reloading or quitting the frontend ends all runs.

## Paired devices

Keep **one desktop window** running T3 AutoComplete², awake and connected. On your paired device, open the thread you want to control. The desktop can show a different chat.

Select **/skill:autocomplete** and enter a turn count, or type a command below. Replace `N` with a whole number from **1 to 9,999,999**.

| Paired command | Action |
| --- | --- |
| `$autocomplete N` | Auto-send for N turns |
| `$autocomplete inf` | Run until stopped |
| `$autocomplete stop` | Stop automatic sends |

Once T3 receives your command, you can close the paired client. A new manual message in that thread ends a paired run. Commands sent while the desktop is disconnected won’t replay when it reconnects.

Desktop slash commands run locally. **Paired commands go through the model**, so even a stop request can use a turn. The limit counts only the automatic follow-ups. While the skill is enabled, paired users can request runs in any existing thread they can message in a connected environment, including chats you aren’t viewing.

Tested with a paired web client at phone size. Native iOS and Android apps remain unverified.

## Update or remove

After a T3 or custom frontend update, rebuild from the updated original into a new folder and select it in T3. See [tested versions and troubleshooting](docs/compatibility.md).

To switch back, select your previous frontend or choose **View → Restore Bundled Frontend**. To remove the paired skill, verify that the installed file matches [this project’s skill](skills/autocomplete/SKILL.md), then remove its `autocomplete` folder and refresh T3. The `--no-skill` option skips installation and leaves previously installed skills in place.
