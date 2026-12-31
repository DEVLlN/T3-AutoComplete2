import { createHash } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const thread = 'data-autocomplet3-thread';
const run = 'data-autocomplet3-run';
const send = 'data-autocomplet3-send';

function onlyMatch(source, pattern, feature) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Unsupported T3 build. Expected one ${feature}, found ${matches.length}.`);
  return matches[0];
}

function patchCommands(source, { scope, formRef, replace, pendingAttachments, toast }) {
  // Reuse T3's slash ranking, keyboard navigation, and touch selection.
  const options = onlyMatch(source,
    /\{composerTrigger:([$\w]+),environmentId:[^{}]+?compactSlashCommandAvailable:([$\w]+),[^{}]+?modelMentions:[$\w]+\}=/g,
    'slash menu options');
  const menu = onlyMatch(source,
    /\{composerTrigger:[$\w]+,environmentId:[^{}]+?compactSlashCommandAvailable:[$\w]+,[^{}]+?modelMentions:[$\w]+\},/g,
    'slash menu input');
  source = source.replace(menu[0], () => `{autoForm:${scope}&&${formRef},${menu[0].slice(1)}`)
    .replace(options[0], () => `{autoForm:__acForm,${options[0].slice(1)}`);
  const [model] = onlyMatch(source, /\{id:`slash:model`,type:`slash-command`,command:`model`,label:`\/model`,description:[^)]*\)\}/g, 'slash menu');
  source = source.replace(model, () =>
    `${model},...(__acForm&&${options[2]}?[__autoCompleT3Item(__acForm,${options[1]}.query)]:[])`);
  const [select, item, clear, snapshot, close] = onlyMatch(source,
    /if\(([$\w]+)\.command===`model`\)\{([$\w]+\([\w$]+\.rangeStart,[\w$]+\.rangeEnd,``,\{expectedText:([$\w]+)\.value\.slice\([^)]+\),focusEditorAfterReplace:!1\}\))&&\(([$\w]+)\(null\),/g,
    'slash selection');
  source = source.replace(select, () =>
    `if(${item}.id==="slash:autocomplete"){if(/^\\/\\S*$/.test(${snapshot}.value)&&${clear}){${close}(null);${item}.select()}return}${select}`);

  // Typed commands, including the mobile Send button, must never reach the provider.
  const [submission, result, prompt, event] = onlyMatch(source,
    /let ([$\w]+)=[$\w]+\(\{(?:resolve:[$\w]+,)?prompt:([$\w]+)\.current,submissionTarget:[$\w]+,event:([$\w]+),onSend:/g,
    'composer submission');
  const start = `let ${result}=`;
  return source.replace(submission, () =>
    `${start}__autoCompleT3Command(${formRef}.current,${prompt}.current,${replace},${pendingAttachments},${event},${toast})??${submission.slice(start.length)}`);
}

// Reuse the native message action button, tooltip and scoped send callback.
async function patchTimeline(folder, chat, moduleFile) {
  const [, file] = onlyMatch(chat, /from"\.\/(ReadOnlyThreadTimeline-[\w-]+\.js)"/g, 'timeline module');
  const source = await readFile(join(folder, file), 'utf8');
  if (!source.includes('.onSendAppMessage') || !chat.includes('onSendAppMessage:')) {
    throw Error('Unsupported T3 thread messaging.');
  }
  const edit = onlyMatch(source, /\$_tree:`Edit from here`/g, 'timeline edit action');
  const component = source.slice(source.lastIndexOf('function ', edit.index), source.indexOf('}var ', edit.index));
  const [, react, context] = onlyMatch(component,
    /\{turnCount:[\w$]+,messageId:[\w$]+\}=[\w$]+,[\w$]+=\(0,([\w$]+)\.use\)\(([\w$]+)\)/g, 'timeline context');
  const [, button] = onlyMatch(component,
    /\.jsx\)\(([\w$]+),\{type:`button`,size:`xs`,variant:`ghost`/g, 'message action button');
  const [, tooltip] = onlyMatch(component,
    /\.jsx\)\(([\w$]+),\{render:[\w$]+,label:[\w$]+,children:/g, 'message action tooltip');

  // Both timeline layouts render this slot even without an edit checkpoint.
  let count = 0;
  const patched = source.replace(/typeof ([\w$]+)==`number`&&\(0,([\w$]+)\.jsx\)\([\w$]+,\{turnCount:\1,messageId:([\w$]+)\.message\.id\}\)/g,
    (original, turns, jsx, row) => {
      count++;
      const message = row + '.message';
      const undo = `(0,${jsx}.jsx)(__acUndo,{message:${message}},${message}.id)`;
      return `${message}.id.startsWith("autocomplet3-")?(0,${jsx}.jsxs)(${jsx}.Fragment,{children:[${undo},${original}]}):${original}`;
    });
  if (count !== 2) throw Error('Unsupported T3 user message actions.');
  const output = `import { useUndoAction as __acAction } from "./${moduleFile}";
function __acUndo({message}) {
  return __acAction(${react}, ${react}.use(${context}), ${button}, ${tooltip}, message);
}
${patched}`;
  const name = 'autocomplet3-timeline-' + createHash('sha256').update(output).digest('hex').slice(0, 16) + '.js';
  await writeFile(join(folder, name), output, { flag: 'wx' });
  return { [`/assets/${file}`]: `/assets/${name}` };
}

function patchComposer(source, moduleFile) {
  const binding = onlyMatch(source,
    /\{composerDraftTarget:[$\w]+,environmentId:([$\w]+),canOperateThread:([$\w]+),[^{}]+?routeKind:([$\w]+),[^{}]+?activeThreadId:([$\w]+),activeThread:([$\w]+),activeThreadRuns:/g,
    'thread binding');
  const [, environmentId, canOperate, routeKind, threadId, activeThread] = binding;
  const [, dismissed, dismissalKey] = onlyMatch(source,
    /([\w$]+)=new Set\(\1\)\.add\(([\w$]+)\([\w$]+,[\w$]+\.runId\)\)/g, 'dismissed suggestions');
  // T3 emits either an inline Tab handler or a call to its handler factory.
  const [suggestionProps, handler] = onlyMatch(source,
    /"aria-label":[$\w]+\(\{\$_hash:`[^`]+`,\$_tree:`Use suggested prompt`\}\),[^{}]*?onClick:([^{}]+|\(\)=>\{[^{}]+\}),children:\[/g,
    'Tab suggestion');
  const args = handler.match(/^[$\w]+\(([$\w]+),([$\w]+),([$\w]+)\)$/) ??
    handler.match(/^\(\)=>\{let [$\w]+=[$\w]+\(([$\w]+),([$\w]+)\.current\);[$\w]+!==null&&([$\w]+)\(0,0,[$\w]+\)\}$/);
  if (!args) throw Error('Unsupported T3 Tab handler.');
  const [, suggestionText, promptRef, replace] = args;
  source = source.replace(suggestionProps, () =>
    `ref:__autoCompleT3Suggestion(${suggestionText},()=>${promptRef}.current),${suggestionProps}`);

  // Use the translated label from the same component to exclude queue, steer and resume.
  const label = onlyMatch(source, /\{\$_hash:`[^`]+`,\$_tree:`Submit message`\}/g, 'normal send label');
  const sendStart = source.lastIndexOf('function(', label.index);
  const sendEnd = source.indexOf('function ', label.index);
  if (sendStart < 0 || sendEnd < 0) throw Error('Could not locate the T3 send component.');
  const [, translate] = onlyMatch(source.slice(sendStart, label.index),
    /([$\w]+)\([$\w]+\?\{\$_hash:`[^`]+`,\$_tree:`Resume thread`/g, 'send label translator');
  const control = onlyMatch(source.slice(label.index, sendEnd),
    /"aria-label":([$\w]+),"aria-busy":[$\w]+,children:\[/g, 'normal send control');
  const sendPosition = label.index + control.index;
  const marker = `"${send}":${control[1]}===${translate}(${label[0]})||void 0,`;
  source = source.slice(0, sendPosition) + marker + source.slice(sendPosition);

  const form = onlyMatch(source,
    /(let |\?\()([$\w]+)=\(0,([$\w]+)\.jsxs\)\(`form`,\{ref:([$\w]+),onSubmit:[^{}]*?"data-chat-composer-form":`true`,[^{}]*?children:\[/g,
    'composer form');
  const [, prefix, result, jsx, formRef] = form;
  const dispatch = onlyMatch(source, /\.didDispatch\?\(/g, 'successful submission');
  const composer = source.slice(binding.index, dispatch.index);
  const [, pendingAttachments] = onlyMatch(composer, /\.hasSendableContent\|\|([$\w]+),/g, 'pending attachments');
  const refs = composer.matchAll(/(?:let |,)([$\w]+)=\(0,[$\w]+\.useRef\)\(null\)/g);
  if (dispatch.index > form.index || !Array.from(refs).some(([, name]) => name === formRef)) {
    throw Error('Could not bind the native submission to this composer.');
  }
  source = source.replace(dispatch[0], () => `${dispatch[0]}__autoCompleT3Dispatch(${formRef}.current),`);

  // T3 withholds the suggestion when the run changes or context is attached.
  // Invalidate the compiled React memo when the scope or eligibility changes.
  // Draft routes already have an ID, but sending the first message replaces that route.
  const scope = `(${canOperate}&&${routeKind}!=="draft"&&${threadId}!=null&&${activeThread}?.id===${threadId}?JSON.stringify([${environmentId},${threadId}]):null)`;
  const runId = `(${suggestionText}!=null&&!${pendingAttachments}?${activeThread}?.latestRun?.runId:void 0)`;
  let changed = '';
  if (prefix === '?(') {
    const body = source.slice(form.index + form[0].length);
    const cache = body.match(/^[^\]]+\]\}\),[^:]{1,900}\):([$\w]+)=([$\w]+\[\d+\])/);
    if (cache?.[1] !== result) throw Error('Unsupported T3 form cache.');
    const cachedProps = `${cache[2]}?.props`;
    changed = `||${cachedProps}?.["${thread}"]!==${scope}||${cachedProps}?.["${run}"]!==${runId}`;
  }
  const patchedForm = form[0].replace('children:[', () =>
    `"${thread}":${scope},"${run}":${runId},children:[`);
  source = source.replace(form[0], () => changed + patchedForm);

  // Keep the trigger with the model picker. T3 memoizes the footer separately
  // from the form, so a thread switch must invalidate both caches.
  const footer = onlyMatch(source,
    /\?\(([$\w]+)=[^;?]{1,140}\?null:\(0,[$\w]+\.jsxs\)\(`div`,\{"data-chat-composer-footer":`true`,/g,
    'composer footer');
  const footerCache = source.slice(footer.index + footer[0].length, form.index)
    .match(/\):([$\w]+)=([$\w]+\[\d+\]);/);
  if (footerCache?.[1] !== footer[1]) throw Error('Unsupported T3 footer cache.');
  // A collapsed mobile composer unmounts its footer. Keep it expanded only
  // while the popover or the run needs the controls, including after blur.
  const [, collapsed] = onlyMatch(source.slice(binding.index, form.index), /composerMenuOpen:[$\w]+,isComposerCollapsedMobile:([$\w]+),/g, 'mobile layout');
  const [layout, mobileFlag, react] = onlyMatch(composer,
    /(?:let |,)([$\w]+)=[$\w]+&&[^,;]+\.length===0,[$\w]+=\(0,([$\w]+)\.useRef\)\(null\)/g, 'mobile footer');
  if (mobileFlag !== collapsed) throw Error('Unsupported mobile composer.');
  const [, skills] = onlyMatch(composer, /selectedProviderSkills:([$\w]+),/g, 'provider skills');
  const sync = `(0,${react}.useLayoutEffect)(()=>{__acSkill(${formRef}.current,${skills})})`;
  source = source.replace(layout, () => layout.replace(`${collapsed}=`, () =>
    `[__acPinned,__acPin]=(0,${react}.useState)(false),[__acMount]=(0,${react}.useState)(()=>node=>__autoCompleT3Mount(node,__acPin)),__acSync=${sync},${collapsed}=!__acPinned&&`));
  const slot = `${scope}&&(0,${jsx}.jsx)("div",{ref:__acMount},${scope})`;
  const controls = onlyMatch(source,
    /\.jsx\)\(`div`,\{ref:[$\w]+,"data-chat-composer-controls":`footer`,[^{}]*?children:([$\w]+)\}\)/g,
    'composer model controls');
  source = source.replace(controls[0], () => controls[0].replace('.jsx)', '.jsxs)')
    .replace(`children:${controls[1]}`, () => `children:[${slot},${controls[1]}]`));
  source = source.replace(footer[0], () =>
    `||${footerCache[2]}?.props?.["${thread}"]!==${scope}${footer[0]}"${thread}":${scope},`);

  const [, toast] = onlyMatch(composer, /([$\w]+)\.add\(\{type:`info`,title:/g, 'composer notification');
  source = patchCommands(source, { scope, formRef, replace, pendingAttachments, toast });
  const [allocation, id, generate] = onlyMatch(source,
    /,([$\w]+)=([$\w]+\(\)),[$\w]+=new Date\(\)\.toISOString\(\),[$\w]+=[$\w]+\(\{provider:/g,
    'outgoing message ID');
  if (!source.includes(`messageId:${id},role:\`user\`,attachments:`)) throw Error('Unsupported T3 message ID.');
  source = source.replace(allocation, () => allocation.replace(generate, () => `__autoCompleT3Id(${generate})`));
  return `import {
    bindDismissals as __acDismissals,
    messageId as __autoCompleT3Id,
    receiveSkill as __acSkill,
    slashItem as __autoCompleT3Item,
    submitCommand as __autoCompleT3Command,
    registerSuggestion as __autoCompleT3Suggestion,
    mountComposer as __autoCompleT3Mount,
    recordDispatch as __autoCompleT3Dispatch
  } from "./${moduleFile}";
  __acDismissals((env, run) => ${dismissed}.has(${dismissalKey}(env, run)));
  ${source}`;
}

// Resolve the same stores used by ChatView, even before a thread has been opened.
function chatImport(source, name) {
  const alias = name.replaceAll('$', () => '\\$');
  const [, key, file] = onlyMatch(source,
    new RegExp('import\\{[^{}]*?([\\w$]+) as ' + alias + '(?=[,}])[^{}]*\\}from"\\./([\\w-]+\\.js)"', 'g'),
    'import for ' + name);
  return { key, file };
}

async function patchRuntime(folder, chat, background) {
  const [, suggestions] = onlyMatch(chat, /([\w$]+)\.v2\.promptSuggestion\(/g, 'suggestion stream');
  const draftNames = new Set([...chat.matchAll(/([\w$]+)\.getState\(\)\.getComposerDraft\(/g)].map(m => m[1]));
  if (draftNames.size !== 1) throw Error('Unsupported T3 draft store.');
  const drafts = chatImport(chat, [...draftNames][0]);
  const { file } = chatImport(chat, suggestions);
  const source = await readFile(join(folder, file), 'utf8');
  const [, registry] = onlyMatch(source, /([\w$]+)\.get\([\w$]+\.threadShellsAtom\)/g, 'thread registry');
  const [, details] = onlyMatch(source, /([\w$]+)\.threadAtom\(/g, 'thread details');
  const [, turn] = onlyMatch(source, /([\w$]+)=[\w$]+\([\w$]+,[\w$]+\.snapshotAtom,(?:[\w$]+\.statusAtom,)?[\w$]+\.commandHistoryAtom\)/g, 'turn commands');
  const [, orchestration, shells] = onlyMatch(source, /([\w$]+)=[\w$]+\([\w$]+,\{shellState:([\w$]+)\.stateValueAtom\}\)/g, 'thread stream');
  const [, config] = onlyMatch(source, /return [\w$]+\(([\w$]+)\.serverConfigsAtom\)/g, 'server configs');
  const [, execute] = onlyMatch(source, /([\w$]+)\([\w$]+,[\w$]+\.refreshStatus,\{environmentId:/g, 'command executor');
  const patched = source + `
import { ${drafts.key} as __acDrafts } from "./${drafts.file}";
import { connectBackground as __acConnect } from "./${background}";
queueMicrotask(() => __acConnect({
  registry:${registry}, details:${details}, shells:${shells}, config:${config},
  turn:${turn}, orchestration:${orchestration}, execute:${execute}, drafts:__acDrafts
}));`;
  const name = 'autocomplet3-runtime-' + createHash('sha256').update(patched).digest('hex').slice(0, 16) + '.js';
  await writeFile(join(folder, name), patched, { flag: 'wx' });
  return { [`/assets/${file}`]: `/assets/${name}` };
}

// T3 bundles its desktop client in an Electron ASAR. Only copy the web client.
async function extractBundledFrontend(archive, destination) {
  const fd = openSync(archive, 'r');
  try {
    const size = (await lstat(archive)).size;
    function read(length, position) {
      if (length < 0 || position + length > size) throw Error('Invalid ASAR offset.');
      const bytes = Buffer.alloc(length);
      if (readSync(fd, bytes, 0, length, position) !== length) throw Error('Truncated ASAR.');
      return bytes;
    }
    const header = read(16, 0);
    const dataStart = 8 + header.readUInt32LE(4);
    const jsonLength = header.readUInt32LE(12);
    if (jsonLength > dataStart - 16 || jsonLength > 16 * 1024 * 1024) throw Error('Invalid ASAR header.');
    const index = JSON.parse(read(jsonLength, 16));
    const client = index.files?.apps?.files?.server?.files?.dist?.files?.client;
    if (!client?.files?.['index.html']) throw Error('T3 bundled frontend is missing from the ASAR.');

    async function extract(folder, path, unpackedPath) {
      await mkdir(path, { recursive: true });
      for (const [name, entry] of Object.entries(folder.files)) {
        if (name === '.' || name === '..' || /[/\\\\]/.test(name)) throw Error('Invalid ASAR filename.');
        const target = join(path, name);
        const unpacked = join(unpackedPath, name);
        if (entry.files) await extract(entry, target, unpacked);
        else if (entry.unpacked) await copyFile(unpacked, target, constants.COPYFILE_EXCL);
        else {
          if (!/^\d+$/.test(entry.offset) || !Number.isSafeInteger(entry.size)) throw Error(`Unsupported ASAR entry ${name}.`);
          await writeFile(target, read(entry.size, dataStart + Number(entry.offset)));
        }
      }
    }
    await extract(client, destination, join(`${archive}.unpacked`, 'apps', 'server', 'dist', 'client'));
  } finally {
    closeSync(fd);
  }
}

async function installSkill() {
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const folder = resolve(home, 'skills', 'autocomplete');
  const target = join(folder, 'SKILL.md');
  const source = await readFile(new URL('./skills/autocomplete/SKILL.md', import.meta.url));

  // A previous manual install is valid. Never replace another skill or follow
  // a link at the destination, even if the link points to a directory.
  const existing = lstatSync(folder, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || (await readdir(folder)).length)) {
    const installed = existing.isDirectory() && lstatSync(target, { throwIfNoEntry: false })?.isFile()
      ? await readFile(target) : null;
    if (installed && source.equals(installed)) {
      process.stderr.write(`AutoComplete² skill already installed at ${target}\n`);
    } else if (installed && createHash('sha256').update(installed).digest('hex') ===
        '14bbb7002242ce23aa55de4a85958f56f20655e0d2908eba983bb5800881ce6a') {
      // The previous release told paired users to keep the same chat open.
      const next = target + '.' + process.pid;
      await writeFile(next, source, { flag: 'wx', mode: 0o600 });
      await rename(next, target);
      process.stderr.write(`Updated AutoComplete² skill at ${target}\n`);
    } else {
      console.warn(`Skipped skill installation. Left existing path unchanged at ${folder}`);
    }
    return;
  }

  if (!existing) await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(target, source, { flag: 'wx', mode: 0o600 });
  process.stderr.write(`Installed AutoComplete² skill at ${target}\n`);
}

async function build(base, output, includeSkill) {
  const input = await realpath(base);
  const inputStat = await lstat(input);
  const parent = await realpath(dirname(resolve(output)));
  const destination = join(parent, basename(resolve(output)));
  const relativeOutput = relative(input, destination);
  if (!relativeOutput || (inputStat.isDirectory() && relativeOutput !== '..' && !relativeOutput.startsWith(`..${sep}`) && !isAbsolute(relativeOutput))) {
    throw Error('Choose an output folder outside the original build.');
  }
  if (inputStat.isDirectory() && !(await lstat(join(input, 'index.html'))).isFile()) {
    throw Error('Select a built frontend with a local index.html.');
  }
  await mkdir(destination, { mode: 0o700 });
  try {
    if (inputStat.isDirectory()) {
      await cp(input, destination, {
        recursive: true,
        async filter(path) {
          if ((await lstat(path)).isSymbolicLink()) throw Error(`Use a self-contained build. Found a link at ${path}.`);
          return true;
        },
      });
    } else if (input.endsWith('.asar')) {
      await extractBundledFrontend(input, destination);
    } else {
      throw Error('Select a built frontend folder or T3’s app.asar.');
    }

    const indexPath = join(destination, 'index.html');
    const html = await readFile(indexPath, 'utf8');
    const assetsPath = join(destination, 'assets');
    if (!(await lstat(assetsPath)).isDirectory()) throw Error('The frontend assets must be in a local directory.');
    const chunks = (await readdir(assetsPath)).filter(name => /^ChatView-[\w-]+\.js$/.test(name));
    if (chunks.length !== 1) throw Error('Could not identify the native T3 composer bundle.');
    const chunkPath = join(assetsPath, chunks[0]);
    const source = await readFile(chunkPath, 'utf8');
    if (source.includes('__autoCompleT3Suggestion') || html.includes('autocomplet3-squared')) {
      throw Error('Select the original frontend to build a new copy.');
    }
    const [head] = onlyMatch(html, /<head(?:\s[^>]*)?>/gi, 'document head');
    const [script, style, background] = await Promise.all([
      readFile(new URL('./src/composer.mjs', import.meta.url)),
      readFile(new URL('./src/composer.css', import.meta.url)),
      readFile(new URL('./src/background.mjs', import.meta.url), 'utf8'),
    ]);
    // Electron can reuse a module across frontend switches at the same t3code:// origin.
    // Redirect all static and dynamic imports before T3 loads its first module.
    const assets = 'autocomplet3-squared-' + createHash('sha256').update(script).update(style).update(background).digest('hex').slice(0, 16);
    const patchedSource = patchComposer(source, assets + '.js');
    const patchedFile = 'autocomplet3-chat-' + createHash('sha256').update(patchedSource).digest('hex').slice(0, 16) + '.js';
    const worker = assets + '-background.js';
    const imports = {
      [`/assets/${chunks[0]}`]: `/assets/${patchedFile}`,
      ...await patchTimeline(assetsPath, source, assets + '.js'),
      ...await patchRuntime(assetsPath, source, worker),
    };
    await writeFile(join(assetsPath, worker), background.replace('./composer.mjs', './' + assets + '.js'), { flag: 'wx' });
    await writeFile(join(assetsPath, patchedFile), patchedSource, { flag: 'wx' });
    await writeFile(join(assetsPath, assets + '.js'), script, { flag: 'wx' });
    await writeFile(join(assetsPath, assets + '.css'), style, { flag: 'wx' });
    await writeFile(indexPath, html.replace(head, () => `${head}
    <script type="importmap">${JSON.stringify({ imports })}</script>
    <link rel="stylesheet" href="/assets/${assets}.css">`));
    if (includeSkill) await installSkill();
    console.log(destination);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

const args = process.argv.slice(2);
const [base, output, ...extra] = args.filter(arg => arg !== '--no-skill');
if (!base || !output || extra.length) {
  console.error('Usage: node build.mjs <frontend folder or app.asar> <new output folder> [--no-skill]');
  process.exitCode = 1;
} else {
  await build(base, output, !args.includes('--no-skill')).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
