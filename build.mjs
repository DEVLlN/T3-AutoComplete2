import { closeSync, constants, openSync, readSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const identifier = '[$\\w]+';
const slot = 'data-autocomplet3-controls';
const thread = 'data-autocomplet3-thread';
const run = 'data-autocomplet3-run';
const send = 'data-autocomplet3-send';
const moduleFile = 'autocomplet3-squared.mjs';

function onlyMatch(source, pattern, feature) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Unsupported T3 build. Expected one ${feature}, found ${matches.length}.`);
  return matches[0];
}

function patchComposer(source) {
  const [, environmentId, threadId, activeThread] = onlyMatch(source, new RegExp(
    `\\{composerDraftTarget:${identifier},environmentId:(${identifier}),canOperateThread:[^{}]+?activeThreadId:(${identifier}),activeThread:(${identifier}),activeThreadRuns:`, 'g',
  ), 'thread binding');

  const suggestion = onlyMatch(source, new RegExp(
    `("aria-label":${identifier}\\(\\{\\$_hash:\x60[^\x60]+\x60,\\$_tree:\x60Use suggested prompt\x60\\}\\),[^{}]*?onClick:${identifier}\\((${identifier}),(${identifier}),${identifier}\\),)`, 'g',
  ), 'Tab suggestion');
  const [, suggestionProps, suggestionText, promptRef] = suggestion;
  source = source.replace(suggestionProps, () => `${suggestionProps}ref:__autoCompleT3Suggestion(${suggestionText},()=>${promptRef}.current),`);

  const label = onlyMatch(source, /\{\$_hash:`[^`]+`,\$_tree:`Submit message`\}/g, 'normal send label');
  const sendComponent = source.slice(label.index - 1400, label.index + 6900);
  const [, translate] = onlyMatch(sendComponent, new RegExp(
    `(${identifier})\\(${identifier}\\?\\{\\$_hash:\x60[^\x60]+\x60,\\$_tree:\x60Resume thread\x60`, 'g',
  ), 'send label translator');
  const [sendProps, sendLabel] = onlyMatch(sendComponent.slice(1400), new RegExp(
    `"aria-label":(${identifier}),"aria-busy":${identifier},children:\\[`, 'g',
  ), 'normal send control');
  const sendPosition = source.indexOf(sendProps, label.index);
  source = source.slice(0, sendPosition) + `"${send}":${sendLabel}===${translate}(${label[0]})||void 0,` + source.slice(sendPosition);

  const form = onlyMatch(source, new RegExp(
    `\\?\\((${identifier})=\\(0,(${identifier})\\.jsxs\\)\\(\x60form\x60,\\{([^{}]*?"data-chat-composer-form":\x60true\x60,[^{}]*?children:\\[)([^\\]]+)\\]\\}\\),([^:]{1,900})\\):\\1=(${identifier}\\[\\d+\\])`, 'g',
  ), 'composer form');
  const [, result, jsx, props, children, cacheWrites, cachedForm] = form;
  const scope = `(${threadId}==null?null:JSON.stringify([${environmentId},${threadId}]))`;
  const runId = `${activeThread}?.latestRun?.runId`;
  const slotElement = `(0,${jsx}.jsx)("div",{"${slot}":"",hidden:true})`;
  const formProps = props.replace('children:[', `"${thread}":${scope},"${run}":${runId},children:[${slotElement},`);
  const cachedProps = `${cachedForm}?.props`;
  source = source.replace(form[0], () => `||${cachedProps}?.["${thread}"]!==${scope}||${cachedProps}?.["${run}"]!==${runId}?(${result}=(0,${jsx}.jsxs)(\x60form\x60,{${formProps}${children}]}),${cacheWrites}):${result}=${cachedForm}`);

  return `import {registerSuggestion as __autoCompleT3Suggestion} from "./${moduleFile}";\n${source}`;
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
  await mkdir(destination);
  try {
    if (inputStat.isDirectory()) await cp(input, destination, { recursive: true, verbatimSymlinks: true });
    else if (input.endsWith('.asar')) await extractBundledFrontend(input, destination);
    else throw Error('Select a built frontend folder or T3’s app.asar.');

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
    // Replace files with new inodes so links in a custom build cannot modify the original.
    const patchedChunkPath = join(assetsPath, `${chunks[0]}.patched`);
    await writeFile(patchedChunkPath, patchedSource, { flag: 'wx' });
    await rename(patchedChunkPath, chunkPath);
    await copyFile(new URL('./src/composer.mjs', import.meta.url), join(assetsPath, moduleFile), constants.COPYFILE_EXCL);
    await copyFile(new URL('./src/composer.css', import.meta.url), join(assetsPath, 'autocomplet3-squared.css'), constants.COPYFILE_EXCL);
    const patchedIndexPath = join(destination, 'index.html.patched');
    await writeFile(patchedIndexPath, html.replace(/<\/head>/i, '  <link rel="stylesheet" href="/assets/autocomplet3-squared.css">\n  </head>'), { flag: 'wx' });
    await rename(patchedIndexPath, indexPath);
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
