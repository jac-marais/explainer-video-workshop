import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BROWSER_OPTIONS, argumentsFor, browserSettings, renderRange, openFilm, openPage, installSignature, pageDuration, seekAndSign, assertPageHealthy } from './seek-browser.mjs';
import { ENCODERS, chooseEncoder, startEncoder } from './encoder.mjs';
import { MAXIMUM_CACHE_BYTES, SEGMENT_FRAMES, SegmentCache, watchInputs } from './segment-cache.mjs';

const usage = `Render a silent film by seeking the paused timeline frame by frame.
  node scripts/film/render-seek.mjs --project DIR OUT.mp4 [--from S] [--to S]
      [--fps 30] [--workers 2] [--page index.html] [--load-timeout 30] [--gpu auto|on|off]
      [--encoder NAME] [--capture-every-frame] [--keep-segments] [--cache DIR [--verify-cache N]]
--from defaults to 0 and --to to data-duration.
Give OUT.ffconcat to keep the encoded segments in .seek-* beside it and write only their list, which render.py muxes in one pass.
OUT is never overwritten. A failed run leaves its .seek-* folder for inspection, and --keep-segments leaves it on success too.
A frame whose visible markup and styles equal the previous frame's is captured once. Frames that show a canvas, video, iframe,
shadow root, moving image or running animation are always captured. Every 25th repeat is captured anyway and must match.
--capture-every-frame turns this off.
--cache keeps encoded segments of up to ${SEGMENT_FRAMES} frames in DIR and redraws only those whose pictures, files, browser, GPU or encoder changed.
segment-cache.mjs owns the key. DIR holds up to ${MAXIMUM_CACHE_BYTES / 1e9} GB, and the segments unused longest go first. --verify-cache redraws N random
reused segments and exits 1 if one shows another picture.
--encoder is libx264 by default. ${ENCODERS.slice(1).join(', ')} are opt-in:
each must pass a one-second test encode, or the run warns and uses libx264. File size and quality differ between encoders.
Use --workers 1 when each page takes long to load or fills the GPU. Each worker's encoder uses FFMPEG_THREADS threads, 4 if unset.
Use this fallback when HyperFrames' bundled browser cannot run on the host.
Add audio afterwards with the post-processing tool.
  scripts/run/py scripts/film/render.py --skip-render OUT.mp4 -o FILM.mp4 --narration MIX.wav
Encoder errors exit 1. See seek-browser.mjs for browser setup, page selection, GPU choice and capture guards.`;

const FLAGS = ['--capture-every-frame', '--keep-segments'];
export const CANARY_INTERVAL = 25;

export function concatList(segments, fps) {
  let rounded = 0, frames = 0;
  return 'ffconcat version 1.0\n' + segments.map(({ path, frameCount }) => {
    frames += frameCount;
    // Rounding the running total keeps every join within a microsecond of its frame.
    const end = Math.round(frames / fps * 1e6), duration = ((end - rounded) / 1e6).toFixed(6);
    rounded = end;
    return `file '${path.replaceAll("'", "'\\''")}'\nduration ${duration}\n`;
  }).join('');
}

// Yields one image per frame and skips the capture when the DOM paints what it painted before.
export class FrameSource {
  constructor({ page, context, errors, inputs, captureEveryFrame }) {
    Object.assign(this, { page, context, errors, inputs, captureEveryFrame, captured: 0, repeated: 0, previous: null });
  }

  async prepare() {
    this.session = await this.context.newCDPSession(this.page);
    await installSignature(this.page);
    // Lossless capture is as fast as JPEG on flat DOM pictures and several times slower on grainy canvas ones.
    this.format = await this.page.evaluate(() => Boolean(document.querySelector('canvas, video, iframe'))) ? 'jpeg' : 'png';
    // A blinking text caret would make equal frames differ.
    await this.page.addStyleTag({ content: '* { caret-color: transparent !important; }' });
    return this;
  }

  async capture() {
    this.captured++;
    const options = this.format === 'png' ? { format: 'png', optimizeForSpeed: true } : { format: 'jpeg', quality: 92 };
    return Buffer.from((await this.session.send('Page.captureScreenshot', options)).data, 'base64');
  }

  async imageAt(frame, fps) {
    const signature = await seekAndSign(this.page, frame / fps);
    let image = this.previous?.image;
    if (this.captureEveryFrame || !signature || signature !== this.previous?.signature) {
      image = await this.capture();
    } else if (this.repeated++ % CANARY_INTERVAL === 0 && !(await this.capture()).equals(image)) {
      throw new Error(`frame ${frame} has the same markup as the frame before it but other pixels; rerun with --capture-every-frame`);
    }
    assertPageHealthy(this.errors);
    this.previous = { signature, image };
    return image;
  }
}

async function captureSegment(source, segment, { fps, settings, cancelled, cache }) {
  const encoder = startEncoder({ settings, path: segment.path, fps, format: source.format });
  try {
    for (let frame = segment.first; frame < segment.last; frame++) {
      if (cancelled()) throw new Error('stopped because another worker failed');
      await encoder.write(await source.imageAt(frame, fps));
      if (cache) segment.keep &&= await cache.describes(segment, frame, source);
      if ((frame - segment.first) % 300 === 0) console.log(`${basename(segment.path)}: frame ${frame - segment.first}/${segment.last - segment.first}`);
    }
    return encoder;
  } catch (error) {
    await encoder.abort();
    throw error;
  }
}

