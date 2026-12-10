import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { argumentsFor, stillTimes, launchBrowser, openPage, pageDuration, seekPage, assertPageHealthy } from './seek-browser.mjs';

const usage = `Audit the text geometry of hold frames in a paused composition before rendering.
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] --timing FILE [--caption-band X,Y,W,H]
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] [--caption-band X,Y,W,H] --every STEP FROM TO
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] [--caption-band X,Y,W,H] TIME...
--timing samples 0.1 s before each sentence end in timing.json, clamped to [0, duration], like check_film.py --sheet.
Choose exactly one time source. Explicit times must be within data-duration.
At each time, every visible text element counts: HTML leaf elements with text and SVG <text> nodes, outside #captions.
Hidden means visibility: hidden, display: none on it or an ancestor, effective opacity <= 0.01, or an empty box.
Checks, in composition pixels from the [data-composition-id] root's screen-space rectangles:
  clip     a text box leaves the root frame by more than 0.5 px.
  caption  a text box enters the caption band by more than 0.5 px in both directions. The band is --caption-band
           in composition pixels, else the #captions rectangle.
  overlap  two text boxes intersect by more than 1 px in both directions, unless either is inside [data-layout-allow-overlap].
Every check applies at every pacing. templates/composition/motion-modules/stage.js owns the text size floor.
Prints one line per finding and exits 1 on any finding or page error.
See seek-browser.mjs for browser setup, page selection and capture guards.`;

const CLIP_TOLERANCE = 0.5, CAPTION_TOLERANCE = 0.5, OVERLAP_TOLERANCE = 1;

export function auditPlan(argv) {
  const { options, positional, project } = argumentsFor(argv, ['--project', '--page', '--timing', '--caption-band', '--every']);
  const timingPath = options['--timing'];
  if (timingPath && (positional.length || options['--every'])) throw new Error('choose --timing, --every STEP FROM TO or times, not more than one');
  if (!timingPath && !positional.length && !options['--every']) throw new Error('choose --timing FILE, --every STEP FROM TO or times');
  const times = timingPath ? null : stillTimes(positional, options['--every']);
  return {
    project,
    page: options['--page'] || process.env.PAGE || 'index.html',
    timingPath: timingPath && resolve(timingPath),
    times,
    captionBand: options['--caption-band'] ? parseCaptionBand(options['--caption-band']) : null,
  };
}

export function sampleTimesFromTiming(timing, duration) {
  const sentences = timing?.sentences;
  if (!Array.isArray(sentences) || !sentences.length) throw new Error('timing needs a nonempty sentences list');
  return sentences.map(sentence => {
    const end = Number(sentence.end);
    if (!Number.isFinite(end)) throw new Error(`sentence ${sentence.id} needs a finite end`);
    return { time: Math.min(Math.max(end - 0.1, 0), duration), sentence: sentence.id };
  });
}

export function parseCaptionBand(text) {
  const values = String(text).split(',').map(Number);
  if (values.length !== 4 || !values.every(Number.isFinite) || values[0] < 0 || values[1] < 0 || values[2] <= 0 || values[3] <= 0) {
    throw new Error('--caption-band needs X,Y,W,H with X, Y >= 0 and W, H > 0');
  }
  const [x, y, width, height] = values;
  return { x, y, width, height };
}

