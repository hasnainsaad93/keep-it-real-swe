import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const skill = resolve(import.meta.dirname, '../skills/spec-to-video');
const builder = join(skill, 'scripts/build.mjs');
const start = join(skill, 'scripts/start.sh');
const scene = { title: 'Bakery', segs: ['Order <two> & wait.'], art: 'scenes/order.svg' };

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'video test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'project');
  mkdirSync(join(dir, 'scenes'), { recursive: true });
  copyFileSync(builder, join(dir, 'build.mjs'));
  const write = (file, data) => writeFileSync(join(dir, file), data);
  const story = (scenes, extra = {}) => write('story.json', JSON.stringify({ scenes, ...extra }));
  story([scene]);
  write(scene.art, '<circle r="10"/>');
  const run = (args = ['--validate'], env = {}) => spawnSync(process.execPath, ['build.mjs', ...args], {
    cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env },
  });
  return { base, dir, write, story, run };
}

function rejected(result, pattern) {
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /at file:|SyntaxError/);
}

test('bundled example validates offline without recording or rendering', () => {
  const result = spawnSync(process.execPath, [builder, '--project', join(skill, 'assets/example'), '--validate'],
    { encoding: 'utf8', env: { PATH: '' } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { scenes: 3, warnings: [] });
});

test('rejects absolute paths, traversal, non-SVG and missing files', t => {
  const { base, story, run } = fixture(t);
  writeFileSync(join(base, 'other.svg'), '<circle/>');
  for (const art of ['../other.svg', 'scenes/../../other.svg', join(base, 'other.svg'), 'C:\\other.svg',
    'story.json', 'scenes/missing.svg', 42]) {
    story([{ ...scene, art }]);
    rejected(run(), /relative|Cannot read/);
  }
});

test('refuses symbolic links in inputs, directories and outputs', t => {
  const { base, dir, story, run } = fixture(t);
  writeFileSync(join(base, 'other.svg'), '<circle/>');
  symlinkSync(join(base, 'other.svg'), join(dir, 'alias.svg'));
  symlinkSync(base, join(dir, 'outside'));
  for (const art of ['alias.svg', 'outside/other.svg']) {
    story([{ ...scene, art }]);
    rejected(run(), /symbolic links/);
  }
  story([scene]);
  symlinkSync(base, join(dir, 'assets'));
  rejected(run(['--provider', 'say']), /without links/);
  assert.ok(!existsSync(join(base, 'voice')));
});

test('rejects active markup, remote resources and malformed SVG', t => {
  const { write, run } = fixture(t);
  for (const svg of ['<script/>', '<foreignObject/>', '<image href="photo.png"/>', '<g onload="x"/>',
    '<rect style="fill:red"/>', '<style/>', '<path fill="url(https://example.org/paint)"/>',
    '<!DOCTYPE svg>', '<g></text>', '<g>', '<circle r="2" r="3"/>', '<rect width=20/>']) {
    write(scene.art, svg);
    rejected(run(), /Scene 1:/);
  }
});

test('invalid final scene fails before any voice setup, external request or file writes', t => {
  const { dir, story, write, run } = fixture(t);
  story([scene, { ...scene, art: 'scenes/invalid.svg' }]);
  write('scenes/invalid.svg', '<style/>');
  rejected(run(['--provider', 'elevenlabs']), /Scene 2:/);
  assert.ok(!existsSync(join(dir, 'assets')));
  assert.ok(!existsSync(join(dir, 'index.html')));
});

test('gives actionable errors and preserves optional title cards and timing warnings', t => {
  const { story, write, run } = fixture(t);
  write('story.json', '{');
  rejected(run(), /Invalid JSON/);
  story([{ ...scene, segs: [' '] }]);
  rejected(run(), /segs/);
  story([{ ...scene, art: undefined }, scene]);
  write(scene.art, '<g data-s="1"/>');
  assert.equal(JSON.parse(run().stdout).warnings.length, 2);
  rejected(run(['--provider', 'elevenlabs']), /ELEVENLABS_API_KEY/);
  rejected(run(['--validate', '--speed', '0']), /positive/);
  rejected(run(['--valdiate']), /--help/);
});

test('rebuilds safe SVG and escapes text in real HTML, with offline fixture audio', t => {
  const { base, dir, write, story, run } = fixture(t);
  story([scene], { title: 'Tea & <cake>' });
  write(scene.art, `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">
    <!-- sample --><defs><linearGradient id="fade"><stop offset="0" stop-color="red"/></linearGradient></defs>
    <g data-s='0'><path class="draw" stroke="url(#fade)" d="M0 1 L2 3"/>
    <text>Tea &amp; sugar</text></g></svg>`);
  // A local test double reads the sentence from stdin. FFmpeg and ffprobe are real.
  writeFileSync(join(base, 'say'), `#!/bin/sh
cat > received.txt
exec ffmpeg -v error -f lavfi -i sine=duration=0.4 "$6"
`, { mode: 0o755 });
  const result = run(['--provider', 'say'], { PATH: base + ':' + process.env.PATH });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'received.txt'), 'utf8'), scene.segs[0]);
  const page = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.match(page, /Tea &amp; &lt;cake&gt;/);
  assert.match(page, /Order &lt;two&gt; &amp; wait/);
  assert.match(page, /Tea &amp; sugar/);
  assert.match(page, /id="drawing-0-fade"/);
  assert.ok(page.includes('stroke="url(#drawing-0-fade)"'));
  assert.match(page, /pathLength="1"/);
  assert.doesNotMatch(page, /<!-- sample -->/);
  assert.equal(run(['--provider', 'say']).status, 0, 'reuses cached clip');
});

test('launcher protects existing folders, never selects cloud speech for a demo and lists missing tools', t => {
  const { base, dir } = fixture(t);
  const launch = (...args) => spawnSync('/bin/bash', [start, ...args], {
    cwd: base, encoding: 'utf8', env: { PATH: base, HOME: base },
  });
  for (const tool of ['dirname', 'basename', 'uname']) symlinkSync('/usr/bin/' + tool, join(base, tool));
  rejected(launch('demo', dir), /already exists/);
  rejected(launch('demo', '--provider', 'elevenlabs'), /uses local speech/);
  const check = launch('check');
  rejected(check, /Node.js >=22.19.0/);
  assert.match(check.stderr, /FFmpeg/);
  assert.match(check.stderr, /uv/);
  assert.ok(!existsSync(join(base, 'spec-to-video-demo')));
});

test('an explicitly selected external voice sends only the spoken text and model in a mocked request', t => {
  const { run, write, story, dir } = fixture(t);
  story([scene], { say: { Order: 'Choose' }, brand: 'Private label' });
  write('mock.mjs', `
    import assert from 'node:assert/strict';
    import { writeFileSync } from 'node:fs';
    globalThis.fetch = async (url, opts) => {
      assert.equal(url, 'https://api.elevenlabs.io/v1/text-to-speech/demo?output_format=mp3_44100_128');
      assert.equal(opts.headers['xi-api-key'], 'mock-key');
      assert.equal(process.env.ELEVENLABS_API_KEY, undefined);
      assert.equal(opts.redirect, 'error');
      writeFileSync('sent.json', opts.body);
      return new Response('test response', { status: 403 });
    };
  `);
  const result = run(['--provider', 'elevenlabs', '--voice', 'demo'], {
    NODE_OPTIONS: '--import=./mock.mjs', ELEVENLABS_API_KEY: 'mock-key',
  });
  rejected(result, /ElevenLabs answered 403/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'sent.json'), 'utf8')), {
    text: 'Choose <two> & wait.', model_id: 'eleven_multilingual_v2',
  });
});
