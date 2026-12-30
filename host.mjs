// Start the installed CLI with the AutoComplete extension for this process only.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const [, , app, ...args] = process.argv;
if (!app || app === '--help') {
  console.log('Usage: node host.mjs "/Applications/T3 Code.app" [t3 serve flags]');
  process.exit(app ? 0 : 1);
}
const contents = resolve(app, 'Contents');
const executables = readdirSync(join(contents, 'MacOS')).filter(name => name.startsWith('T3 Code'));
if (executables.length !== 1) throw Error('Expected a T3 Code macOS app bundle.');
const cli = join(contents, 'Resources/app.asar/apps/server/dist/bin.mjs');
const preload = new URL('./src/host-loader.mjs', import.meta.url);
// Never default to the profile already in use by T3 Desktop.
const home = process.env.T3CODE_HOME || join(homedir(), '.t3-autocomplete');
const child = spawn(join(contents, 'MacOS', executables[0]), [
  '--import', preload.href, cli, 'serve', ...args,
], { env: { ...process.env, T3CODE_HOME: home, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1); });