function intersection(a, b) {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

// Each box is { label, rect: {x, y, width, height}, allowOverlap, inCaptions } in composition pixels.
export function auditBoxes({ boxes, frame, captionBand }) {
  const findings = [], texts = boxes.filter(box => !box.inCaptions);
  for (const box of texts) {
    const { x, y, width, height } = box.rect, edges = [];
    if (x < -CLIP_TOLERANCE) edges.push('left');
    if (y < -CLIP_TOLERANCE) edges.push('top');
    if (x + width > frame.width + CLIP_TOLERANCE) edges.push('right');
    if (y + height > frame.height + CLIP_TOLERANCE) edges.push('bottom');
    if (edges.length) findings.push({ kind: 'clip', boxes: [box], detail: edges.join('+') });
    if (captionBand) {
      const overlap = intersection(box.rect, captionBand);
      if (overlap.width > CAPTION_TOLERANCE && overlap.height > CAPTION_TOLERANCE) findings.push({ kind: 'caption', boxes: [box] });
    }
  }
  for (let first = 0; first < texts.length; first++) {
    for (let second = first + 1; second < texts.length; second++) {
      const a = texts[first], b = texts[second];
      if (a.allowOverlap || b.allowOverlap) continue;
      const overlap = intersection(a.rect, b.rect);
      if (overlap.width > OVERLAP_TOLERANCE && overlap.height > OVERLAP_TOLERANCE) findings.push({ kind: 'overlap', boxes: [a, b] });
    }
  }
  return findings;
}

const describeRect = ({ x, y, width, height }) => `[${[x, y, width, height].map(value => value.toFixed(1)).join(',')}]`;

export function formatFinding({ time, sentence }, finding) {
  const where = `t=${time.toFixed(3)}${sentence ? ` ${sentence}` : ''}`;
  const kind = finding.detail ? `${finding.kind}(${finding.detail})` : finding.kind;
  return `${where} ${kind} ${finding.boxes.map(box => `${box.label} ${describeRect(box.rect)}`).join(' x ')}`;
}

// Runs in the page, so it must not use anything outside its own body.
function collectTextBoxes() {
  const root = document.querySelector('[data-composition-id]'), frame = root.getBoundingClientRect();
  const captions = document.getElementById('captions');
  const toFrame = rect => ({ x: rect.left - frame.left, y: rect.top - frame.top, width: rect.width, height: rect.height });
  const SVG = 'http://www.w3.org/2000/svg', SKIP = new Set(['SCRIPT', 'STYLE', 'TITLE', 'NOSCRIPT', 'TEMPLATE']);
  const visible = element => {
    if (getComputedStyle(element).visibility !== 'visible') return false;
    let opacity = 1;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none') return false;
      opacity *= Number(style.opacity);
    }
    return opacity > 0.01;
  };
  const isText = element => element.namespaceURI === SVG
    ? element.localName === 'text'
    : !SKIP.has(element.tagName) && [...element.children].every(child => child.tagName === 'BR') && element.textContent.trim() !== '' && !element.closest('svg text');
  const boxes = [];
  for (const element of root.querySelectorAll('*')) {
    if (!isText(element) || !visible(element)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const excerpt = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
    boxes.push({
      label: `${element.id ? `#${element.id} ` : ''}"${excerpt}"`,
      rect: toFrame(rect),
      allowOverlap: !!element.closest('[data-layout-allow-overlap]'),
      inCaptions: !!captions && captions.contains(element),
    });
  }
  return {
    boxes,
    frame: { width: frame.width, height: frame.height },
    captionsRect: captions ? toFrame(captions.getBoundingClientRect()) : null,
  };
}

async function main() {
  if (process.argv.includes('--help')) { console.log(usage); return; }
  const plan = auditPlan(process.argv.slice(2));
  const timing = plan.timingPath && JSON.parse(readFileSync(plan.timingPath, 'utf8'));
  const browser = await launchBrowser(plan.project);
  try {
    const { page, errors } = await openPage(browser, plan.project, plan.page);
    const duration = await pageDuration(page);
    const samples = timing ? sampleTimesFromTiming(timing, duration) : plan.times.map(time => ({ time }));
    if (samples.some(sample => sample.time > duration)) throw new Error('times must be within data-duration');
    let findings = 0;
    for (const sample of samples) {
      await seekPage(page, sample.time);
      assertPageHealthy(errors);
      const { boxes, frame, captionsRect } = await page.evaluate(collectTextBoxes);
      const captionBand = plan.captionBand || captionsRect;
      if (!captionBand) throw new Error('no #captions element to derive the caption band; pass --caption-band X,Y,W,H');
      for (const finding of auditBoxes({ boxes, frame, captionBand })) {
        console.log(formatFinding(sample, finding));
        findings++;
      }
    }
    console.log(`${findings} findings in ${samples.length} frames: ${resolve(plan.project, plan.page)}`);
    if (findings) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
