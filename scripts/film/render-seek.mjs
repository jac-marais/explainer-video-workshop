import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BROWSER_OPTIONS, argumentsFor, browserSettings, renderRange, openFilm, openPage, installSignature, pageDuration, seekAndSign, assertPageHealthy } from './seek-browser.mjs';
import { ENCODERS, chooseEncoder, startEncoder } from './encoder.mjs';

const usage = `Render a silent film by seeking the paused timeline frame by frame.
  node scripts/film/render-seek.mjs --project DIR OUT.mp4 [--from S] [--to S]
      [--fps 30] [--workers 2] [--page index.html] [--load-timeout 30] [--gpu auto|on|off]
      [--encoder NAME] [--capture-every-frame] [--keep-segments]
--from defaults to 0 and --to to data-duration.
Give OUT.ffconcat to keep the encoded segments in .seek-* beside it and write only their list, which render.py muxes in one pass.
OUT is never overwritten. A failed run leaves its .seek-* folder for inspection, and --keep-segments leaves it on success too.
A frame whose visible markup and styles equal the previous frame's is captured once. Frames that show a canvas, video, iframe,
shadow root, moving image or running animation are always captured. Every 25th repeat is captured anyway and must match.
--capture-every-frame turns this off.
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
  constructor({ page, context, errors, captureEveryFrame }) {
    Object.assign(this, { page, context, errors, captureEveryFrame, captured: 0, repeated: 0, previous: null });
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

async function captureSegment(source, segment, { fps, settings, cancelled }) {
  const encoder = startEncoder({ settings, path: segment.path, fps, format: source.format });
  try {
    for (let frame = segment.first; frame < segment.last; frame++) {
      if (cancelled()) throw new Error('stopped because another worker failed');
      await encoder.write(await source.imageAt(frame, fps));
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

async function main() {
  if (process.argv.includes('--help')) { console.log(usage); return; }
  const { options, positional, project } = argumentsFor(process.argv.slice(2),
    [...BROWSER_OPTIONS, '--from', '--to', '--fps', '--workers', '--encoder', ...FLAGS], FLAGS);
  if (positional.length !== 1) throw new Error('give one OUT.mp4 path');
  const output = resolve(positional[0]);
  if (existsSync(output)) throw new Error(`output already exists: ${output}`);
  const browserOptions = browserSettings(options), settings = chooseEncoder(options['--encoder']), started = Date.now();
  const pageName = options['--page'] || process.env.PAGE || 'index.html';
  const film = await openFilm(project, pageName, browserOptions);
  try {
    const duration = await pageDuration(film.page);
    const { first, last, fps, workers } = renderRange(options, duration);
    mkdirSync(dirname(output), { recursive: true });
    const temporary = mkdtempSync(join(dirname(output), '.seek-'));
    const segments = frameRanges(first, last, workers).map((range, index) => (
      { ...range, frameCount: range.last - range.first, path: join(temporary, `seg${String(index).padStart(4, '0')}.mp4`) }));
    const queue = [...segments], sources = [];
    let failed = false;
    const work = async worker => {
      try {
        const opened = worker === 0 ? film : await openPage(film.browser, project, pageName, browserOptions);
        if (worker > 0 && await pageDuration(opened.page) !== duration) throw new Error('data-duration changed between page loads');
        const source = await new FrameSource({ ...opened, captureEveryFrame: options['--capture-every-frame'] }).prepare();
        sources.push(source);
        let finishing;
        for (let segment; (segment = queue.shift());) {
          const encoder = await captureSegment(source, segment, { fps, settings, cancelled: () => failed });
          await finishing;
          // The next range is drawn while this encoder writes its last frames.
          finishing = encoder.finish();
          finishing.catch(() => {});
        }
        await finishing;
        await opened.context.close();
      } catch (error) {
        failed = true;
        throw error;
      }
    };
    const results = await Promise.allSettled(Array.from({ length: Math.min(workers, segments.length) }, (_, worker) => work(worker)));
    const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (errors.length) throw errors.find(error => !error.message.startsWith('stopped because')) ?? errors[0];
    const listOnly = output.endsWith('.ffconcat'), list = listOnly ? output : join(temporary, 'list.ffconcat');
    writeFileSync(list, concatList(segments, fps), { flag: 'wx' });
    if (!listOnly) {
      const concat = spawnSync('ffmpeg', ['-nostdin', '-n', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
        '-c', 'copy', '-movflags', '+faststart+write_colr', output], { stdio: 'inherit' });
      if (concat.error || concat.status !== 0) throw concat.error || new Error(`concat failed: ${concat.signal || concat.status}`);
      if (!options['--keep-segments']) rmSync(temporary, { recursive: true });
    }
    const captured = sources.reduce((sum, source) => sum + source.captured, 0);
    console.log(`${output}: ${last - first} frames at ${fps} fps, ${captured} captured as ${sources[0].format}, WebGL ${film.renderer ?? 'not used'}, `
      + `encoder ${settings.name}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await film.browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
