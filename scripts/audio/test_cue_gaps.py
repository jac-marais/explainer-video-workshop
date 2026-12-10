import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cues

CUES_SCRIPT = Path(__file__).resolve().with_name("cues.py")


class CueGapsTests(unittest.TestCase):
    def test_parse_spans_accepts_valid_and_rejects_malformed(self):
        self.assertEqual(cues.parse_spans(""), [])
        self.assertEqual(cues.parse_spans("4.5-6.0, 0.5-1.5"), [(0.5, 1.5), (4.5, 6.0)])
        for bad in ("1-2-3", "5-2", "2-2", "abc-2", "1-nan", "-1-2"):
            with self.assertRaises(ValueError, msg=bad):
                cues.parse_spans(bad)

    def test_outside_holds_trims_and_splits_spans(self):
        self.assertEqual(cues.outside_holds((0.0, 5.0), []), (5.0, 0.0, 5.0))
        self.assertEqual(cues.outside_holds((0.0, 5.0), [(0.0, 5.0)]), (0.0, 0.0, 0.0))
        self.assertEqual(cues.outside_holds((0.0, 5.0), [(2.5, 2.5)]), (5.0, 0.0, 5.0))
        dur, s, e = cues.outside_holds((0.0, 8.0), [(2.0, 6.0)])
        self.assertAlmostEqual(dur, 2.0)
        self.assertEqual((s, e), (0.0, 2.0))
        dur, s, e = cues.outside_holds((0.0, 8.0), [(1.0, 4.0)])
        self.assertAlmostEqual(dur, 4.0)
        self.assertEqual((s, e), (4.0, 8.0))

    def test_scene_cue_gaps_counts_start_tail_holds_unsorted_and_edge_cases(self):
        scenes = [
            {"id": "s02", "start": 5.0, "end": 10.0},
            {"id": "s01", "start": 0.5, "end": 5.0},
            {"id": "s03", "start": 10.0, "end": 13.0},
        ]
        rows = [
            {"scene": "s01", "cue": "alpha", "start": 2.5, "end": 3.0},
            # Cue slightly outside s02 start (within PAD = 0.6) clamps to s02 start
            {"scene": "s02", "cue": "early", "start": 4.7, "end": 5.1},
            {"scene": "s02", "cue": "beta", "start": 6.0, "end": 6.5},
            # s03 has no cues at all
        ]
        gaps = cues.scene_cue_gaps(scenes, rows, duration=14.0)
        # Unsorted input is ordered chronologically: s01, s02, s03
        self.assertEqual(gaps[0], {"scene": "s01", "max_gap": 2.5, "start": 0.0, "end": 2.5})
        self.assertEqual(gaps[1], {"scene": "s02", "max_gap": 4.0, "start": 6.0, "end": 10.0})
        self.assertEqual(gaps[2], {"scene": "s03", "max_gap": 4.0, "start": 10.0, "end": 14.0})
        # Holding 11.5-14.0 trims s03's tail gap down to 1.5s (10.0-11.5)
        held = cues.scene_cue_gaps(scenes, rows, holds=[(11.5, 14.0)], duration=14.0)
        self.assertEqual(held[2], {"scene": "s03", "max_gap": 1.5, "start": 10.0, "end": 11.5})

    def test_cli_prints_gaps_and_enforces_max_gap_and_holds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = root / "script.md"
            script.write_text(
                "## Scene 1: Opening\n\n"
                "**Narration**\n"
                "The conveyor sorts parcels into three lanes before loading.\n\n"
                "**Visual**\n"
                '- On "conveyor": start belt.\n'
                '- On "loading": show bay.\n'
            )
            words = root / "words.json"
            words.write_text(json.dumps({
                "words": [
                    {"text": "The", "start": 0.0, "end": 0.2},
                    {"text": "conveyor", "start": 0.5, "end": 1.0},
                    {"text": "loading", "start": 6.0, "end": 6.5},
                ]
            }))
            timing = root / "timing.json"
            timing.write_text(json.dumps({
                "duration": 7.0,
                "scenes": [{"id": "s01", "start": 0.0, "end": 7.0}],
            }))
            out = root / "cues.json"

            # Advisory without --max-gap: exits 0 and prints cue gaps summary
            advisory = subprocess.run(
                [sys.executable, str(CUES_SCRIPT), str(script), str(words), str(timing), "--out", str(out), "--strict"],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
            )
            self.assertEqual(advisory.returncode, 0, advisory.stderr)
            self.assertIn("cue gaps: s01 5.50s (0.50-6.00s)", advisory.stdout)

            # Binding with --max-gap 3 works even without --strict
            failing = subprocess.run(
                [sys.executable, str(CUES_SCRIPT), str(script), str(words), str(timing), "--out", str(out), "--max-gap", "3"],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
            )
            self.assertEqual(failing.returncode, 1)
            self.assertIn("cue gap: s01 5.50s (0.50-6.00s) exceeds --max-gap 3s", failing.stderr)

            # Declared hold trims the 5.5s span below 3s and passes
            passing = subprocess.run(
                [sys.executable, str(CUES_SCRIPT), str(script), str(words), str(timing), "--out", str(out), "--strict", "--max-gap", "3", "--holds", "2.5-5.5"],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
            )
            self.assertEqual(passing.returncode, 0, passing.stderr)
            self.assertIn("cue gaps: s01 2.00s (0.50-2.50s)", passing.stdout)

            # Invalid --max-gap and invalid --holds both exit 2
            for extra in (["--max-gap", "0"], ["--max-gap", "-1"], ["--max-gap", "nan"], ["--holds", "2-2"]):
                bad = subprocess.run(
                    [sys.executable, str(CUES_SCRIPT), str(script), str(words), str(timing), "--out", str(out), *extra],
                    stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
                )
                self.assertEqual(bad.returncode, 2, (extra, bad.stderr))


if __name__ == "__main__":
    unittest.main()
