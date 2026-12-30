// Adapt only the two modules from this T3 server. Never rewrite app.asar or
// change the machine's global Node configuration.
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = dirname(process.argv[1]);
const host = new URL('./host-runtime.mjs', import.meta.url).href;
const modules = new Map();

function match(text, pattern, name) {
  const found = [...text.matchAll(pattern)];
  if (found.length !== 1) throw Error('Unsupported T3 server. Expected one ' + name + '.');
  return found[0];
}

function patch(pattern, marker, transform) {
  const files = readdirSync(dist).filter(name => pattern.test(name))
    .map(name => join(dist, name)).map(path => [path, readFileSync(path, 'utf8')])
    .filter(([, text]) => text.includes(marker));
  if (files.length !== 1) throw Error('Unsupported T3 server. Missing unique ' + marker + '.');
  const [path, text] = files[0];
  modules.set(pathToFileURL(path).href, transform(text) + '\nimport * as __ac from ' + JSON.stringify(host) + ';');
}

patch(/^server(?:-[\w-]+)?\.mjs$/, 'ThreadMessageIntake.dispatchCommand', text => {
  const [intake, cmd, service] = match(text,
    /ThreadMessageIntake\.dispatchCommand`\)\(function\*\([$\w]+,[$\w]+\)\{let ([$\w]+)=[^;]{1,350},([$\w]+)=yield\*[$\w]+;/g, 'message intake');
  const [, library] = match(text, /from"(\.\/Schema-[\w-]+\.mjs)"/g, 'Effect library');
  // The RPC has already checked the client's scopes and set createdBy.
  const hook = `const __action=__ac.readControl(${cmd});` +
    `if(__action)return yield*__ac.control(${cmd},__action,${service},__acEffect,AttachmentClaimError);`;
  return text.replace(intake, () => intake + hook) +
    '\nimport * as __acLibrary from "' + library + '";' +
    '\nconst __acEffect=Object.values(__acLibrary).find(x=>x?.runPromiseWith&&x?.gen);' +
    '\nif(!__acEffect)throw Error("Unsupported T3 Effect runtime");';
});

patch(/^runtimeLayer-[\w-]+\.mjs$/, 'subscribePromptSuggestion:', text => {
  const [update, event] = match(text, /if\(([$\w]+)\.type===`prompt_suggestion.updated`\)return /g, 'suggestion update');
  const [, clock, emit] = match(text,
    /yield\*([$\w]+),[$\w]+=[^;]{1,140};[^;]{1,100}yield\*([$\w]+)\([$\w]+,[$\w]+\)\(\{type:`thread.visit-recorded`/g, 'visit timestamp');
  const [visit, command, events] = match(text,
    /case`thread\.visit`:yield\*[$\w]+\(([$\w]+),([$\w]+)\);/g, 'visit handler');
  const [lock, store, cmd] = match(text,
    /yield\*([$\w]+)\.getThreadShell\([^;]{1,270};[^}]{1,120}\}(?=([$\w]+)\.type===`message.dispatch`&&\2\.restartContinuationOfRunId===void 0)/g, 'serialized dispatch');
  return text.replace(update, () => `${update}__ac.suggest(${event}),`)
    .replace(visit, () => `${visit}yield*__ac.acknowledge(${command},${emit}(${events},${command}),${clock});`)
    .replace(lock, () => `${lock}yield*__ac.guard(${cmd},${store},OrchestratorDispatchError);`);
});

registerHooks({
  load(url, context, next) {
    const source = modules.get(url);
    if (!source) return next(url, context);
    return { format: 'module', source, shortCircuit: true };
  },
});
