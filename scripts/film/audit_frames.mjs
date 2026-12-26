import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { argumentsFor, stillTimes, launchBrowser, loadTimeoutMilliseconds, openPage, pageDuration, seekPage, assertPageHealthy } from './seek-browser.mjs';

const usage = `Audit the text geometry of hold frames in a paused composition before rendering.
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] --timing FILE [--caption-band X,Y,W,H]
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] [--caption-band X,Y,W,H] --every STEP FROM TO
  node scripts/film/audit_frames.mjs --project DIR [--page FILE] [--caption-band X,Y,W,H] TIME...
--timing samples 0.1 s before each sentence end in timing.json, clamped to [0, duration], like check_film.py --sheet.
Choose exactly one time source. Explicit times and --every TO must be within data-duration.
At each time, every visible text run outside #captions counts: HTML text runs grouped by their nearest non-inline or positioned container, and painted SVG <text>/<tspan> runs.
Hidden means visibility: hidden, display: none on it or an ancestor, effective opacity (including CSS filter: opacity()) <= 0.01, unpainted SVG fill/stroke, or an empty box.
Checks, in composition pixels from the [data-composition-id] root's screen-space rectangles:
  clip     a text box leaves the root frame by more than 0.5 px.
  caption  a text box enters the caption band by more than 0.5 px in both directions. The band is --caption-band
           in composition pixels, else the visible #captions rectangle.
  overlap  two text boxes intersect by more than 1 px in both directions, unless either is inside [data-layout-allow-overlap].
Every check applies at every pacing. templates/composition/motion-modules/stage.js owns the text size floor.
Prints one line per finding and exits 1 on any finding or page error.
See seek-browser.mjs for browser setup, page selection and capture guards.`;

const CLIP_TOLERANCE = 0.5, CAPTION_TOLERANCE = 0.5, OVERLAP_TOLERANCE = 1;

export function filterOpacity(filter) {
  if (!filter || filter === 'none') return 1;
  let value = 1;
  for (const match of String(filter).matchAll(/\bopacity\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(%)?)\s*\)/gi)) {
    const n = Number(match[1].replace('%', ''));
    if (Number.isFinite(n)) value *= match[2] ? n / 100 : n;
  }
  return value;
}

export function isSvgPaintVisible({ fill, fillOpacity, stroke, strokeOpacity, strokeWidth }) {
  const hasFill = fill && fill !== 'none' && fill !== 'transparent' && Number(fillOpacity ?? 1) > 0.01;
  const hasStroke = stroke && stroke !== 'none' && stroke !== 'transparent' && Number(strokeOpacity ?? 1) > 0.01 && parseFloat(strokeWidth ?? '0') > 0;
  return Boolean(hasFill || hasStroke);
}

export function validCaptionRect(rect, display = 'block') {
  if (!rect || display === 'none' || !(rect.width > 0) || !(rect.height > 0)) return null;
  return rect;
}

export function auditPlan(argv) {
  const { options, positional, project } = argumentsFor(argv, ['--project', '--page', '--timing', '--caption-band', '--every', '--load-timeout']);
  const hasTiming = '--timing' in options;
  const hasCaptionBand = '--caption-band' in options;
  const hasEvery = '--every' in options;
  if (hasTiming && String(options['--timing']).trim() === '') throw new Error('--timing needs a file path');
  if (hasTiming && (positional.length || hasEvery)) throw new Error('choose --timing, --every STEP FROM TO or times, not more than one');
  if (!hasTiming && !positional.length && !hasEvery) throw new Error('choose --timing FILE, --every STEP FROM TO or times');
  const times = hasTiming ? null : stillTimes(positional, options['--every']);
  return {
    project,
    page: options['--page'] || process.env.PAGE || 'index.html',
    loadTimeout: loadTimeoutMilliseconds(options),
    timingPath: hasTiming ? resolve(options['--timing']) : null,
    times,
    everyTo: hasEvery ? Number(options['--every'][2]) : null,
    captionBand: hasCaptionBand ? parseCaptionBand(options['--caption-band']) : null,
  };
}

