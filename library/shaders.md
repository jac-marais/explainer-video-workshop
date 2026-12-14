# GLSL shader studies — local reference shelf

This shelf holds 16 standalone WebGL2 (`GLSL ES 3.00`) fragment shaders in [`library/shader-studies/`](shader-studies/) (~115 KB) for procedural physical, optical, fluid, acoustic, electronic, biological, and geometric visuals.

The files are adapted from `gokayfem/glsl-studies` (`S-SH-001`, MIT; see [Shader sources](source-map.md#shader-sources) for the commit SHA, inspection receipt, and WebGL2 compile check, and [Prior art](prior-art.md#published-skills) for why `gokayfem/shader-skills` `S-SH-002` is not installed). Curating 16 self-contained studies locally keeps default runs disconnected from mutable upstream repositories without mirroring a full third-party project under [Use rules](source-map.md#use-rules). Keep [`GLSL-STUDIES-LICENSE.txt`](shader-studies/GLSL-STUDIES-LICENSE.txt) and [`THIRD_PARTY_NOTICES.txt`](shader-studies/THIRD_PARTY_NOTICES.txt) beside any copied or adapted shader.

If a run explicitly needs an upstream study not listed below, vet it at a pinned commit SHA under [Untrusted sources and prompt-injection defense](source-map.md#untrusted-sources-and-prompt-injection-defense) and check its helper notices in upstream `THIRD_PARTY_NOTICES.md` and `credit.md`.

## Local studies

Every file below is single-pass, declares `#version 300 es`, uses no external textures or feedback buffers, and animates deterministically from `uTime` (seconds) and `uResolution` (drawing-buffer pixels). Most also expose optional `uCamMode`, `uLightMode` (`0` hero, `1` neutral gray, `2` grazing, `3` backlit), and `uOpen` (`0`–`1` cutaway or alternate state); two also declare optional `uTouch` and `uPrior`, which default to `vec3(0.0)`.

| File | Mechanism / subject | Optional uniforms | Useful explainer jobs |
|---|---|---|---|
| [`mechanical-involute-gear-pair.glsl`](shader-studies/mechanical-involute-gear-pair.glsl) | 28:18 meshing involute gears | — | Gear ratios, tooth contact, mechanical coupling |
| [`optics-ruled-diffraction-grating.glsl`](shader-studies/optics-ruled-diffraction-grating.glsl) | Ruled grating spectral dispersion | `uOpen`, `uLightMode`, `uCamMode` | Wavelength separation, interference orders |
| [`optics-fresnel-lens-grooves.glsl`](shader-studies/optics-fresnel-lens-grooves.glsl) | Stepped Fresnel refraction facets | `uOpen`, `uLightMode`, `uCamMode` | Optical focusing, chromatic edge separation |
| [`fluids-vortices-behind-cylinder.glsl`](shader-studies/fluids-vortices-behind-cylinder.glsl) | Kármán vortex street behind a cylinder | `uOpen`, `uLightMode`, `uCamMode` | Laminar-to-turbulent shedding, wake alternation |
| [`fluids-two-wave-sources.glsl`](shader-studies/fluids-two-wave-sources.glsl) | Dual-source capillary-gravity wave interference | `uOpen`, `uLightMode`, `uCamMode`, `uTouch`, `uPrior` | Superposition, constructive/destructive bands |
| [`resonance-chladni-plate.glsl`](shader-studies/resonance-chladni-plate.glsl) | Chladni plate standing-wave nodal patterns | `uOpen`, `uLightMode`, `uCamMode` | Eigenmodes, nodal lines, frequency selection |
| [`resonance-moving-sound-source.glsl`](shader-studies/resonance-moving-sound-source.glsl) | Moving acoustic emitter wavefronts | `uOpen`, `uLightMode`, `uCamMode` | Doppler compression and trailing wave expansion |
| [`electronics-pcb-copper-traces.glsl`](shader-studies/electronics-pcb-copper-traces.glsl) | PCB solder mask, vias, and 45° copper fan-out | `uOpen`, `uLightMode`, `uCamMode` | Hardware signal routing, layout clearances |
| [`electronics-silicon-wafer-diffraction.glsl`](shader-studies/electronics-silicon-wafer-diffraction.glsl) | Silicon wafer die grid under slit illumination | `uOpen`, `uLightMode`, `uCamMode` | Semiconductor dies, periodic diffraction |
| [`astronomy-pulsar-beams.glsl`](shader-studies/astronomy-pulsar-beams.glsl) | Rotating pulsar beams sweeping interstellar dust | `uOpen`, `uLightMode`, `uCamMode` | Periodic beacons, inclined sweep geometry |
| [`astronomy-supernova-light-echo.glsl`](shader-studies/astronomy-supernova-light-echo.glsl) | Expanding paraboloidal light-echo shells | `uOpen`, `uLightMode`, `uCamMode` | Finite light speed, retarded-time geometry |
| [`microscopic-cell-division.glsl`](shader-studies/microscopic-cell-division.glsl) | Mitosis and cleavage-furrow separation | `uOpen`, `uLightMode`, `uCamMode` | Cellular division, splitting states |
| [`collective-slime-mold-routing.glsl`](shader-studies/collective-slime-mold-routing.glsl) | Emergent slime-mold network selection | `uOpen`, `uLightMode`, `uCamMode` | Decentralized pathfinding, flow reinforcement |
| [`memory-phosphor-trace-fading.glsl`](shader-studies/memory-phosphor-trace-fading.glsl) | Decaying CRT oscilloscope phosphor trace | `uOpen`, `uLightMode`, `uCamMode`, `uTouch`, `uPrior` | Signal persistence, exponential decay |
| [`print-offset-halftone-rosette.glsl`](shader-studies/print-offset-halftone-rosette.glsl) | CMYK offset halftone rosette screen | `uOpen`, `uLightMode`, `uCamMode` | Color separation, graphic editorial textures |
| [`deformation-miura-ori-folding.glsl`](shader-studies/deformation-miura-ori-folding.glsl) | Rigid-panel Miura-ori tessellation folding | `uOpen`, `uLightMode`, `uCamMode` | Deployable geometry, coupled fold kinematics |

## Seekable WebGL2 contract for explainers

Browser renderers in this workshop seek arbitrary timestamps rather than recording live loops. When mounting a fragment shader inside a HyperFrames or HTML/Canvas scene:

- **Drive `uTime` from the timeline, never wall-clock `requestAnimationFrame`.** Pass the paused timeline's scene time (in seconds) into `uTime` and draw synchronously inside the timeline update callback, matching the deterministic WebGL contract in [`templates/composition/motion-modules/space.js`](../templates/composition/motion-modules/space.js).
- **Preserve the drawing buffer.** Create the context with `canvas.getContext("webgl2", { preserveDrawingBuffer: true })` so frame capture reads the sought frame cleanly.
- **Keep labels and captions outside GLSL.** Place annotations, legends, and captions in HTML/SVG above the canvas so text stays crisp and `scripts/film/audit_frames.mjs` can inspect overlap and contrast.
- **Pilot the renderer backend.** Headless WebGL2 speed and capture behavior vary between GPU and SwiftShader backends; verify frame 0, peak motion, and MP4 output on a short pilot under [`methods/renderer-traps.md`](../methods/renderer-traps.md) before scaling.

## Shader authoring and debugging checks

These workshop-owned checks distill transferable WebGL2 practices reviewed in `S-SH-002`:

- **Inspect structure before polish.** Check frame 0 and extreme motion poses with flat or neutral shading (`uLightMode = 1` on local studies, or a temporary debug view for normals, distance field, or material IDs) before tuning glare or color grade.
- **Guard WebGL2 portability traps.** Avoid `sin(...)`-based hashes (which diverge across GPUs; prefer integer hashes or hash-without-sine), avoid `?:` ternaries on structs, keep `smoothstep(lo, hi, x)` edges strictly increasing (`lo < hi`), write explicit float literals (`2.0`), and keep `dFdx`/`fwidth` out of non-uniform branches.
- **Prevent `NaN` propagation.** Guard `atan(0.0, 0.0)`, `pow` on negative bases, `sqrt` on negative arguments, and `normalize(vec3(0.0))`.
- **Keep color math linear until output.** Decode picked brand colors from sRGB to linear before lighting, apply exposure and tonemapping in linear space, then encode to sRGB once at the end.
- **Record provenance.** When a scene copies or adapts a shader, list its source path, license (`MIT`), and SHA-256 in the run's `assets-manifest.md`.
