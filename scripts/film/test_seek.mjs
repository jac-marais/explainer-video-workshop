import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { argumentsFor, stillTimes, renderRange, chromiumLaunchArgs, loadTimeoutMilliseconds } from './seek-browser.mjs';
import { concatList, frameRanges } from './render-seek.mjs';
import { chooseEncoder, encoderSettings, ffmpegThreads, JPEG_TO_BT709, PNG_TO_BT709 } from './encoder.mjs';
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
  assert.ok(chromiumLaunchArgs().includes('--renderer-process-limit=2'));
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
