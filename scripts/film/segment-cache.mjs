// Keeps encoded segments under a hash of everything that decides their pixels, so an edit redraws only what it changes.
// A segment whose every frame has a DOM signature is keyed by those signatures. Any other segment, such as a WebGL one, is keyed by its
// frame numbers and every file the page loaded, with one exception: editing a caption redraws only the segments that show it, if the
// page read each caption's text once, while loading, into a box of its own. A segment that breaks an assumption is drawn but not kept.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signFrames } from './seek-browser.mjs';

export const SEGMENT_FRAMES = 96;
export const MAXIMUM_CACHE_BYTES = 5e9;
const TOOL_FILES = ['segment-cache', 'render-seek', 'seek-browser', 'page-signature', 'browser-gpu', 'encoder'].map(name => fileURLToPath(new URL(`./${name}.mjs`, import.meta.url)));
const BLOCK = 16;
// Chrome and GPUs repeat a picture within a few levels, and one changed letter moves its block by dozens.
const REPEAT_NOISE = 10;

export const hash = value => createHash('sha256').update(value).digest('hex');

// Segments restart where a caption starts, so rewording one or moving a scene leaves the segments of the others whole.
export function captionRanges(first, last, captionStarts) {
  const starts = [first, ...new Set(captionStarts.filter(frame => frame > first && frame < last).sort((a, b) => a - b))], ranges = [];
  starts.forEach((start, index) => {
    const end = starts[index + 1] ?? last;
    for (let from = start; from < end; from += SEGMENT_FRAMES) ranges.push({ first: from, last: Math.min(end, from + SEGMENT_FRAMES) });
  });
  return ranges;
}

// Runs in the page before its own scripts. Counts every read of a caption's text.
function guardCaptionTexts() {
  const texts = [], reads = [];
  let film, boxes;
  Object.defineProperty(window, 'FILM', { configurable: true, enumerable: true, get: () => film, set(value) {
    film = value;
    (value?.captions ?? []).forEach((caption, index) => {
      texts[index] = caption.text;
      reads[index] = 0;
      Object.defineProperty(caption, 'text', { configurable: true, enumerable: true, get() { reads[index]++; return texts[index]; }, set(text) { reads[index] = Infinity; texts[index] = text; } });
    });
  } });
  window.__captionTextsReadOnce = () => reads.length > 0 && reads.every(count => count === 1);
  // The box of each caption, if each text reached the page only as the whole content of a box outside the normal flow.
  const captionBoxes = () => {
    if (!window.__captionTextsReadOnce()) return null;
    const leaves = [...document.body.querySelectorAll('*')].filter(element => !element.children.length && element.tagName !== 'SCRIPT');
    const found = [];
    for (const text of texts) {
      const at = leaves.findIndex(leaf => leaf.textContent === text);
      let box = at < 0 ? null : leaves.splice(at, 1)[0];
      while (box && !['absolute', 'fixed'].includes(getComputedStyle(box).position)) box = box.parentElement;
      if (!box || box.textContent !== text) return null;
      found.push(box);
    }
    return found;
  };
  window.__separableCaptions = () => (boxes ??= captionBoxes()) && film.captions.map(({ start, end }, index) => ({ start, end, text: texts[index] }));
  window.__visibleCaptions = () => (boxes ??= captionBoxes()).flatMap((box, index) => {
    const style = getComputedStyle(box);
    return style.visibility === 'visible' && style.opacity !== '0' && style.display !== 'none' ? [index] : [];
  });
}

