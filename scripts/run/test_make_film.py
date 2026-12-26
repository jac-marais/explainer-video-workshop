"""Verify pipeline order, restart boundaries and failure handling without synthesis or rendering."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import make_film as film

SPLIT = film.split_sentences


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.script = self.root / "script.md"
        self.script.write_text('## Scene 1: Garden\n**Narration**\nA small seed rests in the soil.\n**Visual**\n- On s01-01, show a seed.\n')
        self.scenes = self.root / "scenes.json"
        self.scenes.write_text(json.dumps([{"id": "s01", "narration": "A small seed rests in the soil.", "title": "Garden", "visual": "A seed", "claim_ids": []}]))
        (self.root / "index.html").write_text('<div data-duration="1"></div>')
        self.audio = self.root / "audio"
        self.audio.mkdir()
        (self.audio / "timing.json").write_text('{"duration": 2, "sentences": [{"id": "s01-01", "scene_id": "s01", "start": 0.2, "end": 1.8}]}')
        (self.audio / "audio-checks.json").write_text('{"ok": true, "flags": [], "fallback_words": []}')
        self.argv = ["make_film.py", "--script", str(self.script), "--scenes", str(self.scenes), "--project", str(self.root),
                     "--hf", "/tmp/invented-hf", "--out", str(self.root / "film.mp4"), "--voice", "test-voice", "--language", "fr"]
        # A stand-in splits after ". "; test_split_runs_text_tokens_once_under_heavy covers the real split.
        split = patch.object(film, "split_sentences", side_effect=lambda texts: [text.replace(". ", ".\n").splitlines() for _, text in texts])
        split.start()
        self.addCleanup(split.stop)

    def invoke(self, extra=(), effect=None):
        with patch.object(sys, "argv", self.argv + list(extra)), patch.object(film, "execute", side_effect=effect) as execute:
            film.main()
        return execute.call_args_list

    def test_full_order_and_heavy_steps(self):
        calls = self.invoke()
        names = [next(Path(str(item)).name for item in call.args[0] if str(item).endswith('.py')) for call in calls]
        self.assertEqual(names, ["narrate_film.py", "captions.py", "cues.py", "build_data.py", "render.py", "check_film.py"])
        self.assertEqual([call.kwargs.get("heavy", False) for call in calls], [True, True, False, False, True, True])
        command = calls[0].args[0]
        self.assertEqual(command[0], film.SCRIPTS / "run/py")
        self.assertEqual(command[command.index("--language") + 1], "fr")
        self.assertEqual(calls[1].args[0][0], film.SCRIPTS / "run/py")
        self.assertFalse({"--font", "--font-size", "--font-weight", "--line-width"} & set(map(str, calls[1].args[0])))
        self.assertEqual(calls[-1].args[0][2], self.root / "film.mp4")

    def test_caption_font_options_reach_captions(self):
        calls = self.invoke(["--from", "captions", "--caption-font", "a.woff2", "--caption-font", "b.ttc#2",
                             "--caption-font-size", "40", "--caption-font-weight", "600", "--caption-line-width", "900"])
        command = list(map(str, calls[0].args[0]))
        self.assertEqual(command[command.index("--json-output") + 2:],
                         ["--font", "a.woff2", "--font", "b.ttc#2", "--font-size", "40.0", "--font-weight", "600.0", "--line-width", "900.0"])

    def test_split_runs_text_tokens_once_under_heavy(self):
        texts = [["en", "A seed rests."], ["fr", "Une graine. Deux feuilles."]]
        output = json.dumps([[{"text": "A seed rests.", "pause_before": False}],
                             [{"text": "Une graine.", "pause_before": False}, {"text": "Deux feuilles.", "pause_before": False}]])
        with patch.object(film.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, output)) as run:
            self.assertEqual(SPLIT(texts), [["A seed rests."], ["Une graine.", "Deux feuilles."]])
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0], [film.SCRIPTS / "run/heavy", film.SCRIPTS / "run/py", film.SCRIPTS / "audio/text_tokens.py"])
        self.assertEqual(json.loads(run.call_args.kwargs["input"]), texts)
        with patch.object(film.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "")):
            with self.assertRaisesRegex(ValueError, "could not split"):
                SPLIT(texts)

    def test_key_script_needs_its_language_and_equal_sentence_counts(self):
        key = self.root / "key.md"
        key.write_text('## Scene 1: Garden\n**Narration**\nA small seed rests in the soil. A green leaf grows toward the sun.\n**Visual**\n- On s01-01, show a seed.\n')
        with self.assertRaises(SystemExit):
            self.invoke(["--key-script", str(key)])
        with self.assertRaisesRegex(ValueError, "scene 1: 1 sentences, but the key script has 2"):
            self.invoke(["--key-script", str(key), "--key-language", "en"])

    def test_quoted_cue_translations_may_split_differently(self):
        self.script.write_text('## Scene 1: Garden\n**Narration**\nA small seed rests in the soil.\n**Visual**\n- On "seed", show a seed.\n')
        key = self.root / "key.md"
        key.write_text('## Scene 1: Garden\n**Narration**\nA small seed rests in the soil. A green leaf grows toward the sun.\n**Visual**\n- On "seed", show a seed.\n')
        self.assertEqual(len(self.invoke(["--key-script", str(key), "--key-language", "en"])), 6)

    def test_a_sentence_under_the_word_floor_stops_before_voicing(self):
        self.script.write_text('## Scene 1: Garden\n**Narration**\nA seed rests.\n**Visual**\n- On s01-01, show a seed.\n')
        self.scenes.write_text('[{"id":"s01", "narration":"A seed rests."}]')
        with patch.object(sys, "argv", self.argv), patch.object(film, "execute") as execute:
            with self.assertRaisesRegex(ValueError, "s01-01: 3 words, under the 5-word floor: A seed rests."):
                film.main()
            execute.assert_not_called()
        # A picture-only restart keeps the words already voiced.
        self.assertEqual(len(self.invoke(["--from", "render"])), 2)

    def test_a_translation_is_held_to_its_key_scripts_floor(self):
        self.script.write_text('## Scene 1: Garden\n**Narration**\nUne graine dort.\n**Visual**\n- On s01-01, show a seed.\n')
        self.scenes.write_text('[{"id":"s01", "narration":"Une graine dort."}]')
        key = self.root / "key.md"
        key.write_text('## Scene 1: Garden\n**Narration**\nA small seed rests in the soil.\n**Visual**\n- On s01-01, show a seed.\n')
        args = ["--key-script", str(key), "--key-language", "en"]
        self.assertEqual(len(self.invoke(args)), 6)
        key.write_text('## Scene 1: Garden\n**Narration**\nA seed rests.\n**Visual**\n- On s01-01, show a seed.\n')
        with self.assertRaisesRegex(ValueError, "s01-01: 3 words, under the 5-word floor: A seed rests."):
            self.invoke(args)

    def test_every_restart_runs_only_suffix(self):
        for index, step in enumerate(film.STEPS):
            self.assertEqual(len(self.invoke(["--from", step])), len(film.STEPS) - index)

    def test_failure_stops_pipeline(self):
        with patch.object(sys, "argv", self.argv), patch.object(film, "execute", side_effect=subprocess.CalledProcessError(1, "fixture")) as execute:
            with self.assertRaises(subprocess.CalledProcessError):
                film.main()
            self.assertEqual(execute.call_count, 1)

    def test_flags_stop_before_captions(self):
        (self.audio / "audio-checks.json").write_text('{"ok": false, "flags": [{"check":"gap"}]}')
        with self.assertRaisesRegex(ValueError, "resolve audio flags"):
            self.invoke()

    def test_invalid_inputs_stop_before_work(self):
        self.scenes.write_text('[{"id":"s01", "narration":"A leaf grows."}]')
        with patch.object(sys, "argv", self.argv), patch.object(film, "execute") as execute:
            with self.assertRaisesRegex(ValueError, "must match"):
                film.main()
            execute.assert_not_called()

    def test_render_never_reuses_an_existing_output(self):
        (self.root / "film.mp4").write_bytes(b"invented")
        with self.assertRaisesRegex(ValueError, "choose a new --out"):
            self.invoke(["--from", "render"])
        self.assertEqual(len(self.invoke(["--from", "check"])), 1)

    def test_to_stops_after_the_named_step(self):
        calls = self.invoke(["--from", "captions", "--to", "data"])
        names = [next(Path(str(item)).name for item in call.args[0] if str(item).endswith('.py')) for call in calls]
        self.assertEqual(names, ["captions.py", "cues.py", "build_data.py"])
        self.assertEqual(len(self.invoke(["--from", "narrate", "--to", "narrate"])), 1)

    def test_to_before_from_is_refused(self):
        with patch.object(sys, "argv", self.argv + ["--from", "data", "--to", "cues"]), patch.object(film, "execute") as execute:
            with self.assertRaises(SystemExit):
                film.main()
            execute.assert_not_called()

    def test_existing_output_only_blocks_runs_that_render(self):
        (self.root / "film.mp4").write_bytes(b"invented")
        self.assertEqual(len(self.invoke(["--to", "data"])), 4)
        with self.assertRaisesRegex(ValueError, "choose a new --out"):
            self.invoke(["--from", "data", "--to", "render"])

    def mix_check(self, report='{"ok": true, "flags": [], "fallback_words": []}', exit_code=0):
        """Stand in for narrate_film.py --mixed-audio, which writes its report and then exits."""
        def run(command, heavy=False):
            command = [str(item) for item in command]
            if "--mixed-audio" in command:
                out = Path(command[command.index("--out") + 1])
                out.mkdir(parents=True, exist_ok=True)
                (out / "audio-checks.json").write_text(report)
                if exit_code:
                    raise subprocess.CalledProcessError(exit_code, command)
        return run

    def test_mix_is_heard_before_render_with_a_separate_report(self):
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        calls = self.invoke(["--from", "render", "--mix", str(mix)], self.mix_check())
        names = [next(Path(str(item)).name for item in call.args[0] if str(item).endswith('.py')) for call in calls]
        self.assertEqual(names, ["narrate_film.py", "render.py", "check_film.py"])
        command = [str(item) for item in calls[0].args[0]]
        self.assertTrue(calls[0].kwargs["heavy"])
        self.assertEqual(command[:2], [str(film.SCRIPTS / "run/py"), str(film.SCRIPTS / "audio/narrate_film.py")])
        self.assertEqual(command[command.index("--check-only") + 1], str(self.audio.resolve()))
        self.assertEqual(command[command.index("--mixed-audio") + 1], str(mix))
        self.assertEqual(command[command.index("--language") + 1], "fr")
        self.assertEqual(command[command.index("--out") + 1], str(self.audio.resolve() / "mix-check"))
        self.assertEqual(json.loads((self.audio / "audio-checks.json").read_text())["flags"], [])

    def test_mix_check_failure_stops_before_render(self):
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        flagged = '{"ok": false, "flags": [{"check": "asr_difference"}], "fallback_words": []}'
        masked = '{"ok": true, "flags": [], "fallback_words": [{"word": "seed"}]}'
        not_ok = '{"ok": false, "flags": [], "fallback_words": []}'
        for effect in (self.mix_check(flagged, 1), self.mix_check(masked, 1), self.mix_check(masked), self.mix_check(not_ok)):
            with self.subTest(), patch.object(sys, "argv", self.argv + ["--from", "render", "--mix", str(mix)]), \
                    patch.object(film, "execute", side_effect=effect) as execute:
                with self.assertRaisesRegex(ValueError, "mix-check/audio-checks.json before rendering"):
                    film.main()
                self.assertEqual(execute.call_count, 1)

    def test_mix_check_removes_stale_report_and_missing_mix_fails_early(self):
        with patch.object(sys, "argv", self.argv + ["--from", "render", "--mix", str(self.root / "missing.wav")]), \
                patch.object(film, "validate_inputs") as validate, patch.object(film, "execute") as execute:
            with self.assertRaisesRegex(ValueError, "mixed master not found"):
                film.main()
            validate.assert_not_called()
            execute.assert_not_called()
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        stale = self.audio / "mix-check" / "audio-checks.json"
        stale.parent.mkdir(parents=True, exist_ok=True)
        stale.write_text('{"ok": true, "flags": [], "fallback_words": []}')
        def crash(command, heavy=False):
            raise subprocess.CalledProcessError(1, command)
        with patch.object(sys, "argv", self.argv + ["--from", "render", "--mix", str(mix)]), \
                patch.object(film, "execute", side_effect=crash) as execute:
            with self.assertRaisesRegex(ValueError, "mix-check/audio-checks.json before rendering"):
                film.main()
            self.assertEqual(execute.call_count, 1)
            self.assertFalse(stale.exists())

    def test_mix_check_runs_only_when_rendering_a_mix(self):
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        for extra in (["--from", "render"], ["--from", "check", "--mix", str(mix)]):
            with self.subTest(extra=extra):
                commands = [[str(item) for item in call.args[0]] for call in self.invoke(extra)]
                self.assertFalse(any("--mixed-audio" in command for command in commands))

    def test_mix_replaces_narration_in_render_and_check(self):
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        _, render, check = [call.args[0] for call in self.invoke(["--from", "render", "--mix", str(mix)], self.mix_check())]
        self.assertEqual(str(render[render.index("--narration") + 1]), str(mix))
        self.assertEqual(str(check[check.index("--narration") + 1]), str(mix))
        default = str((self.audio / "narration.wav").resolve())
        render, check = [call.args[0] for call in self.invoke(["--from", "render"])]
        self.assertEqual(str(render[render.index("--narration") + 1]), default)
        self.assertEqual(str(check[check.index("--narration") + 1]), default)

    def test_mix_needs_render_or_check(self):
        with patch.object(sys, "argv", self.argv + ["--from", "data", "--mix", "mix.wav"]), patch.object(film, "execute") as execute:
            with self.assertRaises(SystemExit):
                film.main()
            execute.assert_not_called()

    def test_arguments_after_double_dash_reach_render_only(self):
        render, check = [[str(item) for item in call.args[0]] for call in self.invoke(["--from", "render", "--", "--quality", "draft"])]
        self.assertEqual(render[-3:], ["--", "--quality", "draft"])
        self.assertNotIn("--quality", check)
        render = [str(item) for item in self.invoke(["--from", "render"])[0].args[0]]
        self.assertNotIn("--", render)

    def test_cues_pacing_and_holds_forwarding(self):
        measured = [str(item) for item in self.invoke(["--from", "cues", "--to", "cues"])[0].args[0]]
        self.assertNotIn("--max-gap", measured)
        self.assertNotIn("--holds", measured)

        fast = [str(item) for item in self.invoke(["--from", "cues", "--to", "cues", "--pacing", "fast", "--holds", "2-5"])[0].args[0]]
        self.assertEqual(fast[fast.index("--max-gap") + 1], "3")
        self.assertEqual(fast[fast.index("--holds") + 1], "2-5")

    def assert_parser_error(self, argv, expected):
        stderr = io.StringIO()
        with patch.object(sys, "argv", argv), patch.object(film, "execute") as execute, \
                contextlib.redirect_stderr(stderr):
            with self.assertRaises(SystemExit) as raised:
                film.main()
            execute.assert_not_called()
        self.assertEqual(raised.exception.code, 2)
        self.assertIn(expected, stderr.getvalue())

    def test_hf_is_required_only_when_hyperframes_renders(self):
        no_hf = [item for item in self.argv if item not in ("--hf", "/tmp/invented-hf")]
        self.assert_parser_error(no_hf + ["--from", "render"], "--renderer hyperframes needs --hf")
        for suffix in (["--to", "data"], ["--from", "check"]):
            with self.subTest(suffix=suffix), patch.object(sys, "argv", no_hf + suffix), \
                    patch.object(film, "execute") as execute:
                film.main()
                self.assertTrue(execute.called)

    @staticmethod
    def write_segments(command, heavy=False):
        """Stand in for render-seek.mjs, which writes its segments and their list."""
        if any(str(item).endswith("render-seek.mjs") for item in command):
            Path(command[-1]).parent.mkdir()
            Path(command[-1]).write_text("ffconcat version 1.0\n")

    def test_seek_renderer_runs_render_seek_and_skip_render_without_hf(self):
        no_hf = [item for item in self.argv if item not in ("--hf", "/tmp/invented-hf")]
        silent = self.root / "film.silent"
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render", "--fps", "24", "--tail", "1.5"]), \
                patch.object(film, "execute", side_effect=self.write_segments) as execute:
            film.main()
        calls = execute.call_args_list
        self.assertEqual(len(calls), 3)
        self.assertTrue(all(call.kwargs.get("heavy") for call in calls))
        seek_cmd = [str(item) for item in calls[0].args[0]]
        mux_cmd = [str(item) for item in calls[1].args[0]]
        check_cmd = [str(item) for item in calls[2].args[0]]
        self.assertEqual(seek_cmd[:2], ["node", str(film.SCRIPTS / "film/render-seek.mjs")])
        self.assertEqual(seek_cmd[seek_cmd.index("--project") + 1], str(self.root))
        self.assertEqual(seek_cmd[seek_cmd.index("--page") + 1], "index.html")
        self.assertEqual(seek_cmd[seek_cmd.index("--fps") + 1], "24.0")
        self.assertEqual(seek_cmd[-1], str(silent / "film.ffconcat"))
        self.assertEqual(mux_cmd[1], str(film.SCRIPTS / "film/render.py"))
        self.assertEqual(mux_cmd[mux_cmd.index("--skip-render") + 1], str(silent / "film.ffconcat"))
        self.assertEqual(mux_cmd[mux_cmd.index("--out") + 1], str(self.root / "film.mp4"))
        self.assertEqual(mux_cmd[mux_cmd.index("--narration") + 1], str((self.audio / "narration.wav").resolve()))
        self.assertEqual(mux_cmd[mux_cmd.index("--expect-seconds") + 1], "3.5")
        self.assertNotIn("--hf", mux_cmd)
        self.assertEqual(check_cmd[1], str(film.SCRIPTS / "film/check_film.py"))
        self.assertFalse(silent.exists())

    def test_seek_renderer_ignores_hf_and_handles_out_naming(self):
        for name, expected_silent in (("film.v2.mp4", "film.v2.silent"), ("film", "film.silent")):
            out = self.root / name
            argv = [str(out) if item == str(self.root / "film.mp4") else item for item in self.argv]
            with self.subTest(out=name), patch.object(sys, "argv", argv + ["--renderer", "seek", "--from", "render", "--to", "render"]), \
                    patch.object(film, "execute", side_effect=self.write_segments) as execute:
                film.main()
            seek_cmd = [str(item) for item in execute.call_args_list[0].args[0]]
            mux_cmd = [str(item) for item in execute.call_args_list[1].args[0]]
            self.assertEqual(seek_cmd[-1], str(self.root / expected_silent / "film.ffconcat"))
            self.assertEqual(mux_cmd[mux_cmd.index("--skip-render") + 1], str(self.root / expected_silent / "film.ffconcat"))
            self.assertNotIn("--hf", mux_cmd)

    def test_seek_renderer_with_mix_checks_mix_then_muxes_it(self):
        no_hf = [item for item in self.argv if item not in ("--hf", "/tmp/invented-hf")]
        mix = self.root / "mix.wav"
        mix.write_bytes(b"")
        def run(command, heavy=False):
            self.mix_check()(command)
            self.write_segments(command)
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render", "--mix", str(mix)]), \
                patch.object(film, "execute", side_effect=run) as execute:
            film.main()
        calls = [[str(item) for item in call.args[0]] for call in execute.call_args_list]
        self.assertEqual(len(calls), 4)
        self.assertIn("--mixed-audio", calls[0])
        self.assertTrue(calls[1][1].endswith("render-seek.mjs"))
        self.assertEqual(calls[2][calls[2].index("--narration") + 1], str(mix))
        self.assertEqual(calls[3][calls[3].index("--narration") + 1], str(mix))

    def test_seek_renderer_failure_and_existing_output_guards(self):
        no_hf = [item for item in self.argv if item not in ("--hf", "/tmp/invented-hf")]
        silent = self.root / "film.silent"
        def fail_seek(command, heavy=False):
            raise subprocess.CalledProcessError(1, command)
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render"]), \
                patch.object(film, "execute", side_effect=fail_seek) as execute:
            with self.assertRaises(subprocess.CalledProcessError):
                film.main()
            self.assertEqual(execute.call_count, 1)

        def fail_mux(command, heavy=False):
            if any(str(item).endswith("render-seek.mjs") for item in command):
                self.write_segments(command)
            elif any(str(item).endswith("render.py") for item in command):
                raise subprocess.CalledProcessError(1, command)
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render"]), \
                patch.object(film, "execute", side_effect=fail_mux):
            with self.assertRaises(subprocess.CalledProcessError):
                film.main()
        self.assertTrue(silent.exists())
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render"]), \
                patch.object(film, "execute") as execute:
            with self.assertRaisesRegex(ValueError, r"film\.silent exists"):
                film.main()
            execute.assert_not_called()

        # A leftover .silent folder must not block non-render seek runs or HyperFrames renders.
        for argv in (no_hf + ["--renderer", "seek", "--from", "check"],
                     no_hf + ["--renderer", "seek", "--to", "data"],
                     self.argv + ["--renderer", "hyperframes", "--from", "render"]):
            with self.subTest(argv=argv[-4:]), patch.object(sys, "argv", argv), \
                    patch.object(film, "execute") as execute:
                film.main()
                self.assertTrue(execute.called)

        shutil.rmtree(silent)
        (self.root / "film.mp4").write_bytes(b"existing")
        with patch.object(sys, "argv", no_hf + ["--renderer", "seek", "--from", "render"]), \
                patch.object(film, "execute") as execute:
            with self.assertRaisesRegex(ValueError, r"film\.mp4 exists"):
                film.main()
            execute.assert_not_called()

    def test_seek_renderer_rejects_unsupported_options_and_invalid_fps(self):
        no_hf = [item for item in self.argv if item not in ("--hf", "/tmp/invented-hf")]
        for extra, expected in (
            (["--renderer", "seek", "--composition", "sub"], "does not support --composition"),
            (["--renderer", "seek", "--size", "3840x2160"], "does not support --size"),
            (["--renderer", "seek", "--from", "render", "--", "--quality", "draft"], "only supported with --renderer hyperframes"),
            (["--fps", "0"], "--fps must be a finite positive number"),
            (["--fps=-24"], "--fps must be a finite positive number"),
            (["--fps", "nan"], "--fps must be a finite positive number"),
            (["--fps", "inf"], "--fps must be a finite positive number"),
        ):
            with self.subTest(extra=extra):
                self.assert_parser_error(no_hf + extra, expected)

    def test_seek_options_reach_the_seek_renderer_only(self):
        extra = ["--renderer", "seek", "--from", "render", "--to", "render", "--gpu", "on", "--encoder", "auto", "--workers", "1", "--load-timeout", "90"]
        seek, _ = [[str(item) for item in call.args[0]] for call in self.invoke(extra, self.write_segments)]
        for name, value in (("--gpu", "on"), ("--encoder", "auto"), ("--workers", "1"), ("--load-timeout", "90.0")):
            self.assertEqual(seek[seek.index(name) + 1], value)
        self.assert_parser_error(self.argv + ["--gpu", "on"], "--gpu needs --renderer seek")

    def test_the_seek_steps_share_a_cache_beside_the_film_unless_told_otherwise(self):
        seek, mine = ["--renderer", "seek", "--from", "render"], self.root / "mine"
        for extra, expected in (([], self.root / ".film-cache"), (["--cache", str(mine)], mine), (["--no-cache"], None)):
            with self.subTest(extra=extra):
                calls = [[str(item) for item in call.args[0]] for call in self.invoke([*seek, *extra], self.write_segments)]
                self.assertEqual([call[call.index("--cache") + 1] if "--cache" in call else None for call in calls], [expected and str(expected)] * 3)
        self.assertFalse(any("--cache" in call.args[0] for call in self.invoke(["--from", "render"])))
        self.assert_parser_error(self.argv + ["--cache", str(mine)], "--cache needs --renderer seek")
        self.assert_parser_error(self.argv + ["--renderer", "seek", "--cache", str(mine), "--no-cache"], "choose --cache or --no-cache")

    def test_a_draft_skips_the_check_and_cannot_pass_for_the_film(self):
        seek, draft, finished = ["--renderer", "seek", "--from", "render"], self.root / "film.draft.mp4", self.root / "film.mp4"
        draft.write_bytes(b"an older draft")
        finished.write_bytes(b"the finished film")
        calls = [[str(item) for item in call.args[0]] for call in self.invoke([*seek, "--draft"], self.write_segments)]
        self.assertEqual([Path(call[1]).name for call in calls], ["render-seek.mjs", "render.py"])
        self.assertEqual(calls[1][calls[1].index("--out") + 1], str(draft))
        self.assertFalse(draft.exists(), "render.py writes only new files, so the older draft goes first")
        self.assertEqual(finished.read_bytes(), b"the finished film")
        finished.unlink()
        names = [Path(str(call.args[0][1])).name for call in self.invoke(seek, self.write_segments)]
        self.assertEqual(names[-1], "check_film.py", "a run without --draft always checks")
        for extra, message in ((["--renderer", "seek", "--from", "check", "--draft"], "--draft needs the render step"),
                               (["--renderer", "seek", "--to", "data", "--draft"], "--draft needs the render step"),
                               (["--draft"], "--draft needs --renderer seek"),
                               (["--renderer", "seek", "--from", "check", "--out", str(draft)], "must not end in .draft.mp4")):
            with self.subTest(extra=extra):
                self.assert_parser_error(self.argv + extra, message)

    def test_a_picture_restart_checks_the_script_without_splitting_sentences(self):
        for step, splits in (("render", 0), ("check", 0), ("data", 1), ("narrate", 1)):
            with self.subTest(step=step):
                film.split_sentences.reset_mock()
                self.invoke(["--from", step])
                self.assertEqual(film.split_sentences.call_count, splits)
        self.scenes.write_text('[{"id":"s01", "narration":["A small seed rests", "in the soil."]}]')
        self.invoke(["--from", "render"])
        self.scenes.write_text('[{"id":"s01", "narration":"A small leaf rests in the soil."}]')
        with self.assertRaisesRegex(ValueError, "must match"):
            self.invoke(["--from", "render"])

    def test_a_picture_restart_needs_every_sentence_cue_timed(self):
        (self.audio / "timing.json").write_text('{"duration": 2, "sentences": []}')
        with self.assertRaisesRegex(ValueError, "missing sentence s01-01"):
            self.invoke(["--from", "render"])

    def test_execute_wraps_command_without_a_shell(self):
        with patch.object(film.subprocess, "run") as run:
            film.execute(["python3", "file with spaces.py"], heavy=True)
        self.assertEqual(run.call_args.args[0], [str(film.SCRIPTS / "run/heavy"), "python3", "file with spaces.py"])
        self.assertEqual(run.call_args.kwargs, {"stdin": film.subprocess.DEVNULL, "check": True})


if __name__ == "__main__":
    unittest.main()
