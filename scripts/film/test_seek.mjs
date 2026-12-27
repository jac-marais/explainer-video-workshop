import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { argumentsFor, stillTimes, renderRange, chromiumLaunchArgs, loadTimeoutMilliseconds } from './seek-browser.mjs';
import { concatList, frameRanges } from './render-seek.mjs';
import { chooseEncoder, encoderSettings, ffmpegThreads, JPEG_TO_BT709, PNG_TO_BT709 } from './encoder.mjs';
import { SegmentCache, captionRanges, worstBlockDifference } from './segment-cache.mjs';
import { gpuArguments, gpuMode, isHardware, launchOnGpu } from './browser-gpu.mjs';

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
  for (const argument of ['--renderer-process-limit=2', '--disable-lcd-text']) assert.ok(chromiumLaunchArgs().includes(argument));
});

test('segment list escapes apostrophes and keeps every join on its frame', () => {
  const list = concatList([{ path: "/tmp/clip-'#.mp4", frameCount: 1 }, { path: '/tmp/b.mp4', frameCount: 1 }, { path: '/tmp/c.mp4', frameCount: 1 }], 30);
  assert.match(list, /^ffconcat version 1\.0\nfile '\/tmp\/clip-'\\''#\.mp4'\n/);
  const durations = [...list.matchAll(/duration (\S+)/g)].map(match => match[1]);
  assert.deepEqual(durations, ['0.033333', '0.033334', '0.033333']);
});

test('workers split a range without gaps', () => {
  assert.deepEqual(frameRanges(24, 31, 2), [{ first: 24, last: 26 }, { first: 26, last: 28 }, { first: 28, last: 30 }, { first: 30, last: 31 }]);
  assert.deepEqual(frameRanges(0, 1, 2), [{ first: 0, last: 1 }]);
  assert.deepEqual(frameRanges(0, 5000, 1), [{ first: 0, last: 5000 }]);
  const long = frameRanges(0, 5000, 2);
  assert.equal(long.length, 21);
  assert.ok(long.every(({ first }, index) => first === (long[index - 1]?.last ?? 0)));
});

test('an encoder that fails its test falls back to libx264 with a warning', () => {
  const tried = [], warnings = [];
  const choose = (name, platform, works) => chooseEncoder(name, '4', { platform, warn: line => warnings.push(line),
    test: settings => { tried.push(settings.name); return works === settings.name ? null : 'no device'; } }).name;
  assert.equal(choose('libx264', 'linux'), 'libx264');
  assert.deepEqual([tried, warnings], [[], []]);
  assert.equal(choose('auto', 'linux', 'h264_vaapi'), 'h264_vaapi');
  assert.deepEqual(tried.splice(0), ['h264_nvenc', 'h264_vaapi']);
  assert.equal(choose('auto', 'darwin', 'h264_videotoolbox'), 'h264_videotoolbox');
  assert.equal(choose('h264_amf', 'win32'), 'libx264');
  assert.equal(choose('auto', 'freebsd'), 'libx264');
  assert.match(warnings.at(-1), /WARNING.*libx264/);
  assert.throws(() => choose('mystery'), /--encoder needs one of/);
  assert.ok(encoderSettings('libx264', '3').output.join(' ').includes('-crf 18 -threads 3'));
});

test('a graphics backend counts only when WebGL reaches hardware', async () => {
  for (const mode of ['auto', 'on', 'off']) assert.equal(gpuMode({ '--gpu': mode }), mode);
  assert.equal(gpuMode({}), 'auto');
  assert.throws(() => gpuMode({ '--gpu': 'yes' }), /--gpu/);
  for (const software of ['Google SwiftShader', 'llvmpipe (invented)', '', null]) assert.equal(isHardware(software), false);
  assert.equal(isHardware('Example Graphics 100'), true);

  let closed = 0;
  const fakeLaunch = renderers => async backendArguments => {
    const renderer = renderers[backendArguments.find(argument => argument.startsWith('--use-angle=')).slice('--use-angle='.length)];
    if (renderer instanceof Error) throw renderer;
    return { close: async () => { closed++; }, newPage: async () => ({ evaluate: async () => renderer, close: async () => {} }) };
  };
  const found = await launchOnGpu(fakeLaunch({ 'gl-egl': 'llvmpipe', vulkan: 'Example Graphics 100' }), { platform: 'linux' });
  assert.equal(found.renderer, 'Example Graphics 100');
  assert.equal(closed, 1);
  const none = await launchOnGpu(fakeLaunch({ 'gl-egl': new Error('no display'), vulkan: null }), { platform: 'linux' });
  assert.equal(none.browser, undefined);
  assert.deepEqual(none.attempts, ['gl-egl: no display', 'vulkan: no WebGL']);
  assert.ok(gpuArguments('metal').includes('--use-angle=metal'));
});

test('load timeout accepts positive seconds only', () => {
  assert.equal(loadTimeoutMilliseconds({}), 30000);
  assert.equal(loadTimeoutMilliseconds({ '--load-timeout': '0.5' }), 500);
  for (const seconds of ['0', '-1', 'soon', 'Infinity']) assert.throws(() => loadTimeoutMilliseconds({ '--load-timeout': seconds }), /--load-timeout/);
});

test('pure red captures become BT.709 red', { skip: ffmpegMissing }, () => {
  for (const [codec, pixelFormat, filter] of [['mjpeg', 'yuvj420p', JPEG_TO_BT709], ['png', 'rgb24', PNG_TO_BT709]]) {
    const image = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64,format=rgb24', '-frames:v', '1',
      '-pix_fmt', pixelFormat, '-c:v', codec, '-q:v', '2', '-f', 'image2pipe', '-']).stdout;
    const { stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-c:v', codec, '-i', '-', '-vf', filter, '-f', 'rawvideo', '-'], { input: image });
    assert.equal(stdout.length, 64 * 64 * 1.5, String(stderr));
    const [y, u, v] = [stdout[0], stdout[64 * 64], stdout[64 * 64 * 1.25]];
    assert.ok(y >= 61 && y <= 64 && u >= 101 && u <= 103 && v >= 238 && v <= 241, `${codec}: Y ${y}, U ${u}, V ${v}`);
  }
});

