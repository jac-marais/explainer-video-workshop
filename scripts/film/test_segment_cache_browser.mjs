// Edits small invented films and checks which segments --cache draws again. Set PLAYWRIGHT to Playwright's index.js; without it every test here is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const skip = !process.env.PLAYWRIGHT && 'PLAYWRIGHT is not set';
const RENDER = new URL('./render-seek.mjs', import.meta.url).pathname;
const FPS = 10;

// Three scenes of ten frames. Each scene moves a box and shows one caption.
const CAPTIONS = ['A seed rests.', 'A root grows.', 'A leaf opens.'].map((text, index) => (
  { id: `c${index}`, scene_id: `s0${index + 1}`, start: index, end: index + 1, text }));

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="tokens.css">
<style>@font-face { font-family: Example; src: url(example.woff2) } html, body { margin: 0; background: #fff } #box { position: absolute; top: 200px; width: 80px; height: 80px; background: var(--box) }
#photo { position: absolute; top: 400px } .caption { position: absolute; top: 900px; visibility: hidden; font: 40px Example, sans-serif }</style></head>
<body><div id="root" data-composition-id="film" data-duration="3">VIEW<div id="box"></div><img id="photo" src="photo.svg"></div>
<script src="data.js"></script><script src="film.js"></script></body></html>`;

const FILM = `const boxes = FILM.captions.map(caption => {
  const line = root.appendChild(document.createElement('div'));
  line.className = 'caption';
  line.appendChild(document.createElement('span')).textContent = caption.text;
  return line;
});
window.__timelines = { film: { seek(time) {
  const now = time + 1e-9;
  FILM.captions.forEach(({ start, end }, index) => { boxes[index].style.visibility = now >= start && now < end ? 'visible' : 'hidden'; });
  const scene = FILM.captions.findLast(({ start }) => now >= start) ?? FILM.captions[0];
  box.style.left = Math.round((time - scene.start) * 100) + 'px';
  PAINT
} } };`;
const CANVAS = { view: '<canvas id="view" width="300" height="100"></canvas>', paint: 'const pen = view.getContext("2d"); pen.clearRect(0, 0, 300, 100); pen.fillRect(0, 0, 50 + time * 80, 60);' };
const PICTURE = colour => `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="${colour}"/></svg>`;

function film(t, { view = '', paint = '' } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'segment-cache-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const files = { 'index.html': PAGE.replace('VIEW', view), 'film.js': FILM.replace('PAINT', paint), 'tokens.css': ':root { --box: #c33 }', 'photo.svg': PICTURE('#393'), 'example.woff2': 'an invented font' };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  const project = { folder, run: 0, edit: (name, change) => writeFileSync(join(folder, name), change(readFileSync(join(folder, name), 'utf8'))),
    captions: captions => writeFileSync(join(folder, 'data.js'), `window.FILM=${JSON.stringify({ duration: 3, captions })};\n`) };
  project.captions(CAPTIONS);
  return project;
}

function render(project, ...options) {
  const output = join(project.folder, `film${project.run++}.mp4`);
  const result = spawnSync('node', [RENDER, '--project', project.folder, '--fps', String(FPS), '--workers', '1', '--gpu', 'off', '--cache', join(project.folder, 'cache'), ...options, output],
    { encoding: 'utf8', env: { ...process.env, ...project.env } });
  return { ...result, output };
}

function reused(project, ...options) {
  const result = render(project, ...options);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.match(/cache: (\d+ of \d+) segments reused/)[1];
}

function pixels(path) {
  const { stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'framemd5', '-'], { encoding: 'utf8' });
  assert.ok(stdout.split('\n').some(line => /^0,/.test(line)), stderr);
  return stdout;
}

const reword = index => CAPTIONS.map((caption, at) => at === index ? { ...caption, text: 'A stem bends.' } : caption);

for (const [kind, view] of [['DOM', {}], ['canvas', CANVAS]]) {
  test(`a ${kind} film redraws only the segment of an edited caption`, { skip }, t => {
    const project = film(t, view);
    assert.equal(reused(project), '0 of 3');
    assert.equal(reused(project), '3 of 3');
    project.captions(reword(1));
    const edited = render(project);
    assert.match(edited.stdout, /cache: 2 of 3 segments reused, 10 of 30 frames drawn/);
    rmSync(join(project.folder, 'cache'), { recursive: true });
    assert.equal(pixels(edited.output), pixels(render(project).output), 'an assembled film equals a film drawn from nothing');
  });

  test(`a ${kind} film redraws every segment that an edit can change`, { skip }, t => {
    const project = film(t, view);
    assert.equal(reused(project), '0 of 3');
    const edits = [
      ['a style token', () => project.edit('tokens.css', css => css.replace('#c33', '#33c'))],
      ['an image', () => project.edit('photo.svg', () => PICTURE('#939'))],
      ['a font', () => project.edit('example.woff2', () => 'another invented font')],
      ['scene code', () => project.edit('film.js', code => code.replace('* 100', '* 90 + 5'))],
    ];
    for (const [name, edit] of edits) {
      edit();
      assert.equal(reused(project), '0 of 3', name);
      assert.equal(reused(project), '3 of 3', `${name}, unchanged since`);
    }
    project.env = { FFMPEG_THREADS: '2' };
    assert.equal(reused(project), '0 of 3', 'an encoder argument');
  });
}

test('captions of one scene that start between frames are redrawn alone', { skip }, t => {
  const project = film(t, CANVAS), between = captions => captions.map(caption => ({ ...caption, scene_id: 's01', start: caption.start && caption.start + 0.04, end: caption.end + 0.04 }));
  project.captions(between(CAPTIONS));
  assert.equal(reused(project), '0 of 3');
  project.captions(between(reword(1)));
  assert.match(render(project).stdout, /cache: 2 of 3 segments reused, 10 of 30 frames drawn/);
});

test('a DOM scene that moves by whole frames keeps its segments', { skip }, t => {
  const project = film(t);
  assert.equal(reused(project), '0 of 3');
  const later = CAPTIONS.map(caption => caption.scene_id === 's01' ? { ...caption, end: 1.3 } : { ...caption, start: caption.start + 0.3, end: caption.end + 0.3 });
  project.captions(later);
  project.edit('index.html', page => page.replace('data-duration="3"', 'data-duration="3.3"'));
  assert.equal(reused(project), '2 of 3');
});

test('a style that a script rewrites belongs to the key', { skip }, t => {
  const project = film(t, { paint: 'sheet.replaceSync("#box { background: rgb(0, 90, 0) !important }");' });
  project.edit('film.js', code => `const sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [sheet];\n${code}`);
  assert.equal(reused(project), '0 of 3');
  project.edit('film.js', code => code.replace('90', '30'));
  assert.equal(reused(project), '0 of 3');
});

test('a canvas film that uses its caption texts for anything else redraws everything', { skip }, t => {
  const readers = {
    'a second read while loading': ['', code => `const letters = FILM.captions[1].text.length;\n${code}`],
    'a caption inside a sentence of the page': ['', code => code.replace('= caption.text', '= caption.text; line.append("!")')],
  };
  for (const [name, [paint, change]] of Object.entries(readers)) {
    const project = film(t, { view: CANVAS.view, paint: CANVAS.paint + paint });
    project.edit('film.js', change);
    assert.equal(reused(project), '0 of 3', name);
    project.captions(reword(1));
    assert.equal(reused(project), '0 of 3', name);
  }
});

test('a canvas segment is not kept when the page breaks what its key assumes', { skip }, t => {
  const breaks = {
    'it reads a caption text after loading': 'pen.fillText(FILM.captions[0].text, 0, 90);',
    'it shows a caption outside its time': 'boxes[0].style.visibility = "visible";',
    'it loads a file while drawing': 'fetch("late.json");',
  };
  for (const [name, paint] of Object.entries(breaks)) {
    const project = film(t, { view: CANVAS.view, paint: CANVAS.paint + paint });
    writeFileSync(join(project.folder, 'late.json'), '{}');
    const first = render(project);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /segments not kept/, name);
    assert.notEqual(reused(project), '3 of 3', name);
  }
});

test('--verify-cache accepts true segments and refuses a false one', { skip }, t => {
  const project = film(t), cache = join(project.folder, 'cache');
  assert.equal(reused(project), '0 of 3');
  assert.match(render(project, '--verify-cache', '3').stdout, /3 of 3 segments reused, 0 of 30 frames drawn, 3 verified/);
  const [first, second] = readdirSync(cache).map(name => join(cache, name));
  writeFileSync(first, readFileSync(second));
  const refused = render(project, '--verify-cache', '3');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /differ from a fresh drawing/);
  assert.match(render(project, '--verify-cache', 'some').stderr, /--verify-cache needs a whole number/);
});

test('a failed run leaves no partial segment in the cache', { skip }, t => {
  const project = film(t, { paint: 'if (time > 1.4) throw new Error("the invented scene breaks");' }), cache = join(project.folder, 'cache');
  assert.equal(render(project).status, 1);
  for (const name of readdirSync(cache)) assert.match(name, /^segment-[0-9a-f]{64}\.mp4$/);
});
