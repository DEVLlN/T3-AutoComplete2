import { closeSync, constants, openSync, readSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const thread = 'data-autocomplet3-thread';
const run = 'data-autocomplet3-run';
const send = 'data-autocomplet3-send';
const moduleFile = 'autocomplet3-squared.js';

function onlyMatch(source, pattern, feature) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Unsupported T3 build. Expected one ${feature}, found ${matches.length}.`);
  return matches[0];
}

function patchComposer(source) {
  const binding = onlyMatch(source,
    /\{composerDraftTarget:[$\w]+,environmentId:([$\w]+),canOperateThread:[^{}]+?activeThreadId:([$\w]+),activeThread:([$\w]+),activeThreadRuns:/g,
    'thread binding');
  const [, environmentId, threadId, activeThread] = binding;

  const suggestion = onlyMatch(source,
    /"aria-label":[$\w]+\(\{\$_hash:`[^`]+`,\$_tree:`Use suggested prompt`\}\),[^{}]*?onClick:[$\w]+\(([$\w]+),([$\w]+),[$\w]+\),/g,
    'Tab suggestion');
  const [suggestionProps, suggestionText, promptRef] = suggestion;
  source = source.replace(suggestionProps, () =>
    `${suggestionProps}ref:__autoCompleT3Suggestion(${suggestionText},()=>${promptRef}.current),`);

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
    /\?\(([$\w]+)=\(0,([$\w]+)\.jsxs\)\(`form`,\{ref:([$\w]+),onSubmit:[^{}]*?"data-chat-composer-form":`true`,[^{}]*?children:\[[^\]]+\]\}\),[^:]{1,900}\):\1=([$\w]+\[\d+\])/g,
    'composer form');
  const [, , jsx, formRef, cachedForm] = form;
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
  const scope = `(${threadId}==null?null:JSON.stringify([${environmentId},${threadId}]))`;
  const runId = `(${suggestionText}!=null&&!${pendingAttachments}?${activeThread}?.latestRun?.runId:void 0)`;
  const slotElement = `${scope}&&(0,${jsx}.jsx)("div",{ref:__autoCompleT3Mount},${scope})`;
  const cachedProps = `${cachedForm}?.props`;
  const changed = `||${cachedProps}?.["${thread}"]!==${scope}||${cachedProps}?.["${run}"]!==${runId}`;
  const patchedForm = form[0].replace('children:[', () =>
    `"${thread}":${scope},"${run}":${runId},children:[${slotElement},`);
  source = source.replace(form[0], () => changed + patchedForm);

  return `import {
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

async function build(base, output) {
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
    if (source.includes('__autoCompleT3Suggestion') || html.includes('autocomplet3-squared.css')) {
      throw Error('Select the original frontend to build a new copy.');
    }
    const patchedSource = patchComposer(source);
    const entry = html.match(/<\/head>/gi);
    if (entry?.length !== 1) throw Error('Could not identify the frontend document head.');
    await writeFile(chunkPath, patchedSource);
    await copyFile(new URL('./src/composer.mjs', import.meta.url), join(assetsPath, moduleFile), constants.COPYFILE_EXCL);
    await copyFile(new URL('./src/composer.css', import.meta.url), join(assetsPath, 'autocomplet3-squared.css'), constants.COPYFILE_EXCL);
    await writeFile(indexPath, html.replace(/<\/head>/i, '  <link rel="stylesheet" href="/assets/autocomplet3-squared.css">\n  </head>'));
    console.log(destination);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

const [, , base, output, ...extra] = process.argv;
if (!base || !output || extra.length > 0) {
  console.error('Usage: node build.mjs <frontend folder or app.asar> <new output folder>');
  process.exitCode = 1;
} else {
  await build(base, output).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