// Records the files a page loads. Pass it to openFilm and openPage as watchInputs.
export async function watchInputs(context) {
  const files = new Set();
  context.on('request', request => { if (request.url().startsWith('file:')) files.add(fileURLToPath(request.url().split(/[?#]/)[0])); });
  await context.addInitScript(guardCaptionTexts);
  return files;
}

function withoutCaptionTexts(source) {
  const start = source.match(/^\s*window\.FILM\s*=/)?.[0];
  if (!start) return source;
  try {
    const film = JSON.parse(source.slice(start.length).trim().replace(/;$/, ''));
    return JSON.stringify({ ...film, captions: film.captions.map(caption => ({ ...caption, text: '' })) });
  } catch {
    return source;
  }
}

// The largest mean difference of any block in any frame, so a small stale label counts as much as a stale picture.
export function worstBlockDifference(leftPath, rightPath, frameCount) {
  const { stdout, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', leftPath, '-i', rightPath, '-lavfi',
    `[0:v][1:v]blend=all_mode=difference:shortest=1,scale=iw/${BLOCK}:ih/${BLOCK}:flags=area,signalstats,metadata=print:file=-`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1e8 });
  const levels = [...(stdout ?? '').matchAll(/signalstats\.[YUV]MAX=(\d+)/g)].map(match => Number(match[1]));
  if (levels.length !== 3 * frameCount) throw new Error(`${leftPath} and ${rightPath} do not both hold ${frameCount} readable frames ${stderr?.trim() ?? ''}`);
  return Math.max(...levels);
}

export class SegmentCache {
  constructor(folder) {
    this.folder = resolve(folder);
    mkdirSync(this.folder, { recursive: true });
  }

  // Returns the segments with their keys; `reused` marks the ones already on disk.
  async plan({ page, inputs, browser, renderer, format, settings, project, first, last, fps, trustSignatures }) {
    this.identity = JSON.stringify([TOOL_FILES.map(path => hash(readFileSync(path))), browser.version(), renderer, format, settings, fps,
      spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).stdout]);
    const captionStarts = await page.evaluate(() => (window.FILM?.captions ?? []).map(({ start }) => start));
    this.captions = await page.evaluate(() => window.__separableCaptions());
    // A page that opens with a canvas has no signatures, and drawing it just to learn that costs as much as rendering it.
    this.signatures = trustSignatures && format === 'png' ? await signFrames(page, first, last, fps) : [];
    this.inputs = new Set(inputs);
    const contents = [...this.inputs].sort().map(path => [relative(project, path), readFileSync(path)]);
    const code = new Set(['.html', '.js', '.mjs', '.json']);
    const digest = files => hash(JSON.stringify(files.map(([name, content]) => [name, hash(content)])));
    const pictureFiles = digest(contents.filter(([name]) => !code.has(extname(name))));
    const everyFile = digest(contents.map(([name, content]) => [name, this.captions && extname(name) === '.js' ? withoutCaptionTexts(content.toString()) : content]));
    // The first frame that shows each caption, with slack for times rounded to milliseconds.
    const firstFrames = captionStarts.map(start => Math.ceil(start * fps - 0.05));
    return captionRanges(first, last, firstFrames).map(range => {
      const signatures = this.signatures.slice(range.first - first, range.last - first), signed = signatures.length > 0 && signatures.every(Boolean);
      const shown = (this.captions ?? []).flatMap((caption, index) => (
        firstFrames[index] < range.last && caption.end > range.first / fps ? [index] : []));
      const drawnFrom = signed ? ['signatures', pictureFiles, signatures] : ['files', everyFile, range, shown.map(index => this.captions[index].text)];
      const path = join(this.folder, `segment-${hash(this.identity + JSON.stringify(drawnFrom))}.mp4`);
      return { ...range, frameCount: range.last - range.first, signatures: signed ? signatures : null, shown, cachePath: path, reused: existsSync(path) };
    });
  }

  // Whether a frame just drawn for this segment is the frame its key describes.
  async describes(segment, frame, { page, inputs, previous: { signature } }) {
    if ([...inputs].some(path => !this.inputs.has(path))) return false;
    if (segment.signatures) return signature === segment.signatures[frame - segment.first];
    return !this.captions || page.evaluate(shown => window.__captionTextsReadOnce() && window.__visibleCaptions().every(index => shown.includes(index)), segment.shown);
  }

  // Only a whole file ever gets the segment's name, whatever stops the run.
  store(segment, path) {
    const temporary = `${segment.cachePath}.${randomUUID()}.tmp`;
    copyFileSync(path, temporary);
    const file = openSync(temporary, 'r+');
    fsyncSync(file);
    closeSync(file);
    renameSync(temporary, segment.cachePath);
  }

  // Throws unless a fresh drawing of a reused segment shows the same pictures.
  verify(segment, freshPath) {
    const worst = worstBlockDifference(freshPath, segment.cachePath, segment.frameCount);
    if (worst > REPEAT_NOISE) {
      throw new Error(`the cached frames ${segment.first}-${segment.last - 1} differ from a fresh drawing by ${worst} levels in one block (limit ${REPEAT_NOISE}); delete ${this.folder} and report the page that did this`);
    }
  }

  // Marks the used segments as recent and deletes the ones unused longest until the folder fits.
  prune(used, maximumBytes = MAXIMUM_CACHE_BYTES) {
    const now = new Date(), kept = new Set(used);
    for (const path of kept) if (existsSync(path)) utimesSync(path, now, now);
    const files = readdirSync(this.folder).filter(name => name.startsWith('segment-')).map(name => {
      const path = join(this.folder, name), { size, mtimeMs } = statSync(path);
      return { path, size, mtimeMs };
    }).sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((sum, { size }) => sum + size, 0);
    for (const { path, size } of files) {
      if (total <= maximumBytes) return;
      if (kept.has(path)) continue;
      rmSync(path);
      total -= size;
    }
  }
}
