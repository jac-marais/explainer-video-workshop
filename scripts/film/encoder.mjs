// H.264 encoder settings for captured frames. libx264 is the default; hardware encoders are opt-in and must pass a one-second test first.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Chrome's JPEG is BT.601, so the filter names both matrices; without them the BT.709 tag would sit on BT.601 pixels.
export const JPEG_TO_BT709 = 'scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p';
export const PNG_TO_BT709 = 'scale=out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+bicubic,format=yuv420p';
const TAGS = ['-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
const TAG_FILTER = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
// Some hardware encoders leave the colour tags out of the bitstream.
const TAG_BITSTREAM = ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'];
const HARDWARE = {
  h264_videotoolbox: { quality: ['-q:v', '65'] },
  h264_nvenc: { quality: ['-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'] },
  h264_qsv: { quality: ['-global_quality', '19'], upload: 'format=nv12' },
  h264_vaapi: { device: ['-init_hw_device', 'vaapi=gpu', '-filter_hw_device', 'gpu'], quality: ['-qp', '19'], upload: 'format=nv12,hwupload' },
  h264_amf: { quality: ['-rc', 'cqp', '-qp_i', '18', '-qp_p', '20', '-qp_b', '22'] },
};
const PLATFORM_ENCODERS = {
  darwin: ['h264_videotoolbox'],
  linux: ['h264_nvenc', 'h264_vaapi', 'h264_qsv'],
  win32: ['h264_nvenc', 'h264_amf', 'h264_qsv'],
};
export const ENCODERS = ['libx264', 'auto', ...Object.keys(HARDWARE)];

export function ffmpegThreads(env = process.env) {
  const threads = env.FFMPEG_THREADS || '4';
  if (!/^[1-9][0-9]*$/.test(threads)) throw new Error(`FFMPEG_THREADS=${threads} is not a positive integer`);
  return threads;
}

// Returns the ffmpeg arguments that go before the input, after the capture's own colour filter, and before the output path.
export function encoderSettings(name, threads) {
  if (name === 'libx264') {
    return { name, device: [], filter: TAG_FILTER, output: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-threads', threads, ...TAGS] };
  }
  const { device = [], quality, upload } = HARDWARE[name];
  return { name, device, filter: [TAG_FILTER, upload].filter(Boolean).join(','), output: ['-c:v', name, ...quality, ...TAGS, ...TAG_BITSTREAM] };
}

export function testEncoder(settings) {
  const folder = mkdtempSync(join(tmpdir(), 'encoder-test-')), clip = join(folder, 'clip.mp4');
  try {
    const encode = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', ...settings.device, '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=1',
      '-vf', `format=yuv420p,${settings.filter}`, ...settings.output, clip], { encoding: 'utf8', timeout: 30000 });
    if (encode.status !== 0) return encode.stderr?.trim().split('\n').pop() || 'the test encode failed';
    const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-of', 'json', '-show_entries',
      'stream=nb_read_frames,pix_fmt,color_range,color_space,color_primaries,color_transfer', clip], { encoding: 'utf8', timeout: 30000 });
    const { nb_read_frames: frames, ...tags } = JSON.parse(probe.stdout || '{}').streams?.[0] ?? {};
    const wanted = { pix_fmt: 'yuv420p', color_range: 'tv', color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' };
    if (frames !== '30' || Object.keys(wanted).some(key => tags[key] !== wanted[key])) return `the test clip has ${frames} of 30 frames and tags ${JSON.stringify(tags)}`;
    return null;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function chooseEncoder(requested = 'libx264', threads = ffmpegThreads(), { platform = process.platform, test = testEncoder, warn = console.error } = {}) {
  if (!ENCODERS.includes(requested)) throw new Error(`--encoder needs one of ${ENCODERS.join(', ')}`);
  const candidates = requested === 'libx264' ? [] : requested === 'auto' ? PLATFORM_ENCODERS[platform] ?? [] : [requested];
  for (const name of candidates) {
    const settings = encoderSettings(name, threads), problem = test(settings);
    if (!problem) return settings;
    warn(`encoder ${name} does not work here: ${problem}`);
  }
  if (requested !== 'libx264') warn('WARNING: no hardware encoder works here; using libx264');
  return encoderSettings('libx264', threads);
}

const MAXIMUM_WAITING_BYTES = 16e6;

// Pipes captured images into one ffmpeg. format is 'png' or 'jpeg'.
export function startEncoder({ settings, path, fps, format }) {
  const [codec, toBt709] = format === 'png' ? ['png', PNG_TO_BT709] : ['mjpeg', JPEG_TO_BT709];
  const ffmpeg = spawn('ffmpeg', ['-nostdin', '-n', '-loglevel', 'error', ...settings.device, '-f', 'image2pipe', '-framerate', String(fps), '-c:v', codec, '-i', '-',
    '-vf', `${toBt709},${settings.filter}`, ...settings.output, '-r', String(fps), path], { stdio: ['pipe', 'inherit', 'inherit'] });
  const closed = new Promise(resolve => {
    ffmpeg.on('error', error => resolve(error));
    ffmpeg.on('close', (code, signal) => resolve(code === 0 ? null : new Error(`ffmpeg failed: ${signal || code}`)));
  });
  const stopped = closed.then(error => { throw error || new Error('ffmpeg closed during capture'); });
  stopped.catch(() => {});
  let inputError, waitingBytes = 0;
  ffmpeg.stdin.on('error', error => { inputError = error; });
  return {
    // Capture runs ahead of ffmpeg by up to MAXIMUM_WAITING_BYTES of images.
    async write(image) {
      if (inputError || ffmpeg.exitCode !== null || ffmpeg.signalCode) throw inputError || new Error('ffmpeg exited during capture');
      waitingBytes += image.length;
      const taken = new Promise(resolve => ffmpeg.stdin.write(image, () => { waitingBytes -= image.length; resolve(); }));
      if (waitingBytes > MAXIMUM_WAITING_BYTES) await Promise.race([taken, stopped]);
    },
    async finish() {
      ffmpeg.stdin.end();
      const error = await closed;
      if (error) throw error;
    },
    async abort() {
      // Closing the pipe wakes ffmpeg when capture fails before its first frame.
      ffmpeg.stdin.destroy();
      ffmpeg.kill('SIGTERM');
      await closed;
    },
  };
}