export function sampleTimesFromTiming(timing, duration) {
  const sentences = timing?.sentences;
  if (!Array.isArray(sentences) || !sentences.length) throw new Error('timing needs a nonempty sentences list');
  return sentences.map(sentence => {
    const end = sentence?.end;
    if (typeof end !== 'number' || !Number.isFinite(end) || end < 0) {
      throw new Error(`sentence ${sentence?.id} needs a finite non-negative end`);
    }
    return { time: Math.min(Math.max(end - 0.1, 0), duration), sentence: sentence.id };
  });
}

export function parseCaptionBand(text) {
  const parts = String(text).split(',');
  if (parts.length !== 4 || parts.some(part => part.trim() === '')) {
    throw new Error('--caption-band needs X,Y,W,H with X, Y >= 0 and W, H > 0');
  }
  const values = parts.map(Number);
  if (!values.every(Number.isFinite) || values[0] < 0 || values[1] < 0 || values[2] <= 0 || values[3] <= 0) {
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
  const root = document.querySelector('[data-composition-id]');
  if (!root) throw new Error('missing [data-composition-id] root element');
  const frame = root.getBoundingClientRect();
  if (!(frame.width > 0) || !(frame.height > 0)) throw new Error('empty [data-composition-id] root frame');
  const compW = Number(root.dataset.width) || frame.width;
  const compH = Number(root.dataset.height) || frame.height;
  const scaleX = frame.width / compW, scaleY = frame.height / compH;
  const toFrame = rect => ({
    x: (rect.left - frame.left) / scaleX,
    y: (rect.top - frame.top) / scaleY,
    width: rect.width / scaleX,
    height: rect.height / scaleY,
  });
  const captions = document.getElementById('captions');
  const SVG = 'http://www.w3.org/2000/svg', SKIP = new Set(['SCRIPT', 'STYLE', 'TITLE', 'NOSCRIPT', 'TEMPLATE']);
  const filterAlpha = filter => {
    if (!filter || filter === 'none') return 1;
    let value = 1;
    for (const match of String(filter).matchAll(/\bopacity\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(%)?)\s*\)/gi)) {
      const n = Number(match[1].replace('%', ''));
      if (Number.isFinite(n)) value *= match[2] ? n / 100 : n;
    }
    return value;
  };
  const visible = element => {
    if (getComputedStyle(element).visibility !== 'visible') return false;
    let opacity = 1;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none') return false;
      opacity *= Number(style.opacity) * filterAlpha(style.filter);
      if (opacity <= 0.01) return false;
    }
    return true;
  };
  const svgPainted = element => {
    const style = getComputedStyle(element);
    const hasFill = style.fill && style.fill !== 'none' && style.fill !== 'transparent' && Number(style.fillOpacity) > 0.01;
    const hasStroke = style.stroke && style.stroke !== 'none' && style.stroke !== 'transparent' && Number(style.strokeOpacity) > 0.01 && parseFloat(style.strokeWidth) > 0;
    return Boolean(hasFill || hasStroke);
  };
  const makeLabel = (element, text) => `${element.id ? `#${element.id} ` : ''}"${text.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const boxes = [];

  // 1. HTML text runs grouped by nearest non-inline, positioned, transformed, or allow-overlap container.
  const htmlGroups = new Map();
  const containerFor = element => {
    let cur = element;
    while (cur && cur !== root) {
      const style = getComputedStyle(cur);
      if (style.display !== 'inline' || style.position !== 'static' || style.transform !== 'none' || cur.hasAttribute('data-layout-allow-overlap')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return root;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || node.nodeValue.trim() === '') continue;
    const parent = node.parentElement;
    if (!parent || parent.namespaceURI === SVG || SKIP.has(parent.tagName) || parent.closest('svg')) continue;
    if (!visible(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const raw = range.getBoundingClientRect();
    if (!(raw.width > 0) || !(raw.height > 0)) continue;
    const rect = toFrame(raw);
    const container = containerFor(parent);
    const allowOverlap = !!parent.closest('[data-layout-allow-overlap]');
    const inCaptions = !!captions && captions.contains(parent);
    const existing = htmlGroups.get(container);
    if (!existing) {
      htmlGroups.set(container, {
        container,
        text: node.nodeValue.trim(),
        left: rect.x,
        top: rect.y,
        right: rect.x + rect.width,
        bottom: rect.y + rect.height,
        allowOverlap,
        inCaptions,
      });
    } else {
      existing.text = `${existing.text} ${node.nodeValue.trim()}`;
      existing.left = Math.min(existing.left, rect.x);
      existing.top = Math.min(existing.top, rect.y);
      existing.right = Math.max(existing.right, rect.x + rect.width);
      existing.bottom = Math.max(existing.bottom, rect.y + rect.height);
      existing.allowOverlap = existing.allowOverlap && allowOverlap;
      existing.inCaptions = existing.inCaptions && inCaptions;
    }
  }
  for (const group of htmlGroups.values()) {
    boxes.push({
      label: makeLabel(group.container, group.text),
      rect: { x: group.left, y: group.top, width: group.right - group.left, height: group.bottom - group.top },
      allowOverlap: group.allowOverlap,
      inCaptions: group.inCaptions,
    });
  }

  // 2. Painted SVG <text> and <tspan> runs (respecting per-tspan fill="none" and data-layout-allow-overlap).
  for (const textEl of root.querySelectorAll('svg text')) {
    if (!visible(textEl)) continue;
    const tspans = [...textEl.children].filter(child => child.namespaceURI === SVG && child.localName === 'tspan');
    const targets = tspans.length ? tspans : [textEl];
    for (const target of targets) {
      if (target.textContent.trim() === '' || !visible(target) || !svgPainted(target)) continue;
      const raw = target.getBoundingClientRect();
      if (!(raw.width > 0) || !(raw.height > 0)) continue;
      boxes.push({
        label: makeLabel(target.id ? target : textEl, target.textContent),
        rect: toFrame(raw),
        allowOverlap: !!target.closest('[data-layout-allow-overlap]'),
        inCaptions: !!captions && captions.contains(target),
      });
    }
  }

  let captionsRect = null;
  if (captions && getComputedStyle(captions).display !== 'none') {
    const raw = captions.getBoundingClientRect();
    if (raw.width > 0 && raw.height > 0) captionsRect = toFrame(raw);
  }
  return {
    boxes,
    frame: { width: compW, height: compH },
    captionsRect,
  };
}

async function main() {
  if (process.argv.includes('--help')) { console.log(usage); return; }
  const plan = auditPlan(process.argv.slice(2));
  const timing = plan.timingPath && JSON.parse(readFileSync(plan.timingPath, 'utf8'));
  const browser = await launchBrowser(plan.project);
  try {
    const { page, errors } = await openPage(browser, plan.project, plan.page, { loadTimeout: plan.loadTimeout });
    const duration = await pageDuration(page);
    const samples = timing ? sampleTimesFromTiming(timing, duration) : plan.times.map(time => ({ time }));
    if (samples.some(sample => sample.time > duration) || (plan.everyTo !== null && plan.everyTo > duration)) {
      throw new Error('times must be within data-duration');
    }
    let findings = 0;
    for (const sample of samples) {
      await seekPage(page, sample.time);
      assertPageHealthy(errors);
      const { boxes, frame, captionsRect } = await page.evaluate(collectTextBoxes);
      const captionBand = plan.captionBand || captionsRect;
      if (!captionBand) throw new Error('no visible #captions element to derive the caption band; pass --caption-band X,Y,W,H');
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
