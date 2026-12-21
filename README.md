# Explainer Video Workshop

Point a coding agent at your sources to create narrated explainers in editable code, tracing ideas from source to claim to scene.

<p><a href="templates/composition/stage-example.html">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="brands/readme/three-jobs.png">
    <img src="brands/readme/three-jobs.gif" width="100%" alt="Animated 2D explainer scene where a blue robot carries three parcels between conveyors while a wall clock sweeps and three lights count up to 3 minutes.">
  </picture>
</a></p>

Reskinned from the [2D stage example](templates/composition/stage-example.html) using the [example script](templates/composition/example-script.md) and illustrative timing. Watch the [44-second overview](https://jac-marais.github.io/explainer-video-workshop/brands/mit-media-lab.mp4).

## Start here

Open this repo in Codex or Claude Code and try this prompt.

```text
Prepare a 60-second explainer for new
engineers on why three 1-minute jobs
take 3 minutes on one worker.

3 jobs arrive together. 1 worker
takes 1 minute each, no overlap.

Predict time for N jobs and explain
why waits add up.
```

Open `outputs/<topic>/storyboard.html` to inspect the scenes, then ask the agent to produce the film from the filled [`production-prompt.md`](templates/production-prompt.md).

Already have a script? Use the [lite route](methods/prepare-explainer-video.md#lite-route).

## How a run works

1. **[Plan](methods/prepare-explainer-video.md).** Draft a sourced script, scene plan, and storyboard to verify claims before coding.
2. **[Voice](methods/voice-explainer-video.md).** Generate local narration with word timing so cues lock to real speech.
3. **[Build](templates/composition/README.md).** Check look frames or a pilot, then code scenes to catch layout bugs early.
4. **[Render](scripts/run/make_film.py).** Export the MP4, run [automated checks](scripts/README.md), and [review playback](scorecards/run-quality.md) to verify the final file.

<a href="templates/composition/space-example.html"><img src="brands/readme/space.jpg" width="100%" alt="Three-panel 2.5D filmstrip on a dark grid floor. Left, three orange blocks sit on a blue bench labeled 3 jobs. Center, a yellow robot cart carries one block under 1 minute each. Right, three glowing lights and a 3 minutes label sit beside the filled shelf."></a>

Same script and cues, different scene. Color-styled and cropped from the [2.5D space example](templates/composition/space-example.html) using the same illustrative timing.

## Brand guidelines

On first use, the agent asks for your brand source and stores your local profile in `local/brand.md` ([template](templates/brand.md)). You can point to a brand workshop, a document, a URL, a [custom look from design references](methods/brand-explainer-video.md#build-a-custom-look-from-references), `"none"` for the neutral starter, or one of the nine presets in the [style gallery](https://jac-marais.github.io/explainer-video-workshop/brands/) ([offline](brands/index.html)).

Edit or delete `local/brand.md` to change brands. The [brand method](methods/brand-explainer-video.md) styles films, reviews companion decks, and sets palettes for [Hairline](https://github.com/lucasmarkes/hairline) [figures](templates/composition/README.md#figure-modules).

### Voice

Narration defaults to the local Kokoro `af_heart` voice, and the agent offers to clone your voice from a one-minute recording with Qwen3-TTS on an Apple Silicon Mac (Linux x86_64 supports the same model on CPU under [Linux CPU narration](#linux-cpu-narration)). You can request the stock voice on any new run. A run in progress keeps the voice it started with.

## Reference map

| Topic | Read |
|---|---|
| Craft and staging | [Narrative rules](methods/prepare-explainer-video.md#3-draft-the-narrative-and-honest-time-estimate), [Comic craft](methods/comic-craft.md), [reference staging](methods/reference-structure.md), [visual grammars](methods/visual-grammars.md) |
| Renderers | [Renderers](library/renderers.md), [traps](methods/renderer-traps.md), [`render-seek.mjs`](scripts/film/render-seek.mjs) |
| 3D, shaders, and poses | [3D assets](library/3d-assets.md), [`check_asset.py`](scripts/assets/check_asset.py), [GLSL shaders](library/shaders.md), [poses](library/character-pose-references.md) |
| Evidence | [Prior art](library/prior-art.md), [manifest](library/manifest.json), [voice polish](library/voice-polish-measurements.md) |
| Audits | [`audit_frames.mjs`](scripts/film/audit_frames.mjs), [`mix.py`](scripts/audio/mix.py), [`check_film.py`](scripts/film/check_film.py), [invalidation table](methods/prepare-explainer-video.md#6-plan-audio-and-timing-as-invalidatable-artifacts) |

## Setup

Preparing a package needs no local media tools, voice engine, or MCP server. Production tools install once per machine and share caches. Check your machine offline with `sh scripts/run/setup_check.sh`.

<details>
<summary>Tool installation, caches, and platform details</summary>

Supported production platforms are macOS on Apple Silicon (MLX backends) and Linux x86_64 (CPU speech and alignment).

- Install [uv](https://docs.astral.sh/uv/), Python 3.12 via `uv`, Node 22+, `ffmpeg`, and Google Chrome or Chromium on `PATH` (or set `HYPERFRAMES_BROWSER_PATH`).
- Sync the shared Python environment locked by `pyproject.toml` and `uv.lock` (including `pypinyin` for Mandarin homophone alignment) with `UV_PROJECT_ENVIRONMENT="$HOME/.cache/explainer-video-venv" uv sync --locked`. Run packaged scripts through `scripts/run/py SCRIPT [ARG...]`, which syncs from uv's cache. Standard-library scripts run with plain `python3`.
- Keep per-user model caches outside every checkout and run folder (`UV_CACHE_DIR`, `HF_HOME`, `KOKORO_TTS_CACHE`, `STANZA_RESOURCES_DIR`). Hugging Face caches Whisper and Qwen3-TTS, HyperFrames caches Kokoro (see the [voice method](methods/voice-explainer-video.md)), and Stanza caches sentence-splitting and caption-break models. Runtime tools load them offline.
- Download Stanza's models once per narration language with `proxies={"https": None}` so downloads bypass Hugging Face's cache (French example below).

```sh
scripts/run/py -c 'import stanza; stanza.download("fr", processors="tokenize,pos,lemma,depparse", proxies={"https": None})'
```

- Download Stanza's `tokenize` models for both the film language and its key-script language (English example below).

```sh
scripts/run/py -c 'import stanza; stanza.download("en", processors="tokenize", proxies={"https": None})'
```

- Render-only Linux setups omit voice models and eSpeak, and `setup_check.sh` runs render-only checks by default on Linux. Copy the narration WAV, timing, words, captions, and cues before restarting at `--from data`.
- Heavy jobs serialize through `scripts/run/heavy` with one per-user lock and low priority on both platforms.
- Build as a normal user because Chrome refuses to start as root with its sandbox enabled, and run builds outside restricted agent sandboxes that block priority changes or Chrome launch.

</details>

### Linux CPU narration

<details>
<summary>Kokoro, Qwen3-TTS, and faster-whisper CPU backend details</summary>

Wrap Linux installation and model downloads in `scripts/run/heavy`, matching synthesis and rendering. Reuse the shared Python environment without creating a second venv, and install the distribution packages `espeak-ng`, `libespeak-ng1`, and `sox`. Voice dependencies are checked when the selected engine loads.

- **Kokoro** runs `kokoro-onnx` with the v1.0 model and voice pack in the default Kokoro cache, keeping the configured voice, speed, and frontend. eSpeak discovery adapts to Linux paths, and Linux applies bounded [final-level correction](methods/voice-explainer-video.md#linux-kokoro-levels) with unchanged audio gates.
- **Qwen3-TTS** runs `qwen-tts` on CPU in float32. Configured `mlx-community/Qwen3-TTS-12Hz-{size}B-{Base|CustomVoice}-bf16` models map to the matching `Qwen/` release. Quantized and unknown variants exit with an error to prevent silent model substitution. Speaker, language, sampling settings, chunk limit, and per-chunk seed carry through. Presets use incremental text conditioning. Reference clones use full-text conditioning, an effective repetition penalty of at least 1.5, and a per-unique-token penalty across the last 64 generated tokens excluding the prompt, matching MLX. Linux receipts record these effective settings. CPU and MLX use separate random streams, so validate voice and duration against an approved reference before production. Linux Qwen uses a distinct reuse identity so transferred Mac Qwen takes regenerate together after an edit under [take reuse](methods/voice-explainer-video.md#take-level-reuse).
- **Alignment** runs `mobiuslabsgmbh/faster-whisper-large-v3-turbo` on CPU in float32 with word timestamps, VAD disabled, previous-text conditioning disabled, and MLX retry temperatures (0.0, 0.2, 0.4, 0.6, 0.8, 1.0). Each attempt uses one hypothesis and at most 224 new tokens. An instance adapter applies MLX retry thresholds, stops on high no-speech probability, and keeps the last attempt when every temperature fails. Cache Whisper and Qwen snapshots in the default Hugging Face cache via `huggingface_hub.snapshot_download` before building.

CLI and outputs match macOS. Final narration is 48 kHz mono 24-bit PCM followed by timing, words, audio checks, captions, and cues. `--strict` rejects fallback words. Whole-take reuse, sentence matching, audio gates, and Mac MLX settings stay unchanged. Chatterbox remains Mac-only.

</details>

## Layout and runtime

<details>
<summary>Repository layout, shared skills, and scope boundaries</summary>

```text
AGENTS.md                   mission, routing, guarantees
CLAUDE.md                   symlink to AGENTS.md for Claude Code
pyproject.toml, uv.lock     shared Python environment packages and lock
brands/                     nine-style gallery published on GitHub Pages
library/                    source map, prior art, renderers, 3D assets, audited GLSL shader studies, pose references, claim maps
methods/                    preparation, brand, voice, comic craft, reference structure, visual grammars, renderer traps
templates/                  starter composition, motion/figure modules, and run templates
scripts/                    shared narration, storyboard, audit, render, and asset-check tools
scorecards/                 preparation and production-evidence gates
outputs/                    agent run artifacts (git-ignored)
local/                      operator brand profile, voice, and pronunciation verdicts (git-ignored)
.agents/skills/             preparation and brand skills
.claude/skills/             symlink to .agents/skills for Claude Code
anthropic/                  adapted Anthropic skills with Apache-2.0 licenses
```

Only the workshop itself is committed. Everything an agent writes under `outputs/` and `local/` stays git-ignored.

The skills in `.agents/skills/` resolve paths from the repository root and depend on the maintained methods and templates here. Record pinned renderer and dependency versions inside each production project, and check any external vendor installer's target path before running it because installers can overwrite global skill sets.

This workshop focuses on bounded narrated explainers. Source videos, voices, service credits, and private documents keep their own boundaries under [source use](library/source-map.md#use-rules).

</details>

## License

The workshop is [MIT licensed](LICENSE). Cited sources keep their own licenses, and adapted skills in `anthropic/` keep Apache-2.0 (`anthropic/frontend-design/LICENSE.txt`, `anthropic/design-critique/LICENSE`).

The optional Hairline module in `templates/composition/figure-modules/` ports [Hairline](https://github.com/lucasmarkes/hairline) by Lucas Marques under [`HAIRLINE-LICENSE.txt`](templates/composition/figure-modules/HAIRLINE-LICENSE.txt) as an independent, unendorsed adaptation.

The 16 audited GLSL ES 3.00 studies in `library/shader-studies/` are adapted from [GLSL Studies](https://github.com/gokayfem/glsl-studies/tree/fbd8580b87b6b29578f3a4a0f9249128a7de64c9) by Gökay Aydoğan under [`GLSL-STUDIES-LICENSE.txt`](library/shader-studies/GLSL-STUDIES-LICENSE.txt) and [`THIRD_PARTY_NOTICES.txt`](library/shader-studies/THIRD_PARTY_NOTICES.txt) as an independent, unendorsed adaptation.
