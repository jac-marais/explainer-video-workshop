// Capture uses installed Chrome with its sandbox on and at most two renderer processes, and Playwright from the
// project or PLAYWRIGHT.
// PAGE supplies the page when --page is absent; ordinary captures default to index.html.
// Capture allows file and data requests, waits for fonts and image decoding, and rejects page errors.
// --load-timeout SECONDS (default 30) limits each wait for the page to load and for its timeline to register.
// --gpu auto (the default) looks for a GPU when the page first asks for WebGL and warns if WebGL stays in software.
// --gpu on needs a GPU and exits 1 without one; --gpu off never asks.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gpuMode, isHardware, launchOnGpu, webglRenderer } from './browser-gpu.mjs';
import { installFrameSignature } from './page-signature.mjs';

export const BROWSER_OPTIONS = ['--project', '--page', '--load-timeout', '--gpu'];

export function argumentsFor(argv, optionNames, flags = []) {
  const options = {}, positional = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (!argument.startsWith('--')) {
      positional.push(argument);
      continue;
    }
    if (!optionNames.includes(argument) || argument in options) throw new Error(`unexpected option ${argument}`);
    if (flags.includes(argument)) options[argument] = true;
    else {
      const count = argument === '--every' ? 3 : 1;
      const values = argv.slice(index + 1, index + 1 + count);
      if (values.length !== count || values.some(value => value.startsWith('--'))) throw new Error(`missing value for ${argument}`);
      options[argument] = count === 1 ? values[0] : values;
      index += count;
    }
  }
  if (!options['--project']) throw new Error('--project DIR is required');
  return { options, positional, project: resolve(options['--project']) };
}

export function renderRange(options, duration) {
  const fps = Number(options['--fps'] ?? 30), workers = Number(options['--workers'] ?? 2);
  const from = Number(options['--from'] ?? 0), to = Number(options['--to'] ?? duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('data-duration must be finite and positive');
  if (!Number.isInteger(workers) || workers < 1 || !Number.isFinite(fps) || fps <= 0
      || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > duration || from >= to) {
    throw new Error('--workers needs an integer >= 1, --fps a finite positive number, and 0 <= --from < --to <= duration');
  }
  const first = Math.round(from * fps), last = Math.round(to * fps);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last <= first) throw new Error('range contains no frames or too many frames');
  return { fps, workers, first, last };
}

export function stillTimes(positional, every) {
  if (every) {
    if (positional.length) throw new Error('choose times or --every STEP FROM TO');
    const [step, from, to] = every.map(Number);
    if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || from >= to) {
      throw new Error('--every needs a finite positive interval and 0 <= FROM < TO');
    }
    const count = Math.floor((to - from) / step + 1e-9) + 1;
    if (!Number.isSafeInteger(count)) throw new Error('--every requests too many stills');
    return Array.from({ length: count }, (_, index) => Number((from + index * step).toPrecision(15)));
  }
  const times = positional.map(Number);
  if (!times.length || !times.every(time => Number.isFinite(time) && time >= 0)) throw new Error('give at least one finite nonnegative time in seconds');
  return times;
}

export function loadTimeoutMilliseconds(options) {
  const seconds = Number(options['--load-timeout'] ?? 30);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('--load-timeout needs a positive number of seconds');
  return seconds * 1000;
}

export function chromiumLaunchArgs() {
  // With coloured text edges on, Chrome uses them or not depending on what it drew before, so equal pages would differ.
  return ['--allow-file-access-from-files', '--renderer-process-limit=2', '--disable-lcd-text'];
}

async function chromium(project) {
  const modulePath = process.env.PLAYWRIGHT || createRequire(join(project, 'package.json')).resolve('playwright');
  const playwright = await import(modulePath.startsWith('file:') ? modulePath : pathToFileURL(resolve(modulePath)).href);
  return (playwright.chromium ? playwright : playwright.default).chromium;
}

export function browserSettings(options) {
  return { gpu: gpuMode(options), loadTimeout: loadTimeoutMilliseconds(options) };
}

