import { createHash } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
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

function patchComposer(source, moduleFile) {
  const binding = onlyMatch(source,
    /\{composerDraftTarget:[$\w]+,environmentId:([$\w]+),canOperateThread:([$\w]+),[^{}]+?routeKind:([$\w]+),[^{}]+?activeThreadId:([$\w]+),activeThread:([$\w]+),activeThreadRuns:/g,
    'thread binding');
  const [, environmentId, canOperate, routeKind, threadId, activeThread] = binding;
  // Use T3's structured thread data so quoted text and agent replies cannot
  // activate a skill. The composer already receives the runs from this object.
  const [runs, projection] = onlyMatch(source,
    /activeThreadRuns:([$\w]+)\?\.runs\?\?[$\w]+,/g, 'thread projection');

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
  source = source.replace(runs, () => `autoProjection:${projection},${runs}`)
    .replace(binding[0], () => `{autoProjection:__acProjection,${binding[0].slice(1)}`);
  const sync = `(0,${react}.useLayoutEffect)(()=>{__acSkill(${formRef}.current,__acProjection,${skills})})`;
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
    messageId as __autoCompleT3Id,
    receiveSkill as __acSkill,
    slashItem as __autoCompleT3Item,
    submitCommand as __autoCompleT3Command,
    registerSuggestion as __autoCompleT3Suggestion,
    mountComposer as __autoCompleT3Mount,
    recordDispatch as __autoCompleT3Dispatch
  } from "./${moduleFile}";\n${source}`;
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
    if (existing.isDirectory() && lstatSync(target, { throwIfNoEntry: false })?.isFile() &&
        source.equals(await readFile(target))) {
      process.stderr.write(`AutoComplete² skill already installed at ${target}\n`);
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
    const [script, style] = await Promise.all([
      readFile(new URL('./src/composer.mjs', import.meta.url)),
      readFile(new URL('./src/composer.css', import.meta.url)),
    ]);
    // Electron can reuse a module across frontend switches at the same t3code:// origin.
    // Redirect all static and dynamic imports before T3 loads its first module.
    const assets = 'autocomplet3-squared-' + createHash('sha256').update(script).update(style).digest('hex').slice(0, 16);
    const patchedSource = patchComposer(source, assets + '.js');
    const patchedFile = 'autocomplet3-chat-' + createHash('sha256').update(patchedSource).digest('hex').slice(0, 16) + '.js';
    const imports = { [`/assets/${chunks[0]}`]: `/assets/${patchedFile}` };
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
