#!/usr/bin/env python3
"""Build one language of a prepared explainer film, running the steps from --from through --to."""
import argparse
import json
import math
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS / "film"))
sys.path.insert(0, str(SCRIPTS / "audio"))
from build_data import scenes, cue_keys, check_sentence_counts, sentence_ref, sentence_time
from text_tokens import short_sentences

STEPS = ("narrate", "captions", "cues", "data", "render", "check")


def execute(command, heavy=False):
    command = [str(item) for item in command]
    if heavy:
        command = [str(SCRIPTS / "run/heavy"), *command]
    print("+", shlex.join(command), flush=True)
    subprocess.run(command, stdin=subprocess.DEVNULL, check=True)


def check_mixed_audio(audio, mix, language):
    """Stop before rendering when Whisper cannot hear the script through the mixed master."""
    report_path = audio / "mix-check" / "audio-checks.json"
    # A stale passing report must not stand in for a check that crashed before writing one.
    report_path.unlink(missing_ok=True)
    try:
        execute([SCRIPTS / "run/py", SCRIPTS / "audio/narrate_film.py", "--check-only", audio, "--mixed-audio", mix,
                 "--language", language, "--out", report_path.parent], heavy=True)
        report = json.loads(report_path.read_text())
    except (subprocess.CalledProcessError, OSError, ValueError) as error:
        raise ValueError(f"resolve the mixed-audio check in {report_path} before rendering ({error})") from error
    if not report.get("ok") or report.get("flags") or report.get("fallback_words"):
        raise ValueError(f"resolve mixed-audio flags in {report_path} before rendering")


def split_sentences(texts):
    """Return sentence texts for each (language, text) pair using the shared splitter."""
    result = subprocess.run([SCRIPTS / "run/heavy", SCRIPTS / "run/py", SCRIPTS / "audio/text_tokens.py"],
                            input=json.dumps(texts), stdout=subprocess.PIPE, text=True)
    if result.returncode:
        raise ValueError(f"text_tokens.py could not split the narration (exit {result.returncode})")
    return [[sentence["text"] for sentence in split] for split in json.loads(result.stdout)]


def validate_picture_restart(args, script, source, timing):
    """Check a render or check restart against the timed sentences, so it does not wait for Stanza to load."""
    # Every earlier start compares sentence splits and sentence counts, and a render uses only what those starts wrote.
    words = {f"s{num:02d}": "".join(text.split()) for num, text, _ in script}
    spoken = {scene["id"]: "".join("".join(scene["narration"]).split()) for scene in source}
    if len(spoken) != len(source) or spoken != words:
        raise ValueError("scenes JSON must match the script's scene IDs and narration")
    sentences = json.loads(timing.read_text()).get("sentences", [])
    for num, _, names in script:
        for name in names:
            sentence_time(name, f"s{num:02d}", sentences)
    if args.key_script:
        cue_keys(args.script, args.key_script)


def validate_inputs(args, timing):
    script = list(scenes(args.script))
    if not script:
        raise ValueError("script has no scenes")
    source = json.loads(args.scenes.read_text())
    if STEPS.index(args.start) >= STEPS.index("render"):
        validate_picture_restart(args, script, source, timing)
        return
    parts = [[text] if isinstance(text, str) else text for text in (scene["narration"] for scene in source)]
    key = list(scenes(args.key_script)) if args.key_script else []
    # One process splits every text, because loading Stanza takes seconds.
    split = split_sentences([[args.language, text] for _, text, _ in script]
                            + [[args.language, part] for scene in parts for part in scene]
                            + [[args.key_language, text] for _, text, _ in key])
    expected = dict(zip((f"s{num:02d}" for num, _, _ in script), split))
    for num, _, names in script:
        rows = [{"id": f"s{num:02d}-{i:02d}", "start": 0, "end": 1} for i in range(1, len(expected[f"s{num:02d}"]) + 1)]
        for name in names:
            sentence_time(name, f"s{num:02d}", rows)
    rest = iter(split[len(script):])
    actual = {scene["id"]: [sentence for _ in scene_parts for sentence in next(rest)] for scene, scene_parts in zip(source, parts)}
    if len(actual) != len(source) or actual != expected:
        raise ValueError("scenes JSON must match the script's scene IDs, sentences and narration")
    key_split = {f"s{num:02d}": sentences for (num, _, _), sentences in zip(key, rest)}
    # Sentence counts matter only to sentence cues, so translations of a film cued by quoted words may split differently.
    if key and any(sentence_ref(name) for _, _, names in script + key for name in names):
        check_sentence_counts({num: len(expected[f"s{num:02d}"]) for num, _, _ in script},
                              {num: len(key_split[f"s{num:02d}"]) for num, _, _ in key})
    if args.key_script:
        cue_keys(args.script, args.key_script)
    # A restart after narrate keeps its voiced words, so only a run that voices them must pass the floor.
    if args.start == "narrate":
        # A translation follows its key script's sentences, so the floor holds for the script the writer wrote.
        short = short_sentences(key_split if key else expected)
        if short:
            raise ValueError("rewrite the narration sentences under the word floor in step 3 of "
                             "methods/prepare-explainer-video.md: " + "; ".join(short))


