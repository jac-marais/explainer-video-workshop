#!/usr/bin/env python3
from contextlib import redirect_stdout
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
import mix

TOOL = Path(__file__).with_name("mix.py")
EVENT_NAMES = {"key", "thump", "thud", "slam", "pop", "whoosh", "swish", "ding", "click", "tick", "spring", "note", "riser"}


class MixerTests(unittest.TestCase):
    def test_all_event_names_render_deterministically(self):
        self.assertEqual(set(mix.EFFECT_TRIM_DB), EVENT_NAMES)
        effects = mix.Effects(24000)
        for name in sorted(EVENT_NAMES):
            for pitch in (0, 7):
                with self.subTest(name=name, pitch=pitch):
                    sound = effects.render(name, np.random.default_rng(1), pitch)
                    repeated = effects.render(name, np.random.default_rng(1), pitch)
                    self.assertTrue(np.isfinite(sound).all())
                    self.assertGreater(len(sound), 0)
                    self.assertAlmostEqual(np.abs(sound).max(), 1.0)
                    np.testing.assert_array_equal(sound, repeated)

    def test_programs_cycle_by_order_for_arbitrary_ids(self):
        for count in (1, len(mix.SCENE_PROGRAMS) + 3):
            with self.subTest(count=count):
                scenes = [{"id": f"part-{index}", "start": index * 40.0} for index in range(count)]
                total = count * 40.0
                sections = mix.chord_timeline(scenes, total)
                self.assertEqual(sections[0][0], 0)
                self.assertEqual(sections[-1][1], total)
                self.assertTrue(all(first[1] == second[0] for first, second in zip(sections, sections[1:])))
                for index, scene in enumerate(scenes):
                    self.assertIs(mix.section_at(sections, scene["start"] + 0.1)[3], mix.SCENE_PROGRAMS[index % len(mix.SCENE_PROGRAMS)])
                renamed = [dict(scene, id="s01") for scene in scenes]
                self.assertEqual(sections, mix.chord_timeline(renamed, total))

    def test_short_music_has_no_negative_sections_and_exact_length(self):
        for seconds in (0.03, 2.0):
            with self.subTest(seconds=seconds):
                length = int(seconds * 24000)
                music, sections = mix.synthesize_music([{"start": 0}], 24000, length)
                self.assertEqual(len(music), length)
                self.assertTrue(np.isfinite(music).all())
                self.assertTrue(all(0 <= section[0] < section[1] <= seconds for section in sections))
                self.assertGreater(np.abs(music).max(), 0)

    def test_thinning_sorts_caps_and_softens_repeats(self):
        events = [{"name": "key", "t": time, "gain": 1} for time in (0.15, 0.06, 0.02, 0)]
        events += [{"name": name, "t": 0.07, "gain": 1} for name in ("tick", "click", "pop")]
        kept = mix.thin_events(events)
        self.assertEqual([event["t"] for event in kept], [0, 0.06, 0.07, 0.15])
        np.testing.assert_allclose([event["gain"] for event in kept if event["name"] == "key"], [1, 0.8, 0.64])

    def test_validation_rejects_invalid_scenes_and_events(self):
        timing = {"scenes": [{"start": 0}, {"start": 0.5}]}
        self.assertEqual(mix.validate_inputs(timing, [], 1)[1], [])
        self.assertEqual(mix.validate_inputs(timing, [{"name": "note", "t": 0}], 1)[1][0]["gain"], 1)
        for scenes in ([], [{"start": -0.1}], [{"start": float("nan")}], [{"start": 0.5}, {"start": 0.4}], [{"start": 1}]):
            with self.subTest(scenes=scenes), self.assertRaises(ValueError):
                mix.validate_inputs({"scenes": scenes}, [], 1)
        for event in ({"name": "unknown", "t": 0}, {"name": "key", "t": float("inf")},
                      {"name": "key", "t": -1}, {"name": "key", "t": 1},
                      {"name": "key", "t": 0, "gain": -1}, {"name": "key", "t": 0, "pitch": float("nan")}):
            with self.subTest(event=event), self.assertRaises(ValueError):
                mix.validate_inputs(timing, [event], 1)

    def test_effects_clipping_and_empty_events(self):
        np.testing.assert_array_equal(mix.synthesize_effects([], 24000, 100), np.zeros(100))
        buffer = np.zeros(4)
        mix.add_at(buffer, -2, np.arange(5), 1)
        np.testing.assert_array_equal(buffer, [2, 3, 4, 0])
        mix.add_at(buffer, 10, np.ones(3), 1)
        np.testing.assert_array_equal(buffer, [2, 3, 4, 0])

    def test_limiter_and_ducking(self):
        sample_rate = 24000
        audio = 0.95 * np.sin(2 * np.pi * 440 * np.arange(sample_rate) / sample_rate)
        limited, reduction = mix.true_peak_limit(audio, -1.7, sample_rate)
        self.assertGreater(reduction, 0)
        self.assertLessEqual(mix.true_peak_dbtp(limited), -1.5)
        audio[sample_rate // 3:2 * sample_rate // 3] = 0
        speech = mix.SpeechAnalysis(audio, sample_rate)
        gain = speech.ducking_gain(audio, 9, len(audio))
        self.assertTrue(np.isfinite(gain).all())
        self.assertGreater(gain[sample_rate // 2], gain[sample_rate // 4])

    def speech_fixture(self):
        """Return a 3 s invented voice-like tone with a clear gap from 1.2 s to 1.8 s."""
        sample_rate = 24000
        time = np.arange(sample_rate * 3) / sample_rate
        narration = 0.12 * np.sin(2 * np.pi * 220 * time) * (0.6 + 0.4 * np.sin(2 * np.pi * 4 * time))
        narration[int(1.2 * sample_rate):int(1.8 * sample_rate)] = 0
        return narration, sample_rate

    def test_music_mute_spans_parse_with_the_cue_grammar(self):
        self.assertEqual(mix.parse_spans(" 2-3,0.5-1 ", "music mute"), [(0.5, 1.0), (2.0, 3.0)])
        for bad in ("1-2-3", "5-2", "2-2", "abc-2", "1-nan", "-1-2", "1-inf"):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "music mute span"):
                mix.parse_spans(bad, "music mute")

    def test_mute_gain_silences_spans_with_short_fades_and_clamps(self):
        sample_rate = 1000
        gain = mix.mute_gain([(1.0, 2.0), (2.9, 9.0)], sample_rate, 3000)
        self.assertEqual(len(gain), 3000)
        np.testing.assert_array_equal(gain[1000:2001], 0)
        np.testing.assert_array_equal(gain[2900:], 0)
        fade = round(mix.MUSIC_MUTE_FADE_SECONDS * sample_rate)
        np.testing.assert_array_equal(gain[: 1000 - fade], 1)
        np.testing.assert_array_equal(gain[2000 + fade:2900 - fade], 1)
        ramp = gain[1000 - fade:1001]
        self.assertTrue(np.all(np.diff(ramp) <= 0) and 0 < ramp[fade // 2] < 1)
        # Spans starting at or past the end of narration clamp to empty without bleeding a fade into the tail.
        for past in ([(3.0, 5.0)], [(3.01, 5.0)], [(5.0, 6.0)]):
            with self.subTest(past=past):
                np.testing.assert_array_equal(mix.mute_gain(past, sample_rate, 3000), 1)
        # Overlapping and adjacent spans stay silent continuously with no spike between them.
        merged = mix.mute_gain([(0.5, 1.0), (1.0, 1.4), (1.2, 1.8)], sample_rate, 3000)
        np.testing.assert_array_equal(merged[500:1801], 0)

    def test_effects_limiter_keeps_the_voice_margin_and_leaves_gaps_alone(self):
        narration, sample_rate = self.speech_fixture()
        speech = mix.SpeechAnalysis(narration, sample_rate)
        loud = mix.synthesize_effects([{"name": "slam", "t": 0.3, "gain": 1}, {"name": "pop", "t": 1.4, "gain": 1}],
                                      sample_rate, len(narration)) * speech.speech_rms
        before, _ = mix.sfx_voice_margin(loud, narration, speech)
        self.assertLess(before, mix.SFX_VOICE_MARGIN_DB)
        limited = mix.limit_effects_under_voice(loud, narration, speech)
        after, _ = mix.sfx_voice_margin(limited, narration, speech)
        self.assertGreaterEqual(after, mix.SFX_VOICE_MARGIN_DB)
        gap = slice(int(1.25 * sample_rate), int(1.75 * sample_rate))
        np.testing.assert_allclose(limited[gap], loud[gap], rtol=1e-12)
        quiet = loud * 1e-3
        self.assertIs(mix.limit_effects_under_voice(quiet, narration, speech), quiet)
        self.assertGreaterEqual(mix.sfx_voice_margin(quiet, narration, speech)[0], mix.SFX_VOICE_MARGIN_DB)
        # Non-frame-multiple length with an impulse on the final speech frame's boundary keeps the full margin.
        odd_narration = np.concatenate([narration, np.zeros(137)])
        odd_speech = mix.SpeechAnalysis(odd_narration, sample_rate)
        last_speech = int(np.flatnonzero(odd_speech.speech_mask)[-1])
        spike = np.zeros(len(odd_narration))
        spike[last_speech * odd_speech.frame_samples] = 0.8
        spike[(last_speech + 1) * odd_speech.frame_samples - 1] = 0.8
        odd_limited = mix.limit_effects_under_voice(spike, odd_narration, odd_speech)
        self.assertGreaterEqual(mix.sfx_voice_margin(odd_limited, odd_narration, odd_speech)[0], mix.SFX_VOICE_MARGIN_DB)

    def test_effects_only_in_a_gap_are_not_measured_against_speech(self):
        narration, sample_rate = self.speech_fixture()
        speech = mix.SpeechAnalysis(narration, sample_rate)
        effects = np.zeros(len(narration))
        effects[int(1.4 * sample_rate):int(1.5 * sample_rate)] = 0.9
        self.assertEqual(mix.sfx_voice_margin(effects, narration, speech), (None, None))
        self.assertIs(mix.limit_effects_under_voice(effects, narration, speech), effects)

    def test_margin_gate_fails_the_run_when_effects_crowd_the_voice(self):
        narration, _ = self.speech_fixture()
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            _, output, _ = self.run_mixer(directory, narration, [])
            arguments = ["mix.py", "--project", str(directory / "project-'#"), "--events", str(directory / "sfx.json"),
                         "--out", str(directory / "crowded.wav")]
            (directory / "sfx.json").write_text(json.dumps([{"name": "slam", "t": 0.3, "gain": 1}]))
            # Bypassing the limiter proves the gate itself catches a crowded voice.
            with patch.object(sys, "argv", arguments), patch.object(mix, "limit_effects_under_voice", side_effect=lambda effects, *_: effects), \
                    redirect_stdout(io.StringIO()), self.assertRaisesRegex(SystemExit, "effects come within .* of the narration peak at 0"):
                mix.main()

    def run_mixer(self, directory, narration, events, extra=()):
        project = directory / "project-'#"
        audio = project / "audio"
        audio.mkdir(parents=True, exist_ok=True)
        sf.write(audio / "narration.wav", narration, 24000, subtype="FLOAT")
        (audio / "timing.json").write_text(json.dumps({"scenes": [{"id": "part", "start": 0}]}))
        event_file = directory / "sfx.json"
        event_file.write_text(json.dumps(events))
        output = directory / "mix.wav"
        stems = directory / "stems"
        result = subprocess.run([sys.executable, TOOL, "--project", project, "--events", event_file,
                                 "--out", output, "--stems", stems, *extra], capture_output=True, text=True)
        return result, output, stems

    def test_cli_writes_master_and_stems_with_and_without_events(self):
        sample_rate = 24000
        time = np.arange(sample_rate * 2) / sample_rate
        narration = 0.12 * np.sin(2 * np.pi * 220 * time)
        narration[int(0.7 * sample_rate):sample_rate] = 0
        for events in ([], [{"name": "key", "t": 0.5, "gain": 0.1, "pitch": 0}]):
            with self.subTest(events=events), tempfile.TemporaryDirectory() as temporary:
                result, output, stems = self.run_mixer(Path(temporary), narration, events)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                master, written_rate = sf.read(output)
                self.assertEqual(written_rate, sample_rate)
                self.assertEqual(len(master), len(narration))
                self.assertTrue(np.isfinite(master).all())
                self.assertEqual(sf.info(output).subtype, "PCM_24")
                self.assertLessEqual(mix.true_peak_dbtp(master), -1.5)
                self.assertLessEqual(abs(mix.integrated_loudness_lufs(master, sample_rate) - mix.integrated_loudness_lufs(narration, sample_rate)), 1)
                music, _ = sf.read(stems / "music.wav")
                effects, _ = sf.read(stems / "effects.wav")
                self.assertEqual(len(music), len(narration))
                self.assertEqual(len(effects), len(narration))
                np.testing.assert_allclose(master, narration + music + effects, atol=5e-7)
                self.assertEqual(np.max(np.abs(effects)) == 0, not events)

    def test_cli_music_mute_silences_the_music_stem_without_boosting_the_rest(self):
        narration, sample_rate = self.speech_fixture()
        events = [{"name": "pop", "t": 1.4, "gain": 1}, {"name": "slam", "t": 0.3, "gain": 1}]
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            plain, _, plain_stems = self.run_mixer(directory / "plain", narration, events)
            muted, output, muted_stems = self.run_mixer(directory / "muted", narration, events, ["--music-mute", "2.0-2.5"])
            for result in (plain, muted):
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("music muted: 2-2.5 s", muted.stdout)
            self.assertRegex(muted.stdout, r"effects under voice: min margin 1[2-9]\.\d dB")
            plain_music, _ = sf.read(plain_stems / "music.wav")
            muted_music, _ = sf.read(muted_stems / "music.wav")
            inside = slice(int(2.0 * sample_rate), int(2.5 * sample_rate))
            self.assertGreater(np.abs(plain_music[inside]).max(), 1e-3)
            np.testing.assert_array_equal(muted_music[inside], 0)
            outside = np.ones(len(narration), bool)
            outside[int(1.97 * sample_rate):int(2.53 * sample_rate)] = False
            np.testing.assert_allclose(muted_music[outside], plain_music[outside], atol=1e-6)
            master, _ = sf.read(output)
            effects, _ = sf.read(muted_stems / "effects.wav")
            np.testing.assert_allclose(master, narration + muted_music + effects, atol=5e-7)
        for bad in ("2-1", "1-1", "x-2", "-1-2"):
            with self.subTest(bad=bad), tempfile.TemporaryDirectory() as temporary:
                result, output, _ = self.run_mixer(Path(temporary), narration, [], [f"--music-mute={bad}"])
                self.assertEqual(result.returncode, 2)
                self.assertIn("music mute span", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(output.exists())

    def test_cli_fails_clearly_on_bad_narration(self):
        fixtures = [(np.zeros(0), "empty"), (np.zeros(24000), "silent"),
                    (np.ones((24000, 2)) * 0.1, "mono"), (np.ones(10) * 0.1, "20 ms"),
                    (np.full(24000, float("nan")), "finite")]
        for narration, message in fixtures:
            with self.subTest(message=message), tempfile.TemporaryDirectory() as temporary:
                result, output, _ = self.run_mixer(Path(temporary), narration, [])
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