test('segments restart at each caption and hold at most 96 frames', () => {
  assert.deepEqual(captionRanges(0, 250, [100, 0, 100]), [{ first: 0, last: 96 }, { first: 96, last: 100 }, { first: 100, last: 196 }, { first: 196, last: 250 }]);
  assert.deepEqual(captionRanges(50, 200, []), [{ first: 50, last: 146 }, { first: 146, last: 200 }], 'a page without captions gets a fixed grid');
  assert.deepEqual(captionRanges(50, 90, [0, 50, 90, 400]), [{ first: 50, last: 90 }]);
});

test('a small stale spot counts and a missing frame is refused', { skip: ffmpegMissing }, t => {
  const folder = cacheFolder(t);
  const clip = (name, spot, frames) => {
    const path = join(folder, name);
    spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', `testsrc2=s=640x360:r=10,format=yuv420p,drawbox=x=320:y=160:w=16:h=16:c=${spot}:t=fill`, '-frames:v', frames, '-crf', '18', path]);
    return path;
  };
  const cached = clip('cached.mp4', 'gray', 5);
  assert.ok(worstBlockDifference(cached, clip('same.mp4', 'gray', 5), 5) <= 1);
  assert.ok(worstBlockDifference(cached, clip('spot.mp4', 'white', 5), 5) > 50);
  assert.throws(() => worstBlockDifference(cached, clip('short.mp4', 'gray', 4), 5), /do not both hold 5 readable frames/);
  assert.throws(() => worstBlockDifference(cached, join(folder, 'missing.mp4'), 5), /do not both hold/);
});

function cacheFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), 'segment-cache-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('two writers with one process ID can store the same segment at once', async t => {
  const folder = cacheFolder(t), drawn = join(folder, 'drawn.mp4'), cachePath = join(folder, 'cache', 'segment-same.mp4');
  writeFileSync(drawn, Buffer.alloc(2e6, 'an invented segment'));
  // Threads share a process ID, as processes in two containers can.
  const writer = first => new Promise((resolve, reject) => new Worker(`
    const { workerData } = require('node:worker_threads');
    import(workerData.module).then(({ SegmentCache }) => {
      const cache = new SegmentCache(workerData.folder);
      for (let round = 0; round < 30; round++) cache.store(workerData.segment, workerData.drawn);
    });`, { eval: true, workerData: { module: new URL('./segment-cache.mjs', import.meta.url).href, folder: join(folder, 'cache'), segment: { first, cachePath }, drawn } })
    .on('error', reject).on('exit', resolve));
  await Promise.all([0, 0, 96, 96].map(writer));
  assert.deepEqual(readdirSync(join(folder, 'cache')), ['segment-same.mp4']);
  assert.ok(readFileSync(cachePath).equals(readFileSync(drawn)));
});

test('another browser, GPU, encoder, frame rate or capture format misses the cache', { skip: ffmpegMissing }, async t => {
  const folder = cacheFolder(t), cache = new SegmentCache(join(folder, 'cache')), pageFile = join(folder, 'index.html');
  writeFileSync(pageFile, '<p>An invented page</p>');
  const page = { evaluate: async callback => String(callback).includes('FILM') ? [] : null };
  const run = { page, inputs: new Set([pageFile]), browser: { version: () => '1.0' }, renderer: null, format: 'png', settings: encoderSettings('libx264', '4'), project: folder, first: 0, last: 10, fps: 30, trustSignatures: false };
  const path = async change => (await cache.plan({ ...run, ...change }))[0].cachePath, original = await path({});
  assert.equal(await path({}), original);
  const changes = { browser: { version: () => '1.1' }, renderer: 'Invented GPU', settings: encoderSettings('libx264', '2'), fps: 25, format: 'jpeg', last: 11 };
  for (const [name, value] of Object.entries(changes)) assert.notEqual(await path({ [name]: value }), original, name);
});

test('pruning deletes the segments unused longest and never one the film uses', t => {
  const cache = new SegmentCache(cacheFolder(t));
  const paths = ['a', 'b', 'c', 'd'].map((name, age) => {
    const path = join(cache.folder, `segment-${name}.mp4`);
    writeFileSync(path, Buffer.alloc(100));
    utimesSync(path, 1000 + age, 1000 + age);
    return path;
  });
  writeFileSync(join(cache.folder, 'narration-x.m4a'), Buffer.alloc(900));
  cache.prune([paths[0]], 200);
  assert.deepEqual(paths.map(path => existsSync(path)), [true, false, false, true]);
  cache.prune([paths[0], paths[3]], 1);
  assert.equal(readdirSync(cache.folder).length, 3);
});