// Workers take the next free range, because some stretches of a film hold far more new pictures than others.
export function frameRanges(first, last, workers) {
  // libx264 starts a new group of pictures within 250 frames anyway, so ranges this long cost no file size.
  const size = workers === 1 ? last - first : Math.min(240, Math.ceil((last - first) / workers / 2)), ranges = [];
  for (let start = first; start < last; start += size) ranges.push({ first: start, last: Math.min(last, start + size) });
  return ranges;
}

// Draws every segment, giving each worker the next free one.
async function drawSegments(segments, workers, firstSource, openSource, { fps, settings, cache }) {
  const queue = [...segments], sources = [];
  let failed = false;
  const finish = async (encoder, segment) => {
    await encoder.finish();
    if (segment.reused) cache.verify(segment, segment.path);
    else if (cache && segment.keep) cache.store(segment, segment.path);
  };
  const work = async worker => {
    let encoder, finishing;
    try {
      const source = worker === 0 ? firstSource : await openSource();
      sources.push(source);
      for (let segment; (segment = queue.shift());) {
        encoder = await captureSegment(source, segment, { fps, settings, cache, cancelled: () => failed });
        await finishing;
        // The next segment is drawn while this encoder writes its last frames.
        finishing = finish(encoder, segment);
        finishing.catch(() => {});
        encoder = null;
      }
      await finishing;
      await source.context.close();
    } catch (error) {
      failed = true;
      // An encoder left open would wait for its next image forever and keep this process alive.
      await encoder?.abort();
      await finishing?.catch(() => {});
      throw error;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(workers, segments.length) }, (_, worker) => work(worker)));
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw errors.find(error => !error.message.startsWith('stopped because')) ?? errors[0];
  return sources;
}

async function main() {
  if (process.argv.includes('--help')) { console.log(usage); return; }
  const { options, positional, project } = argumentsFor(process.argv.slice(2),
    [...BROWSER_OPTIONS, '--from', '--to', '--fps', '--workers', '--encoder', '--cache', '--verify-cache', ...FLAGS], FLAGS);
  if (positional.length !== 1) throw new Error('give one OUT.mp4 path');
  const output = resolve(positional[0]);
  if (existsSync(output)) throw new Error(`output already exists: ${output}`);
  const verifyCount = Number(options['--verify-cache'] ?? 0);
  if (!Number.isInteger(verifyCount) || verifyCount < 0 || (verifyCount && !options['--cache'])) throw new Error('--verify-cache needs a whole number and --cache');
  const cache = options['--cache'] ? new SegmentCache(options['--cache']) : null;
  const pageOptions = { ...browserSettings(options), watchInputs: cache && watchInputs };
  const settings = chooseEncoder(options['--encoder']), captureEveryFrame = options['--capture-every-frame'], started = Date.now();
  const pageName = options['--page'] || process.env.PAGE || 'index.html';
  const film = await openFilm(project, pageName, pageOptions);
  try {
    const duration = await pageDuration(film.page);
    const { first, last, fps, workers } = renderRange(options, duration);
    mkdirSync(dirname(output), { recursive: true });
    const temporary = mkdtempSync(join(dirname(output), '.seek-')), source = await new FrameSource({ ...film, captureEveryFrame }).prepare();
    const openSource = async () => {
      const opened = await openPage(film.browser, project, pageName, pageOptions);
      if (await pageDuration(opened.page) !== duration) throw new Error('data-duration changed between page loads');
      return new FrameSource({ ...opened, captureEveryFrame }).prepare();
    };
    const planned = cache ? await cache.plan({ ...film, format: source.format, settings, project, first, last, fps, trustSignatures: !captureEveryFrame })
      : frameRanges(first, last, workers).map(range => ({ ...range, frameCount: range.last - range.first }));
    const reused = planned.filter(segment => segment.reused), verified = new Set(reused.toSorted(() => Math.random() - 0.5).slice(0, verifyCount));
    const segments = planned.map((segment, index) => ({ ...segment, keep: true, path: join(temporary, `seg${String(index).padStart(4, '0')}.mp4`), verify: verified.has(segment) }));
    const sources = await drawSegments(segments.filter(segment => !segment.reused || segment.verify), workers, source, openSource, { fps, settings, cache });
    for (const segment of segments) if (segment.reused) segment.path = segment.cachePath;
    const listOnly = output.endsWith('.ffconcat'), list = listOnly ? output : join(temporary, 'list.ffconcat');
    writeFileSync(list, concatList(segments, fps), { flag: 'wx' });
    if (!listOnly) {
      const concat = spawnSync('ffmpeg', ['-nostdin', '-n', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
        '-c', 'copy', '-movflags', '+faststart+write_colr', output], { stdio: 'inherit' });
      if (concat.error || concat.status !== 0) throw concat.error || new Error(`concat failed: ${concat.signal || concat.status}`);
      if (!options['--keep-segments']) rmSync(temporary, { recursive: true });
    }
    if (cache) {
      const drawn = segments.filter(segment => !segment.reused), unkept = drawn.filter(segment => !segment.keep).length;
      cache.prune(segments.map(segment => segment.cachePath));
      console.log(`cache: ${reused.length} of ${segments.length} segments reused, ${drawn.reduce((sum, segment) => sum + segment.frameCount, 0)} of ${last - first} frames drawn`
        + (unkept ? `, ${unkept} segments not kept because the page changed while it was drawn` : '') + (verified.size ? `, ${verified.size} verified` : ''));
    }
    const captured = sources.reduce((sum, { captured }) => sum + captured, 0);
    console.log(`${output}: ${last - first} frames at ${fps} fps, ${captured} captured as ${source.format}, WebGL ${film.renderer ?? (pageOptions.gpu === 'off' ? 'in software only' : 'not used')}, `
      + `encoder ${settings.name}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await film.browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
