#!/usr/bin/env node
// spec-to-video build: story.json + scenes/*.svg  ->  narration audio + a HyperFrames index.html
//
// Run inside a HyperFrames project folder (or pass --project <dir>):
//   node build.mjs --validate                       local checks only
//   node build.mjs                                  Kokoro, the local neural voice (default)
//   node build.mjs --voice bm_george --speed 0.95
//   node build.mjs --provider say --voice Samantha  macOS system voice, no setup, least natural
//   node build.mjs --provider elevenlabs --voice <voice id>   needs ELEVENLABS_API_KEY
//   node build.mjs --theme light
//
// What it does: records each sentence group ("segment") on its own, measures it, joins the
// segments into one audio file per scene, and writes index.html so every drawing step and
// caption starts exactly when its sentence starts. Recorded clips are cached in assets/voice/
// by provider, voice, speed and text, so a rebuild after a wording change only re-records
// what changed.
import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';

function fail(message) {
  console.error(message);
  process.exit(1);
}

function options() {
  try {
    return parseArgs({ options: {
      project: { type: 'string', default: '.' },
      provider: { type: 'string', default: 'kokoro' },
      voice: { type: 'string' },
      speed: { type: 'string' },
      theme: { type: 'string', default: 'dark' },
      model: { type: 'string', default: 'eleven_multilingual_v2' },
      validate: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    } }).values;
  } catch (error) {
    fail(error.message + '\nRun node build.mjs --help for usage.');
  }
}

const args = options();
if (args.help) {
  console.log(`Usage: node build.mjs [--project DIR] [--validate] [--theme dark|light]
       [--provider kokoro|say|elevenlabs] [--voice NAME] [--speed NUMBER] [--model ID]
--validate checks the story and drawings locally without generating audio or writing files.
For the bundled demo, run bash scripts/start.sh demo from the installed skill folder.`);
  process.exit(0);
}
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 19)) fail('Install Node.js 22.19.0 or newer (Node 24 LTS recommended).');
const { provider, theme, model } = args;
if (!['kokoro', 'say', 'elevenlabs'].includes(provider)) fail('Choose --provider kokoro, say or elevenlabs.');
if (!['dark', 'light'].includes(theme)) fail('--theme must be dark or light.');
const speed = args.speed ?? (provider === 'kokoro' ? '0.95' : '1');
if (!Number.isFinite(Number(speed)) || Number(speed) <= 0) fail('--speed must be a positive number.');
const voice = args.voice ?? { kokoro: 'af_heart', say: 'Samantha', elevenlabs: process.env.ELEVENLABS_VOICE_ID || '' }[provider];
const project = resolve(args.project);
if (!existsSync(project)) fail(`Project folder not found: ${project}`);
const root = realpathSync(project);
const warnings = [];
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Check both the requested path and its destination on disk before reading any project input.
function readProjectFile(name) {
  if (typeof name !== 'string' || !name || isAbsolute(name) || /[\\:\x00-\x1f]/.test(name) || name.split('/').includes('..')) {
    fail('Use a relative path inside the project, such as scenes/00.svg.');
  }
  const path = resolve(root, name);
  try {
    const real = realpathSync(path);
    const rel = relative(root, real);
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || real !== path) {
      fail(`${name}: use a file inside the project without symbolic links.`);
    }
    const fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024) fail(`${name}: expected a regular file up to 4 MiB without hard links.`);
      return readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    fail(`Cannot read ${name} (${error.code}). Check the project folder and filename.`);
  }
}

// Accept a deliberately small drawing language. Only emit freshly constructed tags,
// quoted attributes and escaped label text. Never interpolate the original SVG.
const shapes = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'line', 'path', 'polygon',
  'polyline', 'text', 'tspan', 'title', 'desc', 'defs', 'linearGradient', 'radialGradient',
  'stop', 'clipPath', 'marker']);