// Opens the first page and settles which graphics backend the run uses. Returns { browser, renderer, page, context, errors, inputs };
// renderer is null when the page needs no WebGL.
export async function openFilm(project, pageName, { gpu, loadTimeout, needsTimeline = true, watchInputs }) {
  const engine = await chromium(project);
  // Headless Chrome needs no display, and one that does not answer would hang its graphics start-up for good.
  const { DISPLAY, WAYLAND_DISPLAY, ...env } = process.env;
  const launch = (extraArguments = []) => engine.launch({ channel: 'chrome', headless: true, chromiumSandbox: true, env,
    args: [...chromiumLaunchArgs(), ...extraArguments] });
  const openOn = async (browser, renderer) => {
    try {
      return { browser, renderer, ...await openPage(browser, project, pageName, { loadTimeout, needsTimeline, watchInputs }) };
    } catch (error) {
      await browser.close();
      throw error;
    }
  };
  if (gpu === 'on') {
    const { browser, renderer, attempts } = await launchOnGpu(launch);
    if (!browser) throw new Error(`--gpu on found no GPU for WebGL (${attempts.join('; ')})`);
    return openOn(browser, renderer);
  }
  const browser = await launch();
  if (gpu === 'off') return openOn(browser, null);

  let loadedWithoutWebgl = false, warned = false, reportWebgl;
  const webglRequested = new Promise(resolve => { reportWebgl = resolve; });
  const onWebgl = () => {
    if (loadedWithoutWebgl && !warned) {
      warned = true;
      console.error('WARNING: the page started WebGL after loading, so it draws in software; rerun with --gpu on');
    }
    reportWebgl('webgl');
  };
  const softwarePage = openPage(browser, project, pageName, { loadTimeout, needsTimeline, watchInputs, onWebgl });
  softwarePage.catch(() => {});
  try {
    if (await Promise.race([webglRequested, softwarePage]) !== 'webgl') {
      loadedWithoutWebgl = true;
      return { browser, renderer: null, ...await softwarePage };
    }
    const current = await webglRenderer(browser).catch(() => null);
    if (isHardware(current)) return { browser, renderer: current, ...await softwarePage };
    const accelerated = await launchOnGpu(launch);
    if (accelerated.browser) {
      await browser.close();
      return openOn(accelerated.browser, accelerated.renderer);
    }
    console.error(`WARNING: no GPU for WebGL (${accelerated.attempts.join('; ')}); this film draws in software, which can be far slower`);
    return { browser, renderer: current, ...await softwarePage };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

function watchForWebgl() {
  const watch = (prototype, method, isWebgl) => {
    const original = prototype[method];
    prototype[method] = function (...given) {
      if (isWebgl(given[0])) window.__webglRequested();
      return original.apply(this, given);
    };
  };
  for (const { prototype } of [HTMLCanvasElement, OffscreenCanvas]) watch(prototype, 'getContext', type => /webgl|webgpu/.test(type));
  // A canvas handed to a worker asks for its context where this page cannot see it.
  watch(HTMLCanvasElement.prototype, 'transferControlToOffscreen', () => true);
}

export async function openPage(browser, project, pageName, { needsTimeline = true, loadTimeout = 30000, onWebgl, watchInputs } = {}) {
  const pagePath = resolve(project, pageName);
  if (!existsSync(pagePath)) throw new Error(`page does not exist: ${pagePath}`);
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  try {
    await context.route(url => !['file:', 'data:'].includes(url.protocol), route => route.abort());
    if (onWebgl) {
      await context.exposeBinding('__webglRequested', onWebgl);
      await context.addInitScript(watchForWebgl);
    }
    await context.addInitScript(() => addEventListener('webglcontextlost', () => console.error('the page lost its WebGL context'), true));
    const inputs = watchInputs && await watchInputs(context);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const timedOut = stage => () => {
      throw new Error(`${stage} within ${loadTimeout / 1000} s; fix the page errors or raise --load-timeout: ${errors.join(' | ') || 'no page errors'}`);
    };
    await page.goto(pathToFileURL(pagePath).href, { timeout: loadTimeout }).catch(error => {
      if (error.name !== 'TimeoutError') throw error;
      timedOut('the page did not finish loading')();
    });
    if (needsTimeline) {
      await page.waitForFunction(() => {
        const root = document.querySelector('[data-composition-id]');
        const timeline = window.__timelines?.[root?.dataset.compositionId || 'film'];
        return !!timeline;
      }, null, { timeout: loadTimeout, polling: 100 }).catch(timedOut('the timeline did not register'));
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
    });
    assertPageHealthy(errors);
    return { context, page, errors, inputs };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export function assertPageHealthy(errors) {
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
}

export async function seekPage(page, time) {
  await page.evaluate(async time => {
    const root = document.querySelector('[data-composition-id]');
    window.__timelines[root?.dataset.compositionId || 'film'].seek(time, false);
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
  }, time);
}

// Seeks, then returns the hash of what the DOM paints, or null when it cannot vouch for the frame.
export async function seekAndSign(page, time) {
  await seekPage(page, time);
  return page.evaluate(() => window.__frameSignature());
}

// Signs every frame in one call to the page, without drawing any.
export async function signFrames(page, first, last, fps) {
  return page.evaluate(async ({ first, last, fps }) => {
    const root = document.querySelector('[data-composition-id]'), timeline = window.__timelines[root?.dataset.compositionId || 'film'], signatures = [];
    for (let frame = first; frame < last; frame++) {
      timeline.seek(frame / fps, false);
      signatures.push(await window.__frameSignature());
    }
    return signatures;
  }, { first, last, fps });
}

export async function installSignature(page) {
  await page.evaluate(installFrameSignature);
}

export async function pageDuration(page) {
  const duration = await page.evaluate(() => Number(document.querySelector('[data-duration]')?.dataset.duration));
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('page needs a finite positive data-duration');
  return duration;
}
