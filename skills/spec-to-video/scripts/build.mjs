#!/usr/bin/env node
// spec-to-video build: story.json + scenes/*.svg  ->  narration audio + a HyperFrames index.html
//
// Run inside a HyperFrames project folder (or pass --project <dir>):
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
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : dflt; };
const project = resolve(arg('project', '.'));
const provider = arg('provider', 'kokoro');
const speed = arg('speed', provider === 'kokoro' ? '0.95' : '1');
const voice = arg('voice', { kokoro: 'af_heart', say: 'Samantha', elevenlabs: process.env.ELEVENLABS_VOICE_ID || '' }[provider]);
const theme = arg('theme', 'dark');
const fail = (msg) => { console.error('\n' + msg + '\n'); process.exit(1); };

if (!existsSync(join(project, 'story.json'))) fail(`No story.json in ${project}. Write it first (see the skill's SKILL.md, "Write the story").`);
const story = JSON.parse(readFileSync(join(project, 'story.json'), 'utf8'));
if (!Array.isArray(story.scenes) || !story.scenes.length) fail('story.json needs a non-empty "scenes" array.');

// The local voice lives in its own Python environment (scripts/setup-voice.sh makes it).
const venvBin = join(homedir(), '.cache', 'spec-to-video', 'ttsenv', 'bin');
if (existsSync(venvBin)) process.env.PATH = `${venvBin}:${process.env.PATH}`;

// Use the HyperFrames version this project is pinned to, so tts matches render.
let hf = 'hyperframes';
try {
  const pin = /hyperframes@([\d.]+)/.exec(readFileSync(join(project, 'package.json'), 'utf8'));
  if (pin) hf = `hyperframes@${pin[1]}`;
} catch { /* no package.json: unpinned */ }

const voiceDir = join(project, 'assets', 'voice');
mkdirSync(voiceDir, { recursive: true });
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
  if (!process.env.ELEVENLABS_API_KEY) fail('ELEVENLABS_API_KEY is not set in this shell. The user sets it themselves (never paste a key into chat).');
  if (!voice) fail('Pass --voice <voice id> or set ELEVENLABS_VOICE_ID.');
}

async function record(text, out) {
  if (provider === 'kokoro') {
    run('npx', ['--yes', hf, 'tts', text, '--voice', voice, '--speed', speed, '--output', out]);
  } else if (provider === 'say') {
    const aiff = out.replace(/\.wav$/, '.aiff');
    run('say', ['-v', voice, '-r', String(Math.round(175 * Number(speed))), '-o', aiff, text]);
    ff(['-i', aiff, '-ar', '24000', '-ac', '1', out]);
  } else if (provider === 'elevenlabs') {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ text, model_id: arg('model', 'eleven_multilingual_v2') }),
    });
    if (!res.ok) fail(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const mp3 = out.replace(/\.wav$/, '.mp3');
    writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
    ff(['-i', mp3, '-ar', '24000', '-ac', '1', out]);
  } else {
    fail(`Unknown --provider "${provider}". Use kokoro, say or elevenlabs.`);
  }
}

