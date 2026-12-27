// Renders small invented pages in the installed Chrome. Set PLAYWRIGHT to Playwright's index.js; without it every test here is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const skip = !process.env.PLAYWRIGHT && 'PLAYWRIGHT is not set';
const RENDER = new URL('./render-seek.mjs', import.meta.url).pathname;

function project(t, { body = '', head = '', script, duration = 1 }) {
  const folder = mkdtempSync(join(tmpdir(), 'seek-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,">
<style>html,body{margin:0;background:#fff}</style>${head}</head><body><div id="root" data-composition-id="film" data-duration="${duration}">${body}</div>
<script>${script}</script></body></html>`);
  return folder;
}

function render(folder, name, ...options) {
  const output = join(folder, name);
  return { ...spawnSync('node', [RENDER, '--project', folder, '--fps', '10', ...options, output], { encoding: 'utf8' }), output };
}

test('a timeline that registers late needs a longer load timeout', { skip }, t => {
  const folder = project(t, { script: 'setTimeout(() => { window.__timelines = { film: { seek() {} } }; }, 1500);' });
  const early = render(folder, 'early.mp4', '--load-timeout', '0.5');
  assert.equal(early.status, 1);
  assert.match(early.stderr, /timeline did not register within 0\.5 s; .*--load-timeout/);
  assert.equal(render(folder, 'late.mp4', '--load-timeout', '10').status, 0);
});

const TIMELINE = seek => `window.__timelines = { film: { seek(time) { const frame = Math.round(time * 10); ${seek} } } };`;
const captured = result => Number(result.stdout.match(/, (\d+) captured/)?.[1] ?? assert.fail(result.stderr));

test('a film without sound is captured once per different picture', { skip }, t => {
  const box = '<div id="box" style="width:80px;height:80px;background:#c33"></div>';
  const cases = [
    ['a still page', { body: box, script: TIMELINE('') }, 2],
    ['a box that moves every fifth frame', { body: box, script: TIMELINE('box.style.marginLeft = Math.floor(frame / 5) * 40 + "px";') }, 3],
    ['a hidden caption that changes', { body: `${box}<p id="later" style="position:absolute;opacity:0"></p>`, script: TIMELINE('later.textContent = "Line " + frame;') }, 2],
    ['a hidden box in the flow that grows', { body: `<p id="push" style="opacity:0;margin:0"></p>${box}`, script: TIMELINE('push.style.height = frame * 20 + "px";') }, 10],
    ['a hidden sibling that a selector reads', { head: '<style>#flag.on ~ #box { background: #33c !important }</style>',
      body: `<i id="flag" style="position:absolute;opacity:0"></i>${box}`, script: TIMELINE('flag.className = frame % 2 ? "on" : "";') }, 10],
    ['a canvas', { body: '<canvas id="view" width="80" height="80"></canvas>', script: TIMELINE('view.getContext("2d").fillRect(0, 0, frame, 9);') }, 10],
    ['a rule that a script rewrites', { body: '<div id="box" style="width:80px;height:80px"></div>', script: `const sheet = new CSSStyleSheet(); document.adoptedStyleSheets = [sheet];
      ${TIMELINE('sheet.replaceSync(`#box { background: rgb(${frame * 20}, 0, 0) }`);')}` }, 10],
    ['a shadow root', { body: '<div id="host"></div>', script: `host.attachShadow({ mode: "open" }).innerHTML = "<b>0</b>"; ${TIMELINE('host.shadowRoot.querySelector("b").textContent = frame;')}` }, 10],
    ['a running CSS animation', { head: '<style>@keyframes slide { to { margin-left: 400px } } #box { animation: slide 9s linear infinite }</style>', body: box, script: TIMELINE('') }, 10],
  ];
  for (const [name, page, expected] of cases) {
    const folder = project(t, page), result = render(folder, 'film.mp4', '--workers', '1');
    assert.equal(captured(result), expected, name);
    const every = render(folder, 'every.mp4', '--workers', '1', '--capture-every-frame');
    assert.equal(captured(every), 10, name);
    if (!name.includes('running')) assert.equal(pixels(result.output), pixels(every.output), name);
    assert.deepEqual(readdirSync(folder).sort(), ['every.mp4', 'film.mp4', 'index.html'], 'a finished run removes its segments');
  }
});

function pixels(path) {
  const { stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'framemd5', '-'], { encoding: 'utf8' });
  assert.equal(stdout.split('\n').filter(line => /^0,/.test(line)).length, 10, stderr);
  return stdout;
}

test('a picture that changes behind equal markup stops the run', { skip }, t => {
  // A script's text highlight appears nowhere in the markup or the styles.
  const folder = project(t, { head: '<style>::highlight(mark) { background: #c33 }</style>', body: '<p id="line">A seed rests in the soil.</p>',
    script: TIMELINE('const range = new Range(); range.setStart(line.firstChild, 0); range.setEnd(line.firstChild, frame + 1); CSS.highlights.set("mark", new Highlight(range));') });
  const result = render(folder, 'film.mp4', '--workers', '1');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /same markup .* --capture-every-frame/);
  assert.ok(readdirSync(folder).some(name => name.startsWith('.seek-')), 'a failed run keeps its segments');
  assert.equal(render(folder, 'every.mp4', '--workers', '1', '--capture-every-frame').status, 0);
});

test('text has no coloured edges', { skip }, t => {
  const folder = project(t, { body: '<p style="font: 40px sans-serif">A seed rests in the soil.</p>', script: TIMELINE('') }), result = render(folder, 'film.mp4', '--to', '0.1');
  assert.equal(result.status, 0, result.stderr);
  const chroma = spawnSync('ffmpeg', ['-v', 'error', '-i', result.output, '-frames:v', '1', '-vf', 'extractplanes=u+v[u][v];[u][v]vstack', '-f', 'rawvideo', '-']).stdout;
  assert.equal(chroma.length, 1920 * 1080 / 2);
  assert.ok(chroma.every(value => Math.abs(value - 128) <= 2));
});

test('workers join on the right frame and must agree on the duration', { skip }, t => {
  const page = { body: '<div id="box" style="width:80px;height:80px;background:#c33"></div>', script: TIMELINE('box.style.marginLeft = frame * 40 + "px";') };
  const folder = project(t, page);
  const list = render(folder, 'film.ffconcat', '--workers', '3');
  assert.equal(list.status, 0, list.stderr);
  const decoded = spawnSync('ffmpeg', ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', list.output, '-vf', 'crop=1920:2:0:40,format=gray', '-f', 'rawvideo', '-']), frames = decoded.stdout;
  assert.equal(frames.length, 1920 * 2 * 10, String(decoded.stderr));
  const boxStart = index => frames.subarray(index * 1920 * 2, index * 1920 * 2 + 1920).findIndex(value => value < 160);
  assert.deepEqual(Array.from({ length: frames.length / 1920 / 2 }, (_, index) => boxStart(index)), Array.from({ length: 10 }, (_, index) => index * 40));

  const changing = project(t, { ...page, script: `${page.script} root.dataset.duration = 1 + (Date.now() % 100000) / 100000;` });
  const result = render(changing, 'film.mp4', '--workers', '2', '--to', '1');
  assert.match(result.stderr, /data-duration changed between page loads/);
});

test('WebGL pages report their renderer, and --gpu on refuses software', { skip }, t => {
  const page = { body: '<canvas id="view" width="64" height="64"></canvas>', script: `const gl = view.getContext('webgl2', { preserveDrawingBuffer: true });
    ${TIMELINE('gl.clearColor(frame / 10, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);')}` };
  const folder = project(t, page), off = render(folder, 'off.mp4', '--gpu', 'off');
  assert.equal(off.status, 0, off.stderr);
  assert.doesNotMatch(off.stderr, /WARNING/);
  assert.match(off.stdout, /WebGL in software only/);
  const auto = render(folder, 'auto.mp4');
  assert.equal(auto.status, 0, auto.stderr);
  const renderer = auto.stdout.match(/WebGL (.*), encoder/)[1], on = render(folder, 'on.mp4', '--gpu', 'on');
  if (/swiftshader|llvmpipe|software/i.test(renderer)) {
    assert.match(auto.stderr, /WARNING: no GPU for WebGL/);
    assert.equal(on.status, 1);
    assert.match(on.stderr, /--gpu on found no GPU/);
  } else assert.equal(on.status, 0, on.stderr);
  const plain = project(t, { script: TIMELINE('') });
  assert.match(render(plain, 'film.mp4').stdout, /WebGL not used/);
});

test('only WebGL that starts after loading gets the late warning, once', { skip }, t => {
  const startTwice = "for (let i = 0; i < 2; i++) document.createElement('canvas').getContext('webgl2');";
  const during = render(project(t, { script: startTwice + TIMELINE('') }), 'film.mp4', '--workers', '1');
  assert.equal(during.status, 0, during.stderr);
  assert.doesNotMatch(during.stderr, /started WebGL after loading/);
  const after = render(project(t, { script: TIMELINE(`if (frame === 3) { ${startTwice} }`) }), 'film.mp4', '--workers', '1');
  assert.equal(after.status, 0, after.stderr);
  assert.equal(after.stderr.match(/started WebGL after loading/g)?.length, 1, after.stderr);
});

test('a lost WebGL context stops the run', { skip }, t => {
  const folder = project(t, { body: '<canvas id="view" width="64" height="64"></canvas>', script: `const gl = view.getContext('webgl2');
    ${TIMELINE("if (frame === 3) gl.getExtension('WEBGL_lose_context').loseContext();")}` });
  const result = render(folder, 'film.mp4', '--workers', '1', '--gpu', 'off');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /lost its WebGL context/);
});

for (const [variable, listen, value] of [
  ['WAYLAND_DISPLAY', folder => join(folder, 'display'), server => server.address()],
  ['DISPLAY', () => ({ host: '127.0.0.1', port: 0 }), server => `127.0.0.1:${server.address().port - 6000}`],
]) {
  test(`a ${variable} that never answers does not hang the browser`, { skip }, async t => {
    const folder = project(t, { script: TIMELINE('') });
    // This process is busy while the renderer runs, so nothing ever answers on the socket.
    const server = createServer().listen(listen(folder));
    await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
    t.after(() => server.close());
    const { DISPLAY, WAYLAND_DISPLAY, ...env } = process.env;
    const result = spawnSync('node', [RENDER, '--project', folder, '--fps', '10', join(folder, 'film.mp4')], { encoding: 'utf8', timeout: 60000, env: { ...env, [variable]: value(server) } });
    assert.equal(result.status, 0, result.stderr);
  });
}