def main():
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog="Arguments after a bare -- go through render.py to HyperFrames render (--renderer hyperframes only).",
    )
    for name in ("script", "scenes", "project", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True, help={
            "script": "Read the authored scene script from this Markdown file.",
            "scenes": "Read narration scenes from this JSON file; they must match the script.",
            "project": "Use this existing composition folder, which must contain index.html.",
            "out": "Render or check this MP4 path; rendering requires a new path.",
        }[name])
    parser.add_argument("--renderer", choices=("hyperframes", "seek"), default="hyperframes",
                        help="Render through HyperFrames or scripts/film/render-seek.mjs plus render.py --skip-render; "
                             "the default is hyperframes. Seek keeps its segments in a .silent folder beside --out and removes it after muxing.")
    parser.add_argument("--gpu", choices=("auto", "on", "off"), help="Pass this to render-seek.mjs, which owns the default.")
    parser.add_argument("--encoder", help="Pass this H.264 encoder to render-seek.mjs, which owns the default and lists the choices.")
    parser.add_argument("--workers", type=int, help="Pass this page count to render-seek.mjs, which owns the default.")
    parser.add_argument("--cache", type=Path, help="Keep encoded segments, narration and measurements in this folder with --renderer seek, "
                        "and redo only what an edit changes; the default is .film-cache beside --out. render-seek.mjs, render.py and check_film.py own the keys.")
    parser.add_argument("--no-cache", action="store_true", help="Draw and encode everything again, and keep nothing.")
    parser.add_argument("--draft", action="store_true", help="Write NAME.draft.mp4 for --out NAME.mp4 with --renderer seek, replace the last draft, "
                        "and stop before the film check. A draft is only for looking at; publish a run without --draft.")
    parser.add_argument("--load-timeout", type=float, help="Pass this limit in seconds to render-seek.mjs, which owns the default.")
    parser.add_argument("--hf", type=Path, help="Run this installed HyperFrames CLI; required when --renderer hyperframes runs render.")
    parser.add_argument("--voice", required=True, help="Use this configured narration voice.")
    parser.add_argument("--language", required=True, help="Use this narration language code.")
    parser.add_argument("--key-language", help="Supply the language code required by --key-script.")
    parser.add_argument("--audio", type=Path, help="Use audio artifacts in this directory; the default is PROJECT/audio.")
    parser.add_argument("--from", dest="start", choices=STEPS, default="narrate",
                        help="Start at this step, including it; the default is narrate.")
    parser.add_argument("--to", dest="stop", choices=STEPS, default="check",
                        help="Stop after this step; the default is check.")
    parser.add_argument("--composition", default=".", help="Render this path inside PROJECT with --renderer hyperframes; the default is .")
    parser.add_argument("--key-script", type=Path, help="Read the key script for translation cue names and word-floor checks.")
    parser.add_argument("--strings", type=Path, help="Pass translated on-screen strings to build_data.py.")
    for name in ("spoken", "reuse"):
        parser.add_argument(f"--{name}", type=Path, help={"spoken": "Pass spoken-form mappings to narrate_film.py; its help defines the JSON format.",
                                                   "reuse": "Reuse narration from this audio directory under narrate_film.py rules."}[name])
    parser.add_argument("--aliases", type=Path, help="Pass cue aliases to cues.py.")
    parser.add_argument("--embed", action="append", default=[], metavar="NAME=FILE.json",
                        help="Embed JSON under NAME in data.js; repeat for additional files.")
    parser.add_argument("--tail", type=float, default=0, help="Add these seconds after narration for data, render and check; the default is 0.")
    parser.add_argument("--pacing", choices=("measured", "fast"), default="measured", help="Use this pacing for cues.py (--max-gap 3 on fast) and check_film.py; the default is measured.")
    parser.add_argument("--holds", default="", help="Pass declared hold spans to cues.py and check_film.py.")
    parser.add_argument("--uncaptioned", default="", help="Pass comma-separated cue IDs shown without captions, such as title cards, to check_film.py.")
    parser.add_argument("--caption-font", action="append", default=[], metavar="FILE[#INDEX]",
                        help="Pass this font file to captions.py as --font; repeat it in CSS fallback order (templates/composition/README.md#caption-layout).")
    for name in ("caption-font-size", "caption-font-weight", "caption-line-width"):
        parser.add_argument(f"--{name}", type=float, help=f"Pass this value to captions.py as --{name[8:]}.")
    parser.add_argument("--caption-band", help="Pass the inspection crop to check_film.py, which owns the default.")
    parser.add_argument("--size", default="1920x1080", help="Check this declared composition size; the default is 1920x1080.")
    parser.add_argument("--fps", type=float, default=30, help="Render with --renderer seek and check the composition at this frame rate; the default is 30.")
    parser.add_argument("--mix", type=Path, help="Mux and check this mono master; --from must be render or check. "
                        "Render first runs narrate_film.py --check-only --mixed-audio on it into AUDIO/mix-check.")
    argv = sys.argv[1:]
    extra = argv[argv.index("--") + 1:] if "--" in argv else []
    argv = argv[:argv.index("--")] if "--" in argv else argv
    args = parser.parse_args(argv)
    if args.key_script and not args.key_language:
        parser.error("--key-script needs --key-language")
    if STEPS.index(args.stop) < STEPS.index(args.start):
        parser.error("--to must not come before --from")
    if not math.isfinite(args.fps) or args.fps <= 0:
        parser.error("--fps must be a finite positive number")
    renders = STEPS.index(args.start) <= STEPS.index("render") <= STEPS.index(args.stop)
    if args.renderer == "hyperframes" and renders and args.hf is None:
        parser.error("--renderer hyperframes needs --hf")
    if args.renderer == "seek" and args.composition != ".":
        parser.error("--renderer seek renders index.html directly and does not support --composition")
    if args.renderer == "seek" and args.size != "1920x1080":
        parser.error("--renderer seek renders at 1920x1080 and does not support --size")
    if args.renderer == "seek" and extra:
        parser.error("arguments after -- are only supported with --renderer hyperframes")
    seek_options = [item for name in ("gpu", "encoder", "workers", "load_timeout") if getattr(args, name) is not None
                    for item in ("--" + name.replace("_", "-"), getattr(args, name))]
    if args.renderer != "seek" and (seek_options or args.cache or args.draft):
        parser.error(f"{seek_options[0] if seek_options else '--cache' if args.cache else '--draft'} needs --renderer seek")
    if args.cache and args.no_cache:
        parser.error("choose --cache or --no-cache")
    if args.out.stem.endswith(".draft"):
        parser.error("--out must not end in .draft.mp4; --draft adds that itself, and a draft is never checked or published")
    if args.draft and not renders:
        parser.error("--draft needs the render step")
    if args.mix is not None and STEPS.index(args.start) < STEPS.index("render"):
        parser.error("--mix needs --from render or check, because earlier steps change what the mix contains")
    if args.mix is not None and not args.mix.is_file():
        raise ValueError(f"mixed master not found: {args.mix}")
    audio = (args.audio or args.project / "audio").resolve()
    timing, words = audio / "timing.json", audio / "words.json"
    validate_inputs(args, timing)
    captions, cues = audio / "captions.json", audio / "cues.json"
    master = args.mix or audio / "narration.wav"
    if args.draft:
        args.out, args.stop = args.out.with_name(f"{args.out.stem}.draft{args.out.suffix}"), "render"
    elif renders and args.out.exists():
        raise ValueError(f"{args.out} exists; choose a new --out before rerendering")
    silent = args.out.with_name(f"{args.out.stem}.silent") if renders and args.renderer == "seek" else None
    if silent is not None and silent.exists():
        raise ValueError(f"{silent} exists; remove it or choose a new --out before rerendering")
    if not (args.project / "index.html").is_file():
        raise ValueError("project needs an existing index.html composition")
    keep = [] if args.no_cache or args.renderer != "seek" else ["--cache", args.cache or args.out.parent / ".film-cache"]
    for step in STEPS[STEPS.index(args.start):STEPS.index(args.stop) + 1]:
        print(f"[{step}]", flush=True)
        if step == "narrate":
            command = [SCRIPTS / "run/py", SCRIPTS / "audio/narrate_film.py", args.scenes, "--voice", args.voice,
                       "--language", args.language, "--out", audio, "--strict"]
            for name in ("spoken", "reuse"):
                if getattr(args, name):
                    command += [f"--{name}", getattr(args, name)]
            execute(command, heavy=True)
            report = json.loads((audio / "audio-checks.json").read_text())
            if report.get("flags") or report.get("fallback_words"):
                raise ValueError(f"resolve audio flags in {audio / 'audio-checks.json'} before continuing")
        elif step == "captions":
            command = [SCRIPTS / "run/py", SCRIPTS / "audio/captions.py", timing, words,
                       "--output", audio / "captions.vtt", "--json-output", captions]
            for font in args.caption_font:
                command += ["--font", font]
            for name in ("font_size", "font_weight", "line_width"):
                if getattr(args, f"caption_{name}") is not None:
                    command += ["--" + name.replace("_", "-"), getattr(args, f"caption_{name}")]
            execute(command, heavy=True)
        elif step == "cues":
            command = [sys.executable, SCRIPTS / "audio/cues.py", args.script, words, timing, "--out", cues, "--strict"]
            if args.aliases:
                command += ["--aliases", args.aliases]
            if args.pacing == "fast":
                command += ["--max-gap", "3"]
            if args.holds:
                command += ["--holds", args.holds]
            execute(command)
        elif step == "data":
            command = [sys.executable, SCRIPTS / "film/build_data.py", "--script", args.script,
                       "--project", args.project, "--audio", audio, "--tail", args.tail, "--fps", args.fps]
            for name in ("strings", "key_script"):
                if getattr(args, name):
                    command += ["--" + name.replace("_", "-"), getattr(args, name)]
            for embed in args.embed:
                command += ["--embed", embed]
            execute(command)
        elif step == "render":
            if args.mix is not None:
                check_mixed_audio(audio, args.mix, args.language)
            duration = json.loads(timing.read_text())["duration"] + args.tail
            if args.renderer == "seek":
                segments = silent / "film.ffconcat"
                execute(["node", SCRIPTS / "film/render-seek.mjs", "--project", args.project,
                         "--page", "index.html", "--fps", args.fps, *seek_options, *keep, segments], heavy=True)
                if args.draft:
                    args.out.unlink(missing_ok=True)
                execute([sys.executable, SCRIPTS / "film/render.py", "--skip-render", segments,
                         "--out", args.out, "--narration", master, "--expect-seconds", duration, *keep], heavy=True)
                shutil.rmtree(silent)
                if args.draft:
                    print(f"DRAFT, not checked: {args.out}. Run again without --draft before publishing.", flush=True)
            else:
                command = [sys.executable, SCRIPTS / "film/render.py", "--hf", args.hf, "--project", args.project,
                           args.composition, "--out", args.out, "--narration", master, "--expect-seconds", duration]
                if extra:
                    command += ["--", *extra]
                execute(command, heavy=True)
        elif step == "check":
            band = ["--caption-band", args.caption_band] if args.caption_band else []
            execute([SCRIPTS / "run/py", SCRIPTS / "film/check_film.py", args.out, "--timing", timing,
                     "--captions", captions, "--narration", master, "--tail", args.tail,
                     "--pacing", args.pacing, "--holds", args.holds, "--uncaptioned", args.uncaptioned,
                     *band, "--size", args.size, "--fps", args.fps, *keep], heavy=True)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
