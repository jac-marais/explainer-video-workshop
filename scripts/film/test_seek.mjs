import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { argumentsFor, stillTimes, renderRange, chromiumLaunchArgs, loadTimeoutMilliseconds } from './seek-browser.mjs';
import { concatEntry, ffmpegThreads, JPEG_TO_BT709 } from './render-seek.mjs';

const ffmpegMissing = spawnSync('ffmpeg', ['-version']).status !== 0 && 'ffmpeg required';

test('explicit project and finite still times', () => {
  const parsed = argumentsFor(['--project', "/tmp/project-'#", 'out', '0', '1'], ['--project']);
  assert.equal(parsed.project, "/tmp/project-'#");
  assert.deepEqual(stillTimes(parsed.positional.slice(1)), [0, 1]);
  assert.deepEqual(stillTimes([], ['0.5', '0', '1']), [0, 0.5, 1]);
  assert.deepEqual(stillTimes([], ['0.1', '0.2', '0.5']), [0.2, 0.3, 0.4, 0.5]);
  for (const times of [[], ['NaN'], ['Infinity'], ['-1']]) assert.throws(() => stillTimes(times));
  for (const every of [['0', '0', '1'], ['-1', '0', '1'], ['Infinity', '0', '1'], ['1', 'NaN', '1'], ['1', '1', '0']]) {
    assert.throws(() => stillTimes([], every));
  }
  assert.throws(() => argumentsFor([], ['--project']), /--project/);
  assert.throws(() => argumentsFor(['--project'], ['--project']), /missing/);
});

test('render bounds and worker guards', () => {
  assert.deepEqual(renderRange({ '--to': '2', '--workers': '2' }, 3), { fps: 30, workers: 2, first: 0, last: 60 });
  assert.deepEqual(renderRange({ '--from': '1', '--fps': '24' }, 3), { fps: 24, workers: 2, first: 24, last: 72 });
  for (const options of [{ '--workers': '0' }, { '--workers': '1.5' }, { '--fps': '0' }, { '--fps': 'Infinity' },
    { '--from': '-1' }, { '--from': 'NaN' }, { '--from': '2', '--to': '2' }, { '--to': '4' }, { '--to': 'Infinity' }, { '--to': '0.001' }]) {
    assert.throws(() => renderRange(options, 3));
  }
});

test('ffmpeg threads and browser renderer process cap', () => {
  assert.equal(ffmpegThreads({}), '4');
  assert.equal(ffmpegThreads({ FFMPEG_THREADS: '2' }), '2');
  for (const threads of ['0', '1.5', 'two']) assert.throws(() => ffmpegThreads({ FFMPEG_THREADS: threads }));
  assert.ok(chromiumLaunchArgs().includes('--renderer-process-limit=2'));
});

test('concat escapes apostrophes and preserves hashes', () => {
  assert.equal(concatEntry("/tmp/clip-'#.mp4"), "file '/tmp/clip-'\\''#.mp4'\n");
});

test('load timeout accepts positive seconds only', () => {
  assert.equal(loadTimeoutMilliseconds({}), 30000);
  assert.equal(loadTimeoutMilliseconds({ '--load-timeout': '0.5' }), 500);
  for (const seconds of ['0', '-1', 'soon', 'Infinity']) assert.throws(() => loadTimeoutMilliseconds({ '--load-timeout': seconds }), /--load-timeout/);
});

test('a pure red JPEG becomes BT.709 red', { skip: ffmpegMissing }, () => {
  const jpeg = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64,format=rgb24', '-frames:v', '1',
    '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2pipe', '-']).stdout;
  const { stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-i', '-', '-vf', JPEG_TO_BT709, '-f', 'rawvideo', '-'], { input: jpeg });
  assert.equal(stdout.length, 64 * 64 * 1.5, String(stderr));
  const [y, u, v] = [stdout[0], stdout[64 * 64], stdout[64 * 64 * 1.25]];
  assert.ok(y >= 61 && y <= 64 && u >= 101 && u <= 103 && v >= 238 && v <= 241, `Y ${y}, U ${u}, V ${v}`);
});
