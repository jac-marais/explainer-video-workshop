// Finds a Chrome graphics backend that draws WebGL on real hardware. A machine that needs driver settings puts them in its environment.
export const GPU_MODES = ['auto', 'on', 'off'];
const ANGLE_BACKENDS = { darwin: ['metal'], win32: ['d3d11', 'gl'], linux: ['gl-egl', 'vulkan'] };
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|lavapipe|basic render|software/i;

export function gpuMode(options) {
  const mode = options['--gpu'] ?? 'auto';
  if (!GPU_MODES.includes(mode)) throw new Error(`--gpu needs one of ${GPU_MODES.join(', ')}`);
  return mode;
}

export function isHardware(renderer) {
  return Boolean(renderer) && !SOFTWARE_RENDERER.test(renderer);
}

export function gpuArguments(backend) {
  return ['--use-gl=angle', `--use-angle=${backend}`, '--ignore-gpu-blocklist', ...(backend === 'vulkan' ? ['--enable-features=Vulkan'] : [])];
}

function within(milliseconds, promise) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${milliseconds / 1000} s`)), milliseconds); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export async function webglRenderer(browser, timeout = 15000) {
  const read = async () => {
    const page = await browser.newPage();
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const details = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl && gl.getParameter(details ? details.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    });
    await page.close();
    return renderer;
  };
  return within(timeout, read());
}

// Tries each backend in turn. Returns { browser, renderer }, or { attempts } when none reaches a GPU.
export async function launchOnGpu(launch, { platform = process.platform, timeout = 15000 } = {}) {
  const attempts = [];
  for (const backend of ANGLE_BACKENDS[platform] ?? ['gl']) {
    let browser;
    try {
      browser = await launch(gpuArguments(backend));
      const renderer = await webglRenderer(browser, timeout);
      if (isHardware(renderer)) return { browser, renderer, attempts };
      attempts.push(`${backend}: ${renderer || 'no WebGL'}`);
    } catch (error) {
      attempts.push(`${backend}: ${error.message.split('\n')[0]}`);
    }
    // A driver that hangs must not hang the probe as well.
    await within(5000, Promise.resolve(browser?.close())).catch(() => {});
  }
  return { attempts };
}
