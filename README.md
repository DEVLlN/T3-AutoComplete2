<img src="assets/icon.svg" width="64" height="64" alt="">

# AutoCompleT3^2

Auto-send the suggested next prompt that T3 Code normally inserts when you press **Tab**. AutoCompleT3^2 builds on the bundled T3 frontend or a compatible custom frontend such as T3DotCode.

## Use it

1. In T3 settings, turn on **Suggest next prompt** for the environment and use a provider that supplies suggestions.
2. In the thread composer, choose **Fixed turns** and enter a count, or choose **Unlimited**.
3. Click **Start auto-send**. Click **Stop auto-send** to cancel. Fixed mode shows the remaining count.

Auto-send starts off and runs in the selected composer. Changing threads or reloading clears the active session. Auto-send uses the normal T3 Send action only when the native suggestion can fill an empty composer. It skips drafts with other sendable content and attempts each run’s suggestion at most once. Unlimited mode can keep starting provider turns while that composer is open.

## Build and install

Use Node.js 22 or newer. Supply the original frontend build folder or the installed T3 desktop `app.asar`. Keep its adjacent `app.asar.unpacked` folder available if present.

```sh
node build.mjs '/path/to/frontend-or-app.asar' '/path/to/new/AutoCompleT3-squared-Frontend'
```

In T3 Code, open **View → Use Custom Frontend…**, select the output folder, and choose **Trust and Use**. To switch back, select your original frontend folder or use **View → Restore Bundled Frontend**. [T3 custom frontend guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md)

The builder copies the existing frontend, then adds the composer controls and connects them to the native Tab suggestion and Send button. It checks for the expected composer structure and stops if it has changed. Build a fresh copy after updating T3 or your base frontend. The current build supports T3 Nightly `0.1.19-nightly.20261227.6898` and T3DotCode `v1.8.0` built for that version.
