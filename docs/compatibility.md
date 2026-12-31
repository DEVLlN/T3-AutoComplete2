# Compatibility and troubleshooting

[Back to T3 AutoComplete²](../README.md)

## Tested versions

| Frontend | What was verified |
| --- | --- |
| T3 Nightly `0.1.16-nightly.20261211.6081` | Fixed counts and unlimited runs with Codex and GPT-6.3 Astra. A paired web client started a two-send run and disconnected before both sends. A stop command also worked during a reply. |
| T3 Nightly `0.1.19-nightly.20261227.6898` | Frontend build |
| Custom frontend based on T3 Nightly `0.1.19-nightly.20261227.6898` | Composer patch applied to a separate copy |

For background sends, Nightly 0.1.16 was checked with an isolated, read-only client using simulated commands and suggestions. Sends were intercepted before provider dispatch. The live provider checks above covered the original foreground behavior.

T3 AutoComplete² depends on T3’s native composer, Tab suggestion, thread data and Send controls. Custom frontends must be self-contained, with an `index.html` at the root and no symlinks.

## Installation

**The builder reports an existing output directory.** Choose a new directory, such as `./dist-next`, outside the source frontend. Keep the working version until you’ve tried the new one.

**The builder reports an unsupported T3 build.** Start from the original app archive or unmodified frontend. The builder checks for specific parts of the compiled T3 interface and stops when it cannot identify them reliably. If the original still fails, include the T3 version, frontend version, operating system and exact error in a bug report. Remove private paths, credentials and chat content.

**The skill is missing from the paired client.** Run the builder on the computer running Codex. By default it installs `~/.codex/skills/autocomplete/SKILL.md`. If you set `CODEX_HOME`, it uses `$CODEX_HOME/skills/autocomplete/SKILL.md`. Check the builder’s message for the actual path. A conflicting skill is left untouched. Refresh T3 and check the selected provider’s skill list.

## During a run

**The counter stays still.** Check that the current environment has **Suggest next prompt** enabled. Clear or save any draft and remove attachments. Wait for T3 to offer a suggestion and make the normal Send button available. The frontend cannot generate a suggestion on its own.

**A paired command gets a reply but the counter never appears.** Check that the custom desktop frontend was connected to the same environment before you sent the command. Open the target thread to see its counter. Commands from before the connection are ignored. A model reply alone cannot confirm that auto-send started.

**You need to stop immediately.** Click the desktop counter or enter `/ac stop`. Use T3’s own interrupt control if you also want to cancel a reply already in progress.

## What gets installed

- [The builder](../build.mjs) copies the web client, patches the composer and thread data bundles in the output directory and adds an import map. It does not rewrite the installed app.
- [The composer](../src/composer.mjs) manages the per-thread counter, accepts native suggestions and marks automatic sends in the message ID. [The stylesheet](../src/composer.css) uses that marker to distinguish them in chat.
- [Background handling](../src/background.mjs) watches T3’s thread updates. When you switch away, it checks the original thread’s draft and latest completed run before sending through T3’s native turn command. Runs stay in memory.
- [The skill](../skills/autocomplete/SKILL.md) contains Markdown instructions. The open desktop frontend reads new user commands from T3’s thread data. The skill has no executable helper or independent access to Tab suggestions.
