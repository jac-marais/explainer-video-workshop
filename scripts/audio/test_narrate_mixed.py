"""Offline checks of --check-only --mixed-audio using invented tones and mocked Whisper and ffmpeg."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf
import narrate_film as film

TEXTS = ("Paper boats drift slowly downstream.", "Small kites rise above the quiet hill.")
SPANS = ((0.3, 2.3), (3.0, 5.0))
DURATION = 5.5


def heard(texts=TEXTS):
    words = []
    for text, (start, end) in zip(texts, SPANS):
        tokens = text.split()
        step = (end - start) / len(tokens)
        words += [{"word": token, "start": start + i * step, "end": start + (i + 1) * step} for i, token in enumerate(tokens)]
    return words


class MixedAudioCheckTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.audio = self.root / "audio"
        self.audio.mkdir()
        rate = film.RATE
        time = np.arange(round(DURATION * rate)) / rate
        rng = np.random.default_rng(3)
        dry = 1e-4 * rng.standard_normal(len(time))
        for start, end in SPANS:
            inside = (time >= start) & (time < end)
            fade = np.clip((end - 0.2 - time) / 0.2, 0, 1) ** 2
            dry[inside] += 0.1 * np.sin(2 * np.pi * 200 * time[inside]) * fade[inside]
        # The invented bed never stops and swells under the second scene, as music can.
        bed = np.where(time < 2.6, 0.02, 0.2) * np.sin(2 * np.pi * 330 * time)
        self.rate, self.dry, self.mixed = rate, dry, dry + bed
        sf.write(self.audio / "narration.wav", dry, rate, subtype="FLOAT")
        self.mix = self.root / "mix.wav"
        sf.write(self.mix, self.mixed, rate, subtype="FLOAT")
        self.sentences = [{"id": f"s0{n}-01", "scene_id": f"s0{n}", "text": text, "spoken_text": text, "start": start, "end": end}
                          for n, (text, (start, end)) in enumerate(zip(TEXTS, SPANS), 1)]
        (self.audio / "timing.json").write_text(json.dumps({"sentences": self.sentences, "duration": DURATION}))
        (self.audio / "audio-checks.json").write_text('{"ok": true, "flags": [], "fallback_words": []}')
        loudness = patch.object(film, "measure_loudness", return_value={"input_i": "-16.2", "input_tp": "-2.0"})
        loudness.start()
        self.addCleanup(loudness.stop)

    def check(self, mixed=True, words=None, out="checks"):
        out = self.root / out if isinstance(out, str) else out
        with patch.object(film, "transcribe", return_value=(words or heard(), "invented-model")) as transcribe, \
                self.assertRaises(SystemExit) as stopped:
            film.check_only(self.audio, out, "en", self.mix if mixed else None)
        report = json.loads((out / "audio-checks.json").read_text())
        return stopped.exception.code, report, transcribe

    def test_fixture_bed_would_trip_the_dry_level_checks(self):
        names = [s["scene_id"] for s in self.sentences]
        self.assertEqual(film.level_flags(self.sentences, names, self.dry.astype(np.float32), self.rate)[0], [])
        self.assertTrue(film.level_flags(self.sentences, names, self.mixed.astype(np.float32), self.rate)[0])

    def test_mixed_audio_is_heard_and_skips_dry_level_checks(self):
        code, report, transcribe = self.check()
        self.assertEqual(code, 0, report)
        self.assertEqual(transcribe.call_args.args[0], self.mix)
        self.assertEqual(report["flags"], [])
        self.assertNotIn("noise_floor_db", report["stats"])
        self.assertEqual(report["stats"]["duration_s"], DURATION)
        self.assertEqual(json.loads((self.audio / "audio-checks.json").read_text())["flags"], [])

    def test_dry_check_only_still_runs_level_checks(self):
        sf.write(self.audio / "narration.wav", self.mixed, self.rate, subtype="FLOAT")
        code, report, transcribe = self.check(mixed=False)
        self.assertEqual(code, 1)
        self.assertEqual(transcribe.call_args.args[0], self.audio / "narration.wav")
        self.assertIn("noise_floor_db", report["stats"])
        self.assertTrue({"loudness_outlier", "scene_jump", "word_cut_short"} & {flag["check"] for flag in report["flags"]})

    def test_a_word_masked_into_another_fails(self):
        code, report, _ = self.check(words=heard((TEXTS[0].replace("downstream", "upstream"), TEXTS[1])))
        self.assertEqual(code, 1)
        self.assertEqual([(flag["check"], flag["heard"]) for flag in report["flags"]], [("asr_difference", "upstream")])

    def test_fallback_words_fail_only_the_mixed_check(self):
        fallback = [{"sentence": "s01-01", "word": "slowly", "start": 1.0, "end": 1.2}]
        with patch.object(film, "align_with_repairs", side_effect=lambda wav, sents, asr, language, stats: (asr, [], fallback, 0)):
            mixed_code, mixed_report, _ = self.check()
            dry_code, dry_report, _ = self.check(mixed=False, out="dry")
        self.assertEqual((mixed_code, mixed_report["ok"], mixed_report["flags"], mixed_report["fallback_words"]), (1, False, [], fallback))
        self.assertEqual((dry_code, dry_report["ok"], dry_report["fallback_words"]), (0, True, fallback))

    def test_mixed_check_refuses_to_overwrite_the_narration_report(self):
        before = (self.audio / "audio-checks.json").read_text()
        link = self.root / "audio-link"
        link.symlink_to(self.audio)
        for out in (self.audio, self.root / "audio" / ".." / "audio", link):
            with self.subTest(out=out), patch.object(film, "transcribe") as transcribe, \
                    self.assertRaisesRegex(SystemExit, "other than AUDIO_DIR"):
                film.check_only(self.audio, out, "en", self.mix)
            transcribe.assert_not_called()
        self.assertEqual((self.audio / "audio-checks.json").read_text(), before)

    def test_mixed_check_without_out_succeeds_without_touching_audio_dir(self):
        before = (self.audio / "audio-checks.json").read_text()
        with patch.object(film, "transcribe", return_value=(heard(), "invented-model")), \
                self.assertRaises(SystemExit) as stopped:
            film.check_only(self.audio, None, "en", self.mix)
        self.assertEqual(stopped.exception.code, 0)
        self.assertEqual((self.audio / "audio-checks.json").read_text(), before)

    def test_mixed_check_flags_loudness_and_duration_mismatch(self):
        with patch.object(film, "measure_loudness", return_value={"input_i": "-13.0", "input_tp": "-0.5"}):
            code, report, _ = self.check(out="loud")
        self.assertEqual(code, 1)
        self.assertIn("loudness_target", {flag["check"] for flag in report["flags"]})

        short_mix = self.root / "short.wav"
        sf.write(short_mix, self.mixed[: self.rate * 2], self.rate, subtype="FLOAT")
        self.mix = short_mix
        code, report, _ = self.check(out="short")
        self.assertEqual(code, 1)
        self.assertIn("duration_mismatch", {flag["check"] for flag in report["flags"]})

    def test_check_only_rejects_missing_corrupt_empty_and_stereo_audio_before_whisper(self):
        corrupt = self.root / "corrupt.wav"
        corrupt.write_bytes(b"not a wav")
        empty = self.root / "empty.wav"
        sf.write(empty, np.zeros(0, dtype=np.float32), self.rate, subtype="FLOAT")
        stereo = self.root / "stereo.wav"
        sf.write(stereo, np.column_stack([self.mixed, self.mixed]), self.rate, subtype="FLOAT")
        for bad, pattern in ((self.root / "missing.wav", "cannot read audio"),
                             (corrupt, "cannot read audio"),
                             (empty, "is empty"),
                             (stereo, "expected mono audio")):
            with self.subTest(bad=bad.name), patch.object(film, "transcribe") as transcribe, \
                    self.assertRaisesRegex(SystemExit, pattern):
                film.check_only(self.audio, self.root / f"out-{bad.stem}", "en", bad)
            transcribe.assert_not_called()

    def test_mixed_audio_needs_check_only(self):
        argv = ["narrate_film.py", "scenes.json", "--voice", "invented", "--out", str(self.audio), "--mixed-audio", str(self.mix)]
        with patch.object(sys, "argv", argv), patch.object(film, "narrate") as narrate, \
                patch("sys.stderr"), self.assertRaises(SystemExit) as stopped:
            film.main()
        self.assertEqual(stopped.exception.code, 2)
        narrate.assert_not_called()
        with patch.object(sys, "argv", ["narrate_film.py", "--check-only", str(self.audio), "--mixed-audio", str(self.mix),
                                        "--out", str(self.root / "cli"), "--language", "en"]), \
                patch.object(film, "check_only") as check_only:
            film.main()
        check_only.assert_called_once_with(self.audio, self.root / "cli", "en", self.mix)


if __name__ == "__main__":
    unittest.main()