// ---------- narration ----------
const INTRO = 2.4, OUTRO = 2.6, GAP = 0.35, SCENE_TAIL = 0.8;
const warnings = [];
let t = INTRO;
const scenes = [];
for (let i = 0; i < story.scenes.length; i++) {
  const sc = story.scenes[i];
  if (!sc.title || !Array.isArray(sc.segs) || !sc.segs.length) fail(`Scene ${i + 1} needs a "title" and a non-empty "segs" array.`);
  const offs = [], durs = [], parts = [];
  let local = 0;
  for (let k = 0; k < sc.segs.length; k++) {
    if (sc.segs[k].length > 230) warnings.push(`Scene ${i + 1}, segment ${k + 1} is ${sc.segs[k].length} characters; the caption will run to four lines. Split it.`);
    const text = spoken(sc.segs[k]);
    const id = createHash('sha1').update([provider, voice, speed, text].join('|')).digest('hex').slice(0, 12);
    const raw = join(voiceDir, `seg_${id}.wav`);
    if (!existsSync(raw)) await record(text, raw);
    const pad = k === sc.segs.length - 1 ? SCENE_TAIL : GAP;
    const padded = join(voiceDir, `pad_${id}_${pad}.wav`);
    ff(['-i', raw, '-af', `apad=pad_dur=${pad}`, '-ar', '24000', '-ac', '1', padded]);
    const d = dur(padded);
    offs.push(+local.toFixed(3)); durs.push(+(d - pad).toFixed(3)); local += d; parts.push(padded);
  }
  const list = join(voiceDir, `s${i}.txt`);
  writeFileSync(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'\n`).join(''));
  const file = `assets/voice/s${i}.wav`;
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', join(project, file)]);
  const d = dur(join(project, file));

  // The drawing: SVG markup for a 960 x 540 box, without the outer <svg> tag.
  let art = '';
  if (sc.art && existsSync(join(project, sc.art))) {
    art = readFileSync(join(project, sc.art), 'utf8').replace(/<\?xml[^>]*>/g, '').replace(/<\/?svg[^>]*>/g, '');
  } else {
    if (sc.art) warnings.push(`Scene ${i + 1}: ${sc.art} not found; showing the title as a plain card.`);
    art = `<text x="480" y="290" font-size="56" font-weight="700" text-anchor="middle">${sc.title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
  }
  // class="draw" lines are drawn on; pathLength="1" lets one rule draw a line of any length.
  art = art.replace(/<(\w+)([^>]*class="[^"]*\bdraw\b[^"]*"[^>]*?)(\/?)>/g, (m, tag, attrs, slash) => (/pathLength=/.test(attrs) ? m : `<${tag}${attrs} pathLength="1"${slash}>`));
  const steps = [...art.matchAll(/data-s="(\d+)"/g)].map((m) => +m[1]);
  const top = steps.length ? Math.max(...steps) : -1;
  if (top >= sc.segs.length) warnings.push(`Scene ${i + 1}: the drawing has data-s="${top}" but only ${sc.segs.length} segments (0 to ${sc.segs.length - 1}); that step would never light up.`);
  for (let k = 0; k < sc.segs.length && steps.length; k++) if (!steps.includes(k)) warnings.push(`Scene ${i + 1}: nothing in the drawing answers segment ${k + 1} (no data-s="${k}"). Fine if intended; otherwise the picture sits still while that sentence plays.`);

  scenes.push({ i, title: sc.title, segs: sc.segs, start: +t.toFixed(3), dur: +d.toFixed(3), offs, durs, file, art });
  t += d;
  process.stderr.write(`scene ${i + 1}/${story.scenes.length}  ${d.toFixed(1)}s\n`);
}
const TOTAL = +(t + OUTRO).toFixed(3);

// ---------- page ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PALETTE = {
  dark: '--ground:#0f171d;--ink:#e6edf2;--muted:#9aabb8;--line:#2a3943;--accent:#5cc4cf;--on-accent:#06282c;--stage:#131d24;--wall:#22313b;--roof:#3d5361;--bay:#2e414d;--dark:#05090c;--soft:#3a4d58;--crit:#ff8a80;--on-crit:#3a0d0a;--high:#ffb066;--on-high:#3a2206;--ok:#74d39b;--on-ok:#06281a;',
  light: '--ground:#f5f7f9;--ink:#14212b;--muted:#586774;--line:#d9e0e6;--accent:#0b6a75;--on-accent:#ffffff;--stage:#e6ecf1;--wall:#ffffff;--roof:#22323e;--bay:#d3dde4;--dark:#14212b;--soft:#c5d0d8;--crit:#b3261e;--on-crit:#ffffff;--high:#b85a00;--on-high:#ffffff;--ok:#1d6b3f;--on-ok:#ffffff;',
};
if (!PALETTE[theme]) fail('--theme must be dark or light.');
const sections = scenes.map((sc) => `
      <section id="scene-${sc.i}" class="clip scene" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="1">
        <div class="inner" id="inner-${sc.i}">
          <div class="hdr"><span class="count">${sc.i + 1} / ${scenes.length}</span><span class="ttl">${esc(sc.title)}</span></div>
          <svg class="art" viewBox="0 0 960 540">${sc.art}</svg>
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
      .brand { position: absolute; left: 64px; top: 40px; font-family: var(--font-mono); font-size: 20px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
      .bar { position: absolute; left: 0; bottom: 0; width: 1920px; height: 8px; background: var(--line); }
      .bar i { display: block; width: 100%; height: 100%; background: var(--accent); transform-origin: left center; }
      .hdr { position: absolute; right: 64px; top: 34px; display: flex; align-items: baseline; gap: 20px; }
      .hdr .ttl { font-family: var(--font-display); font-size: 30px; font-weight: 600; }
      .hdr .count { font-family: var(--font-mono); font-size: 20px; color: var(--muted); }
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
writeFileSync(join(project, 'index.html'), html);

// One frame mid-way through each scene (some steps still dim) and one near its end (all lit).
const times = [1.5, ...scenes.flatMap((s) => [+(s.start + s.dur * 0.5).toFixed(1), +(s.start + s.dur - 0.9).toFixed(1)]), +(TOTAL - 0.8).toFixed(1)];
console.log(JSON.stringify({
  provider, voice, speed, theme,
  total_seconds: TOTAL,
  scenes: scenes.map((s) => ({ n: s.i + 1, title: s.title, start: s.start, seconds: s.dur })),
  warnings,
  next: [`npx --yes ${hf} lint`, `npx --yes ${hf} snapshot --at ${times.join(',')}`, `npx --yes ${hf} render --output renders/video.mp4 --quality standard`],
}, null, 2));
