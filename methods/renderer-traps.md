# Renderer traps

These are route-specific acceptance traps learned from local runs, for the route chosen in step 5 of `methods/prepare-explainer-video.md`. A production agent applies the traps for its route before it accepts a check or a render. `library/renderers.md` holds the evidence for each route.

## HyperFrames preflight traps

Use these checks when the route is HyperFrames. They are route-specific acceptance traps, not general claims about every HTML renderer (S-HF-001–S-HF-005):

- Require a standalone composition HTML file; do not assume a template scaffold supplies the accepted source.
- Require the root `data-composition-id` to match the paused timeline key that the renderer seeks.
- Require every referenced audio ID to resolve to an intended asset before timing or render acceptance.
- Run the lint/check path and treat any lint error that disables layout or contrast audits as a failure requiring repair.
- Require positive layout/contrast samples. A report with zero samples or `0-of-0` checks is not a pass.
- Set `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_NO_AUTO_INSTALL=1`, `HYPERFRAMES_SKIP_SKILLS=1`, `HYPERFRAMES_NO_TELEMETRY=1`, and `DO_NOT_TRACK=1` for `check` and any direct CLI call (`scripts/film/render.py` sets all five for `render`, but never runs `check`). Do not run `hyperframes init`: upstream `init` auto-installs global skills unless `--skip-skills` or `HYPERFRAMES_SKIP_SKILLS=1` is set, and upstream HEAD also introduces an `npx hyperframes events` usage beacon (S-HF-012). In a local 0.8.57 run, the CLI's background self-update installed 0.8.99 during a render, deleted files in `dist/`, and failed the render with "Missing manifest".
- Pin the HyperFrames CLI installation and record the exact CLI version used by each run in `run-state.md`: the manifest pins commit `3db3da7` (CLI 0.8.80), while the trap records below come from 0.8.57 and 0.8.145, and upstream HEAD is 0.10.57 (S-HF-012). Do not move a run to a newer CLI without re-checking the preflight traps below.
- Colour depends on where the render runs. A Docker render image built on ffmpeg 5.1 writes BT.601 pixels under a BT.709 tag. A host render with ffmpeg 9.0.2 writes true BT.709. Tags cannot show which matrix the pixels use, so measure a known brand colour. `scripts/film/render.py --relabel-601` does the relabel, but it does not detect the matrix. Pass it only for a Docker render built on ffmpeg 5.1, and never for a host render.
- Neither `check` nor `scripts/film/audit_frames.mjs` tests overlap on elements marked `data-layout-allow-overlap`, so an overlap they cause can pass. The per-sentence frame sweep in M6 of the production prompt covers them.
- In 0.8.57, the overlap audit judges SVG text by its CSS `color`, not its `fill`. So a `<tspan fill="none">` counts as solid text, and a line that is split into timed layers by hiding runs reads as an overlap. Mark only the invisible runs, and each redraw of a line over its own copy, with `data-layout-allow-overlap`, so the visible runs stay tested.
- In 0.8.57, a regex scan of the compiled HTML, inline scripts included, turns off fast `drawElementImage` capture for the whole render. It falls back when it finds CSS 3D (`preserve-3d`, `backface-visibility`, `perspective`, `matrix3d()`, `rotate3d()`, or GSAP's `transformPerspective`) or `mix-blend-mode` (see `compileStage` in `dist/cli.js`). Each fallback is logged as an "[Render] Fast capture: … disabling drawElementImage" line. The fallback can black out part of the frame. Fake a flip with a projected 2D transform (for example `scaleX` plus `skewY`), avoid blend modes, and check the render log for that line.
- In 0.8.145 on macOS host Chrome with the GPU, a render with two or more workers can show the page background over the bottom 87 px of the frame, which cuts off captions. It hits frames from every worker except the last, from one frame up to a worker's whole range. One worker does not show it, and neither does `snapshot`. `scripts/film/render.py` passes `--workers 1` unless you set `--workers`. `--no-browser-gpu` with two or more workers fails the SwiftShader check on host Chrome 129, so it is not a way around this. If you render with more workers, compare rows 994 to 1079 with the rows just above them in the first frame of each worker's range. A flat band of the page background there is this trap.
- In 0.8.57 on macOS host Chrome, screenshot capture also shows the page background over the bottom 87 px. A render switches the whole film to screenshot capture when drawElement's self-verify fails, and anything drawn in that strip, such as a two-line caption, fails the self-verify, because its screenshot reference lacks the strip. The log then says "drawElement self-verification failed; re-rendering via screenshot", and `check_film.py` still passes. `scripts/film/render.py` sets `HF_DE_VERIFY=0`, which keeps drawElement capture, and fails if the log has that line. A render outside it needs both. The few "clip-boundary" frames that the log names still come from screenshots. A render above DPR 1, such as `--resolution 4k`, always uses screenshot capture, because drawElement ignores deviceScaleFactor. So the strip, 87 CSS px or 174 rows at 4K, shows the page background on every frame, with no log line for `render.py` to catch. The strip starts at y = 993 in the 1920×1080 layout. The shared [caption layout](../templates/composition/README.md#caption-layout) owns the safe zone and content limits; brand presets supply its values. A 3840×2160 root scaled by CSS `zoom` or `transform` keeps drawElement at DPR 1, but in 0.8.57 it drops every caption, so it is not a way around this.
- In 0.8.57, each external `<script src>` runs from `<head>`, in order, before the body exists, while inline scripts run in place. An external script must therefore not touch the page when it loads; `templates/composition/film.js` waits until the scene script calls `startFilm()`.
- Persist Studio caption/timing changes into source files and refresh the preview before accepting them (S-HF-005).
- Parallel GPU-accelerated WebGL render workers can exhaust GPU VRAM and silently lose their graphics context, writing blank frames while exiting 0. Cap concurrent GPU workers to card memory and inspect rendered frames.
- Headless Chrome without a usable GPU renders WebGL in software (SwiftShader), which spreads across the host's CPU threads; beside another render it can saturate the host. Wrap captures as [`scripts/README.md`](../scripts/README.md#run) says, so `scripts/run/heavy` confines them to a share of the CPUs where the OS supports affinity.

These local HyperFrames runs show that the route works in this environment; they do not validate the renderer in general.

## WebGL scene costs

These rules hold for every route that draws a WebGL scene frame by frame:

- Give a card over a WebGL canvas a denser background instead of `backdrop-filter`. The blur makes the browser composite the whole page again on every frame that shows it.
- Draw each shadow map once per frame. With several render passes in three.js, set `renderer.shadowMap.autoUpdate = false` and `renderer.shadowMap.needsUpdate = true` before the first pass only.
- Load baked textures instead of painting them in JavaScript at page load, because every worker and every restart pays for the painting again.

## Live-app capture traps

- The screencast sends a frame only when the screen changes. Hold each frame until the next one arrives to build constant-rate video. Use high-quality JPEG screencast frames, because Playwright's built-in video recording blurs code text.
- Load lazy components, such as an embedded code editor, in every frame before the take. A first load can freeze the stage for seconds.
- Freeze the app's source during a take. A hot reload, for example from a concurrent edit, glitches the take and can bring back hidden developer overlays.
- In the per-sentence frame sweep, check the edges of scrolled regions. Rows cut in half at a scroll edge can pass a quick still review.

## Blender 3D plates + transparent 2D overlay traps

Use these checks when the route renders 3D plates in headless Blender and overlays a transparent 2D pass:

- Verify the GPU backend on a short pilot before scaling. Headless EEVEE can silently fall back to CPU software rasterization (`llvmpipe`) with no error, making renders much slower.
- Pass `-t "${BLENDER_THREADS:-4}"` to Blender and `-threads "${FFMPEG_THREADS:-4}"` to any FFmpeg command of your own so they keep to the thread caps of `scripts/run/heavy`.
- Render in chunked animation mode rather than per-frame launches so Blender reuses the graphics context while periodic restarts clear GPU driver memory leaks. Keep concurrent GPU workers within VRAM limits, render from frozen copies of scripts and `.blend` files so concurrent edits cannot drift mid-batch, and verify exact frame counts before assembly (`composite.py` checks that every file is present, complete and the same size).
- When splitting a shot into chunks, seek explicitly (`frame_set`) and discard one warmup frame at each chunk start so motion-blur velocity and temporal history buffers initialize cleanly.
- Keep Blender's compositor on CPU (`render.compositor_device = "CPU"`); GPU compositing under memory pressure can silently drop or corrupt passes while exiting 0. Pair blank-frame checks with a frame-to-frame color/luminance jump check so partial corruption or dropped passes cannot slip through.
- Composite the plates and the transparent 2D pass with `scripts/film/composite.py`. It blends in RGB and converts once to limited-range BT.709 with explicit matrix, primaries, transfer, and range tags; FFmpeg's default YUV overlay path can silently shift colors.
- Run frame-diff caption timing checks on the transparent 2D pass alone; checking the composite triggers false positives whenever 3D motion passes behind captions.
