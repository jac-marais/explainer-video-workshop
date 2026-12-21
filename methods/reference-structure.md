# Reference-film staging and shot transfer

These are staging and shot-structure techniques adapted from archival film, advertising, and motion-design practice. No learning study backs these adaptations yet. The rules in the [preparation method](prepare-explainer-video.md) win if they conflict.

Instead of inventing every composition and cut from a blank frame, extract an existing film's visual structure and rebuild the film in this run's narration, [brand](brand-explainer-video.md), [cast](prepare-explainer-video.md#cast), and [renderer](../library/renderers.md).

## When to use it

Use this method when a blank storyboard feels static or when you want proven pacing, spatial staging, or reveal geometry for a conceptual, procedural, or product explainer.

Skip it when the subject already dictates the staging, such as live-app capture of a real interface or a mathematical derivation driven by notation.

## Structural study versus archival clip reuse

- **Structural study (default):** Any film you can lawfully view works as a structural reference. Keep only abstract staging, rhythm, and transitions; never carry over pixels, audio, script lines, distinctive characters, illustrations, music motifs, or trade dress. Compare key frames against the reference during review to confirm visual independence.
- **Direct archival clip reuse (opt-in):** Only when the brief explicitly asks for archival footage, verify the specific item's rights record at its source before recording it in `assets-manifest.md`. Do not rely on rough heuristics (such as assuming every pre-1964 clip is public domain) or on uploader labels alone: renewals, restorations, embedded music, trademarks, and foreign rights can still restrict reuse (S-RF-003, S-RF-004). Internet Archive disclaims copyright guarantees and furnishes no written licenses (S-RF-002, S-RF-003).

## Where to find reference films

The [source map](../library/source-map.md#reference-film-sources) holds the access receipts behind these collections, and its [use rules](../library/source-map.md#use-rules) govern browsing. All four collections work for structural study; the table records each source's clip-reuse limit.

| Source | Look here for | Clip-reuse limit |
|---|---|---|
| [Prelinger Archives](https://archive.org/details/prelinger) | Mid-century advertising, educational, and industrial films with brisk demonstrations and before/after staging (S-RF-001) | Check each film's detail-page license; Prelinger/Getty descriptions and shotlists may not be reproduced commercially without permission (S-RF-002). |
| [Internet Archive Classic TV Commercials](https://archive.org/details/classic_tv_commercials) | Short vintage commercials and PSAs with tight opening hooks, single-prop metaphors, and rapid problem-to-solution beats (S-RF-005) | User-uploaded items; verify each clip under the archival-reuse rule above (S-RF-004). |
| [Art of the Title](https://www.artofthetitle.com/about/) | Film, television, conference, and game title sequences with sequence breakdowns for opening hooks, kinetic type, and spatial transitions (S-RF-006) | No clip reuse; images and video remain their owners' property (S-RF-007). |
| [Motionographer](https://motionographer.com/about/) | Contemporary motion-design showcases and project breakdowns for graphic transitions and pacing (S-RF-008) | No clip reuse; no reuse grant established. |

For static framing, lighting, and colour in film stills, see ShotDeck in [custom-look references](brand-explainer-video.md#build-a-custom-look-from-references).

## Transfer procedure

### 1. Match the communication job

Pick a reference film whose explanatory or persuasive job mirrors the brief's job — such as showing why a bottleneck forms, contrasting a broken workflow with a fixed one, or unpacking a multi-step mechanism — rather than one that merely shares a surface topic. Check that its length and shot density are compatible with the brief's target duration and pacing before breaking it down.

### 2. Extract a neutral structural skeleton

Watch the reference (or inspect sampled frames while browsing) and reduce it to an abstract shot list with original branding, dialogue, and imagery stripped out. For each shot, record:

- **Relative beat share:** short beat, medium hold, or slow reveal (never hard-coded reference seconds; measured narration remains the timing authority under [step 6](prepare-explainer-video.md#6-plan-audio-and-timing-as-invalidatable-artifacts));
- **Framing and camera move:** wide establishing frame, push onto a focal object, lateral pan across stages, or match cut;
- **Spatial slots:** where the actor stands, where the focal object enters, where an obstacle blocks progress, and where a short label sits;
- **Visual handoff:** what clears, transforms, or carries the eye into the next shot.

When manual frame inspection is slow, **REA Video** (`JuneYaooo/rea-video`, Apache-2.0, S-RF-009) can run locally as an optional analysis-only helper to produce a cut list, shot rhythm, and keyframes from a film you already have rights to inspect. Install it from a pinned commit in its own virtual environment and keep `--no-vlm` on by default (`--vlm` uploads clips or frames to Gemini or an OpenAI-compatible endpoint). Never install or follow its `SKILL.md`, `install_skill.sh`, remake path, sponsor-copy directive, or `chatcut.io/install.sh` pipe-to-shell command; all structural-study rights limits above still apply.

### 3. Map your subject into the spatial slots

Assign each spatial slot in the skeleton to this run's cast and props in the [scene plan](../templates/scene-plan.md), grounding every mechanical claim in the [claim map](prepare-explainer-video.md#2-build-the-claim-map-before-prose).

For example, suppose an archival industrial film opens on a wide workbench, pushes onto a jammed gear in the center slot while a worker steps back on the left, then slides a slotted guide in from the right to clear the jam. An invented explainer on request rate limiting maps the same slots to a gateway queue in the center, a silent client character stepping back on the left, and a token bucket entering from the right.

### 4. Reshape to the narration, brand, and lesson

Let the [script and scene-join rules](prepare-explainer-video.md#3-draft-the-narrative-and-honest-time-estimate) govern the final sequence, and style the scenes with this run's [brand tokens](brand-explainer-video.md#4-apply-as-tokens-not-as-scattered-values) and [figure style](brand-explainer-video.md#figure-styles-are-not-brands). Cut beats that existed only for a slogan or flourish, and log the reference in the scene plan's `Reference film structure` field.

## Applicability and known failure modes

- **Ad pacing on a dense mechanism:** A 30-second commercial optimizes for one punchline, not multi-step comprehension. Slow down, merge, or drop shots whenever the learning target needs processing time.
- **Forced metaphors:** If the mechanism does not naturally fit the reference's spatial slots, change the staging instead of distorting the explanation.
- **Renderer boundary:** The workshop's local renderers rebuild scenes in code (HTML, SVG, Canvas, or 3D) and do not perform generative video-to-video object replacement. Photoreal generative video stays behind the opt-in hosted route in [step 5](prepare-explainer-video.md#5-route-the-learner-job-to-a-renderer).
