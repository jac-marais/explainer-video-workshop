// Renders small invented pages in the installed Chrome. Set PLAYWRIGHT to Playwright's index.js; without it every test here is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  return { output, ...spawnSync('node', [RENDER, '--project', folder, '--fps', '10', ...options, output], { encoding: 'utf8' }) };
}

test('a timeline that registers late needs a longer load timeout', { skip }, t => {
  const folder = project(t, { script: 'setTimeout(() => { window.__timelines = { film: { seek() {} } }; }, 1500);' });
  const early = render(folder, 'early.mp4', '--load-timeout', '0.5');
  assert.equal(early.status, 1);
  assert.match(early.stderr, /timeline did not register within 0\.5 s; .*--load-timeout/);
  assert.equal(render(folder, 'late.mp4', '--load-timeout', '10').status, 0);
});