const attributes = new Set(`x y x1 y1 x2 y2 dx dy width height rx ry cx cy r fx fy
  d points pathLength viewBox preserveAspectRatio transform opacity fill-opacity stroke-opacity
  fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray
  stroke-dashoffset text-anchor font-size font-weight font-family font-style letter-spacing
  dominant-baseline alignment-baseline textLength lengthAdjust vector-effect paint-order
  gradientUnits gradientTransform offset stop-opacity markerWidth markerHeight refX refY orient
  markerUnits clipPathUnits`.split(/\s+/));
const paints = new Set(['fill', 'stroke', 'stop-color', 'color']);
const references = new Set(['clip-path', 'marker-start', 'marker-mid', 'marker-end']);

function drawing(source, scene) {
  const invalid = (why) => fail(`Scene ${scene + 1}: ${why}. Use simple SVG shapes and presentation attributes.`);
  const stack = [];
  const output = [];
  const steps = new Set();
  const prefix = `drawing-${scene}-`;
  const identifier = /^[A-Za-z_][\w.-]*$/;
  const token = /<!--[^]*?-->|<\/?[A-Za-z][A-Za-z0-9]*[^<>]*>|[^<]+/y;
  const attribute = /\s+([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  source = source.replace(/^\s*<\?xml\s+[^<>?]*\?>/, '');
  let offset = 0;
  while (offset < source.length) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) invalid('Unsupported or malformed SVG markup');
    offset = token.lastIndex;
    const part = match[0];
    if (part.startsWith('<!--')) continue;
    if (!part.startsWith('<')) {
      if (part.trim() && !['text', 'tspan', 'title', 'desc'].includes(stack.at(-1))) invalid('Put labels inside <text>');
      output.push(esc(part).replace(/&amp;(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, '&$1;'));
      continue;
    }
    const [, closing, tag, tail] = /^<(\/?)([A-Za-z][A-Za-z0-9]*)([^>]*)>$/.exec(part);
    if (!shapes.has(tag)) invalid(`Unsupported SVG element <${tag}>`);
    if (closing) {
      if (tail.trim() || stack.pop() !== tag) invalid(`Mismatched closing tag </${tag}>`);
      if (tag !== 'svg') output.push(`</${tag}>`);
      continue;
    }
    const attrs = new Map();
    let pos = 0;
    while (pos < tail.length) {
      attribute.lastIndex = pos;
      const attr = attribute.exec(tail);
      if (!attr) break;
      pos = attribute.lastIndex;
      const key = attr[1];
      let value = attr[2] ?? attr[3];
      if (attrs.has(key)) invalid(`Duplicate SVG attribute ${key}`);
      if (key === 'xmlns' && tag === 'svg' && value === 'http://www.w3.org/2000/svg') continue;
      if (key === 'data-s' && /^\d{1,6}$/.test(value)) {
        steps.add(Number(value));
        value = String(Number(value));
      } else if (key === 'data-dx' && Number.isFinite(Number(value))) {
        value = String(Number(value));
      } else if (key === 'class' && /^[\w\s-]+$/.test(value)) {
        value = value.trim().split(/\s+/).join(' ');
      } else if (key === 'id' && identifier.test(value)) {
        value = prefix + value;
      } else if (paints.has(key) || references.has(key)) {
        const local = /^url\(#([A-Za-z_][\w.-]*)\)$/.exec(value);
        if (local) value = `url(#${prefix}${local[1]})`;
        else if (!/^(?:#[a-f\d]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+/-]+\)|var\(--[\w-]+\))$/i.test(value)) {
          invalid(`Unsupported paint or reference in ${key}`);
        }
      } else if (!attributes.has(key) || !/^[\w\s.,%()+/-]*$/.test(value) || /url\s*\(/i.test(value)) {
        invalid(`Unsupported SVG attribute or value for ${key}`);
      }
      attrs.set(key, value);
    }
    const end = tail.slice(pos).trim();
    if (end !== '' && end !== '/') invalid(`Malformed attributes on <${tag}>`);
    if (!end) stack.push(tag);
    if (tag === 'svg') continue;
    if (attrs.get('class')?.split(' ').includes('draw') && !attrs.has('pathLength')) attrs.set('pathLength', '1');
    output.push('<' + tag);
    for (const [key, value] of attrs) output.push(` ${key}="${esc(value).replaceAll('"', '&quot;')}"`);
    output.push(end ? '/>' : '>');
  }
  if (stack.length) invalid(`Unclosed <${stack.at(-1)}>`);
  return { art: output.join(''), steps };
}

function prepareScene(sc, i) {
  if (typeof sc?.title !== 'string' || !sc.title.trim() || !Array.isArray(sc.segs) || !sc.segs.length ||
      sc.segs.some(s => typeof s !== 'string' || !s.trim() || s.includes('\0'))) {
    fail(`Scene ${i + 1} needs a title and a non-empty "segs" array of sentences.`);
  }
  sc.segs.forEach((sentence, k) => {
    if (sentence.length > 230) warnings.push(`Scene ${i + 1}, segment ${k + 1} is ${sentence.length} characters. Split it to shorten the caption.`);
  });
  if (sc.art === undefined) return `<text x="480" y="290" font-size="56" font-weight="700" text-anchor="middle">${esc(sc.title)}</text>`;
  if (typeof sc.art !== 'string' || !/\.svg$/i.test(sc.art)) fail(`Scene ${i + 1}: art must name a project-relative .svg file.`);
  const { art, steps } = drawing(readProjectFile(sc.art), i);
  for (const step of steps) {
    if (step >= sc.segs.length) warnings.push(`Scene ${i + 1}: data-s="${step}" has no matching segment.`);
  }
  for (let k = 0; k < sc.segs.length && steps.size; k++) {
    if (!steps.has(k)) warnings.push(`Scene ${i + 1}: no drawing step for segment ${k + 1} (data-s="${k}").`);
  }
  return art;
}

let story;
try {
  story = JSON.parse(readProjectFile('story.json'));
} catch {
  fail('Invalid JSON in story.json. Check the quotes and commas.');
}
if (!Array.isArray(story?.scenes) || !story.scenes.length) fail('story.json needs a non-empty "scenes" array.');
for (const field of [story.title, story.subtitle, story.brand, story.outro?.title, story.outro?.sub]) {
  if (field !== undefined && typeof field !== 'string') fail('Use plain text for titles, subtitles and brand.');
}
if (story.say !== undefined && (!story.say || typeof story.say !== 'object' || Array.isArray(story.say) ||
    Object.entries(story.say).some(([word, value]) => !word || typeof value !== 'string' || value.includes('\0')))) {
  fail('Use strings for pronunciation replacements in story.say.');
}
const drawings = story.scenes.map(prepareScene);
if (args.validate) {
  console.log(JSON.stringify({ scenes: drawings.length, warnings }, null, 2));
  process.exit(0);
}

// The local voice lives in its own Python environment (scripts/setup-voice.sh makes it).
const venvBin = join(homedir(), '.cache', 'spec-to-video', 'ttsenv', 'bin');
if (provider === 'kokoro' && existsSync(venvBin)) process.env.PATH = `${venvBin}:${process.env.PATH}`;

const hf = 'hyperframes@0.10.41';
// Keep the optional API key out of the environment of every subprocess.
const apiKey = provider === 'elevenlabs' ? process.env.ELEVENLABS_API_KEY : undefined;
delete process.env.ELEVENLABS_API_KEY;
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const ff = (args) => run('ffmpeg', ['-y', '-v', 'error', ...args]);
const dur = (p) => parseFloat(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p]).toString());

// "say" in story.json fixes how names are spoken without changing the caption on screen.
const spoken = (t) => Object.entries(story.say || {}).reduce((s, [from, to]) => s.split(from).join(to), t);

if (provider === 'kokoro') {
  try { run('python3', ['-c', 'import kokoro_onnx, soundfile']); }
  catch { fail('The local Kokoro voice is not installed.\nRun the skill\'s scripts/setup-voice.sh once, or use --provider say for a quick draft.'); }
}
if (provider === 'elevenlabs') {
  if (!apiKey) fail('ELEVENLABS_API_KEY is not set in this shell. Set it locally and never paste a key into chat.');
  if (!voice) fail('Pass --voice <voice id> or set ELEVENLABS_VOICE_ID.');
}

// Files in a project can already exist on a rebuild. Never follow output links.
function outputPath(name, directory = false) {
  const path = join(root, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) {
    fail(`${name}: expected a regular ${directory ? 'directory' : 'file'} without links.`);
  }
  if (!stat && directory) mkdirSync(path);
  return path;
}
const page = outputPath('index.html');
outputPath('assets', true);
const voiceDir = outputPath('assets/voice', true);
const scratch = mkdtempSync(join(voiceDir, 'build-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

async function record(text, out) {
  if (provider === 'kokoro') {
    // The CLI interprets a positional sentence ending in .txt as a potential filename.
    const input = join(scratch, 'sentence.txt');
    writeFileSync(input, text);
    run('npx', ['--yes', hf, 'tts', '--text-file', input, '--voice', voice, '--speed', speed, '--output', out]);
  } else if (provider === 'say') {
    const aiff = out.replace(/\.wav$/, '.aiff');
    run('say', ['-v', voice, '-r', String(Math.round(175 * Number(speed))), '-o', aiff, '-f', '-'], { input: text, stdio: 'pipe' });
    ff(['-i', aiff, '-ar', '24000', '-ac', '1', out]);
  } else if (provider === 'elevenlabs') {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ text, model_id: model }),
    });
    if (!res.ok) fail(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const mp3 = out.replace(/\.wav$/, '.mp3');
    writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
    ff(['-i', mp3, '-ar', '24000', '-ac', '1', out]);
  }
}

// ---------- narration ----------
const INTRO = 2.4, OUTRO = 3, GAP = 0.52, SCENE_TAIL = 0.8;
let t = INTRO;
const scenes = [];
for (let i = 0; i < story.scenes.length; i++) {
  const sc = story.scenes[i];
  const offs = [], durs = [], parts = [];
  let local = 0;
  for (let k = 0; k < sc.segs.length; k++) {
    const text = spoken(sc.segs[k]);
    const id = createHash('sha256').update(JSON.stringify([provider, voice, speed, model, text])).digest('hex').slice(0, 12);
    const raw = outputPath(`assets/voice/seg_${id}.wav`);
    if (!existsSync(raw)) {
      const clip = join(scratch, 'clip.wav');
      await record(text, clip);
      const sound = ff(['-f', 'wav', '-i', clip, '-af', 'silenceremove=start_periods=1:start_threshold=-60dB',
        '-frames:a', '1', '-f', 's16le', 'pipe:1']);
      if (!sound.length) fail(`Scene ${i + 1}: ${provider} produced silent audio. Check the voice or try Kokoro.`);
      renameSync(clip, raw);
    }
    const pad = k === sc.segs.length - 1 ? SCENE_TAIL : GAP;
    const part = `part_${k}.wav`;
    const padded = join(scratch, part);
    ff(['-f', 'wav', '-i', raw, '-af', `apad=pad_dur=${pad}`, '-ar', '24000', '-ac', '1', padded]);
    const d = dur(padded);
    offs.push(+local.toFixed(3)); durs.push(+(d - pad).toFixed(3)); local += d; parts.push(part);
  }
  const list = join(scratch, 'parts.txt');
  writeFileSync(list, parts.map(p => `file '${p}'\n`).join(''));
  const file = `assets/voice/s${i}.wav`;
  const target = outputPath(file);
  ff(['-f', 'concat', '-safe', '1', '-i', list, '-c', 'copy', join(scratch, 'scene.wav')]);
  const d = dur(join(scratch, 'scene.wav'));
  renameSync(join(scratch, 'scene.wav'), target);

  scenes.push({ i, title: sc.title, segs: sc.segs, start: +t.toFixed(3), dur: +d.toFixed(3), offs, durs, file, drawing: drawings[i] });
  t += d;
  process.stderr.write(`scene ${i + 1}/${story.scenes.length}  ${d.toFixed(1)}s\n`);
}
const TOTAL = +(t + OUTRO).toFixed(3);

// ---------- page ----------
const PALETTE = {
  dark: '--ground:#0f171d;--ink:#e6edf2;--muted:#9aabb8;--line:#2a3943;--accent:#5cc4cf;--on-accent:#06282c;--stage:#131d24;--wall:#22313b;--roof:#3d5361;--bay:#2e414d;--dark:#05090c;--soft:#3a4d58;--crit:#ff8a80;--on-crit:#3a0d0a;--high:#ffb066;--on-high:#3a2206;--ok:#74d39b;--on-ok:#06281a;',
  light: '--ground:#f5f7f9;--ink:#14212b;--muted:#586774;--line:#d9e0e6;--accent:#0b6a75;--on-accent:#ffffff;--stage:#e6ecf1;--wall:#ffffff;--roof:#22323e;--bay:#d3dde4;--dark:#14212b;--soft:#c5d0d8;--crit:#b3261e;--on-crit:#ffffff;--high:#b85a00;--on-high:#ffffff;--ok:#1d6b3f;--on-ok:#ffffff;',
};
const sections = scenes.map((sc) => `
      <section id="scene-${sc.i}" class="clip scene" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="1">
        <div class="inner" id="inner-${sc.i}">
          <div class="hdr"><span class="count">${sc.i + 1} / ${scenes.length}</span><span class="ttl">${esc(sc.title)}</span></div>
          <svg class="art" viewBox="0 0 960 540">${sc.drawing}</svg>
          <div class="caps">${sc.segs.map((s, k) => `<p class="cap" id="cap-${sc.i}-${k}">${esc(s)}</p>`).join('')}</div>
        </div>
      </section>`).join('');
// Alternate the editor lane so neighbouring clips never count as overlapping by a rounding hair.
const audio = scenes.map((sc) => `
      <audio id="vo-${sc.i}" src="${sc.file}" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="${2 + (sc.i % 2)}"></audio>`).join('');
const timing = scenes.map((sc) => ({ i: sc.i, start: sc.start, dur: sc.dur, offs: sc.offs, durs: sc.durs }));
const outro = story.outro || {};

const html = `<!doctype html>
<html lang="en" data-resolution="landscape">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@600&display=swap" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      :root { ${PALETTE[theme]}
        --font-display: "Space Grotesk", "Inter", system-ui, sans-serif;
        --font-body: "Inter", system-ui, sans-serif;
        --font-mono: "JetBrains Mono", ui-monospace, Menlo, monospace; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: var(--ground); }
      #root { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: var(--ground); color: var(--ink); font-family: var(--font-body); }
      .clip { position: absolute; inset: 0; }
      .inner { position: absolute; inset: 0; }
      .brand { position: absolute; left: 64px; top: 40px; font-family: var(--font-mono); font-size: 28px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
      .bar { position: absolute; left: 0; bottom: 0; width: 1920px; height: 8px; background: var(--line); }
      .bar i { display: block; width: 100%; height: 100%; background: var(--accent); transform-origin: left center; }
      .hdr { position: absolute; right: 64px; top: 34px; display: flex; align-items: baseline; gap: 20px; }
      .hdr .ttl { font-family: var(--font-display); font-size: 30px; font-weight: 600; }
      .hdr .count { font-family: var(--font-mono); font-size: 28px; color: var(--muted); }
      .art { position: absolute; left: 260px; top: 96px; width: 1400px; height: 787px; background: var(--stage); border-radius: 18px; }
      .art text { font-family: var(--font-display); fill: var(--ink); }
      .art .mono { font-family: var(--font-mono); }
      /* fills */
      .s-wall { fill: var(--wall); } .s-roof { fill: var(--roof); } .s-bay { fill: var(--bay); }
      .s-ink { fill: var(--ink); } .s-dark { fill: var(--dark); } .s-soft { fill: var(--soft); }
      .s-acc { fill: var(--accent); } .s-crit { fill: var(--crit); } .s-high { fill: var(--high); } .s-ok { fill: var(--ok); }
      /* outlines */
      .s-line { fill: none; stroke: var(--ink); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
      .s-box { fill: none; stroke: var(--ink); stroke-width: 3; }
      .st-ink, .st-acc, .st-ok, .st-on-ok, .st-high, .st-crit { fill: none; stroke-width: 6; stroke-linecap: round; stroke-linejoin: round; }
      .st-ink { stroke: var(--ink); } .st-acc { stroke: var(--accent); } .st-ok { stroke: var(--ok); }
      .st-on-ok { stroke: var(--on-ok); stroke-width: 5; } .st-high { stroke: var(--high); } .st-crit { stroke: var(--crit); }
      /* text colours */
      .art .t-mut { fill: var(--muted); } .art .t-acc { fill: var(--accent); } .art .t-crit { fill: var(--crit); }
      .art .t-ok { fill: var(--ok); } .art .t-high { fill: var(--high); }
      .art .t-on-acc { fill: var(--on-accent); } .art .t-on-crit { fill: var(--on-crit); }
      .art .t-on-high { fill: var(--on-high); } .art .t-on-ok { fill: var(--on-ok); }
      .draw { stroke-dasharray: 1; }
      .caps { position: absolute; left: 210px; top: 900px; width: 1500px; height: 160px; }
      .cap { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center;
             font-size: 38px; line-height: 1.3; font-weight: 500; color: var(--ink); opacity: 0; text-wrap: balance; }
      .card { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; text-align: center; }
      .card h1 { font-family: var(--font-display); font-size: 92px; line-height: 1.05; font-weight: 700; letter-spacing: -0.02em; max-width: 1500px; }
      .card p { font-size: 34px; color: var(--muted); max-width: 1300px; }
      .card .rule { width: 160px; height: 8px; border-radius: 4px; background: var(--accent); }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="1920" data-height="1080">
      <div id="chrome" class="clip" data-start="0" data-duration="${TOTAL}" data-track-index="0">
        <div class="brand">${esc(story.brand || '')}</div>
        <div class="bar"><i id="progress"></i></div>
      </div>
      <section id="intro" class="clip card" data-start="0" data-duration="${INTRO}" data-track-index="1">
        <div class="rule" id="intro-rule"></div>
        <h1 id="intro-title">${esc(story.title || 'Untitled')}</h1>
        <p id="intro-sub">${esc(story.subtitle || '')}</p>
      </section>${sections}
      <section id="outro" class="clip card" data-start="${+(TOTAL - OUTRO).toFixed(3)}" data-duration="${OUTRO}" data-track-index="1">
        <div class="rule" id="outro-rule"></div>
        <h1 id="outro-title">${esc(outro.title || story.title || '')}</h1>
        <p id="outro-sub">${esc(outro.sub || '')}</p>
      </section>${audio}
    </div>
    <script>
      const SCENES = ${JSON.stringify(timing)};
      const TOTAL = ${TOTAL}, DIM = 0.13;
      const tl = gsap.timeline({ paused: true });
      const has = (sel) => document.querySelector(sel) !== null;

      tl.fromTo("#progress", { scaleX: 0 }, { scaleX: 1, duration: TOTAL, ease: "none" }, 0);
      tl.fromTo("#intro-rule", { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: "power3.out" }, 0.1);
      tl.fromTo("#intro-title", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }, 0.2);
      tl.fromTo("#intro-sub", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0.55);

      SCENES.forEach((sc) => {
        const root = "#scene-" + sc.i;
        tl.fromTo("#inner-" + sc.i, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: "power2.out" }, sc.start);
        sc.offs.forEach((off, k) => {
          const at = sc.start + off, len = sc.durs[k];
          const step = root + ' [data-s="' + k + '"]';
          const kind = (cls) => step + "." + cls + ", " + step + " ." + cls;
          // A step waits dimmed, then lights up when its sentence starts.
          if (has(step)) tl.fromTo(step, { opacity: DIM }, { opacity: 1, duration: 0.45, ease: "power2.out" }, at);
          // The origin goes in both halves: given only in the "to" half, GSAP shifts the shape to compensate.
          if (has(kind("swing"))) tl.fromTo(kind("swing"), { scaleX: 1, transformOrigin: "0% 50%" }, { scaleX: 0.4, transformOrigin: "0% 50%", duration: 0.9, ease: "power3.out" }, at + 0.25);
          if (has(kind("draw"))) tl.fromTo(kind("draw"), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.5, ease: "power2.out", stagger: 0.12 }, at + 0.3);
          if (has(kind("pop"))) tl.fromTo(kind("pop"), { scale: 0.6, transformOrigin: "50% 50%" }, { scale: 1, transformOrigin: "50% 50%", duration: 0.5, ease: "back.out(1.6)", stagger: 0.1 }, at + 0.1);
          if (has(kind("travel"))) tl.fromTo(kind("travel"), { x: 0 }, { x: (n, el) => Number(el.getAttribute("data-dx") || 600), duration: Math.max(2, len), ease: "none" }, at);
          const cap = "#cap-" + sc.i + "-" + k;
          tl.fromTo(cap, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.3, ease: "power2.out" }, at);
          const next = k + 1 < sc.offs.length ? sc.start + sc.offs[k + 1] : sc.start + sc.dur;
          // immediateRender:false keeps this "out" tween from forcing the caption visible at time 0.
          tl.fromTo(cap, { opacity: 1 }, { opacity: 0, duration: 0.2, ease: "power1.in", immediateRender: false }, next - 0.22);
        });
        tl.fromTo("#inner-" + sc.i, { opacity: 1 }, { opacity: 0, duration: 0.3, ease: "power1.in", immediateRender: false }, sc.start + sc.dur - 0.3);
      });

      const out = TOTAL - ${OUTRO};
      tl.fromTo("#outro-rule", { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: "power3.out" }, out + 0.1);
      tl.fromTo("#outro-title", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }, out + 0.2);
      tl.fromTo("#outro-sub", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, out + 0.6);
      tl.set({}, {}, TOTAL);

      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`;
writeFileSync(join(scratch, 'page.html'), html);
renameSync(join(scratch, 'page.html'), page);

// One frame mid-way through each scene (some steps still dim) and one near its end (all lit).
const times = [1.5, ...scenes.flatMap((s) => [+(s.start + s.dur * 0.5).toFixed(1), +(s.start + s.dur - 0.9).toFixed(1)]), +(TOTAL - 0.8).toFixed(1)];
console.log(JSON.stringify({
  provider, voice, speed, theme,
  total_seconds: TOTAL,
  scenes: scenes.map((s) => ({ n: s.i + 1, title: s.title, start: s.start, seconds: s.dur })),
  warnings,
  next: [`npx --yes ${hf} lint`, `npx --yes ${hf} snapshot --at ${times.join(',')}`, `npx --yes ${hf} render --output renders/video.mp4 --quality standard`],
}, null, 2));
