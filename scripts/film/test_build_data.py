#!/usr/bin/env python3
"""Check that build_data.py times cues in both modes, keys a translated script's cues, and updates the composition."""
import json, subprocess, sys, tempfile, unittest
from pathlib import Path

TOOL = Path(__file__).with_name("build_data.py")

SCRIPT = """# A test film

## Scene 1: Water

**Narration**

Rain falls on the hills, and it runs downhill into the river.

**Visual**

- On "Rain falls", clouds gather.
- On "runs downhill", a stream forms.

## Scene 2: Sun

**Narration**

The sun warms the sea.

**Visual**

- On "warms the sea", vapour rises.
"""

# The same beats in another language, in the same order.
TRANSLATED = """# Un film d'essai

## Scene 1: Eau

**Narration**

Il pleut sur les collines, et l'eau descend vers la rivière.

**Visual**

- On "Il pleut", clouds gather.
- On "descend vers", a stream forms.

## Scene 2: Soleil

**Narration**

Le soleil chauffe la mer.

**Visual**

- On "chauffe la mer", vapour rises.
"""


def run(tmp, *args):
    return subprocess.run([sys.executable, TOOL, *args], capture_output=True, text=True, cwd=tmp)


def film(project):
    text = (project / "data.js").read_text()
    return json.loads(text[len("window.FILM="):].rstrip().rstrip(";"))


class BuildDataTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        (self.tmp / "script.md").write_text(SCRIPT)
        (self.tmp / "translated.md").write_text(TRANSLATED)
        self.project = self.tmp / "project"
        self.project.mkdir()
        (self.project / "index.html").write_text('<div id="film" data-duration="1"></div>')

    def test_audio_mode_reads_measured_files_and_embeds(self):
        audio = self.tmp / "audio"
        audio.mkdir()
        (audio / "cues.json").write_text(json.dumps([{"scene": "s01", "cue": "Rain falls", "start": 0.5, "end": 1.0}]))
        (audio / "captions.json").write_text(json.dumps([{"start": 0.5, "end": 2.0, "text": "Rain falls."}]))
        (audio / "timing.json").write_text(json.dumps({"duration": 9.25}))
        (self.tmp / "extra.json").write_text('{"k": 1}')
        r = run(self.tmp, "--script", "script.md", "--project", "project", "--audio", "audio", "--tail", "1.5",
                "--embed", "extra=extra.json")
        self.assertEqual(r.returncode, 0, r.stderr)
        f = film(self.project)
        self.assertEqual(f["duration"], 10.75)
        self.assertEqual(f["cues"], {"s01|Rain falls": 0.5})
        self.assertEqual(f["extra"], {"k": 1})
        self.assertIn(f'data-duration="{f["duration"]}"', (self.project / "index.html").read_text())

    def test_measured_caption_onsets_do_not_move_sentence_or_fraction_cues(self):
        audio = self.tmp / "audio"
        audio.mkdir()
        (self.tmp / "cued.md").write_text('## Scene 1: Garden\n\n**Narration**\n\nA flower opens. A leaf falls.\n\n**Visual**\n\nOn s01-01\nOn s01-02\nOn s01-02+0.4\n')
        (audio / "cues.json").write_text("[]")
        (audio / "timing.json").write_text(json.dumps({"duration": 5, "sentences": [
            {"id": "s01-01", "scene_id": "s01", "start": 0.4, "end": 2.0},
            {"id": "s01-02", "scene_id": "s01", "start": 2.0, "end": 4.5}]}))
        captions = [{"sentence_id": "s01-02", "scene_id": "s01", "start": 3.2, "end": 4.5, "text": "Later"},
                    {"sentence_id": "s01-01", "scene_id": "s01", "start": 0.5, "end": 2.0, "text": "First"},
                    {"sentence_id": "s01-02", "scene_id": "s01", "start": 2.08, "end": 3.2, "text": "Next"}]
        (audio / "captions.json").write_text(json.dumps(captions))
        r = run(self.tmp, "--script", "cued.md", "--project", "project", "--audio", "audio")
        self.assertEqual(r.returncode, 0, r.stderr)
        data = film(self.project)
        self.assertEqual(data["cues"], {"s01|s01-01": 0.4, "s01|s01-02": 2.0, "s01|s01-02+0.4": 3.0})
        self.assertEqual(data["caption_onsets"], {"s01|s01-01": 0.5, "s01|s01-02": 2.08})
        self.assertEqual(data["captions"], captions)
        r = run(self.tmp, "--script", "cued.md", "--project", "project", "--estimate", "--language", "en")
        self.assertEqual(r.returncode, 0, r.stderr)
        estimated = film(self.project)
        self.assertEqual(set(estimated["caption_onsets"]), {"s01|s01-01", "s01|s01-02"})
        for key, onset in estimated["caption_onsets"].items():
            self.assertEqual(onset, estimated["cues"][key])

    def test_fps_moves_each_scene_as_a_block_onto_a_whole_frame(self):
        audio = self.tmp / "audio"
        audio.mkdir()
        (audio / "cues.json").write_text(json.dumps([{"scene": "s01", "cue": "Rain falls", "start": 0.11, "end": 0.3},
                                                     {"scene": "s02", "cue": "warms the sea", "start": 2.65, "end": 3}]))
        captions = [{"scene_id": "s01", "sentence_id": "s01-01", "start": 0.12, "end": 2.44, "text": "Rain falls."},
                    {"scene_id": "s02", "sentence_id": "s02-01", "start": 2.44, "end": 4, "text": "The sun warms the sea."}]
        (audio / "captions.json").write_text(json.dumps(captions))
        (audio / "timing.json").write_text(json.dumps({"duration": 4, "sentences": [{"scene_id": "s01", "id": "s01-01", "start": 0.11, "end": 2.4},
                                                                                     {"scene_id": "s02", "id": "s02-01", "start": 2.44, "end": 4}]}))
        arguments = ("--script", "script.md", "--project", "project", "--audio", "audio")
        self.assertEqual(run(self.tmp, *arguments).returncode, 0)
        self.assertEqual(film(self.project)["captions"], captions, "without --fps the measured times stay")
        r = run(self.tmp, *arguments, "--fps", "10")
        self.assertEqual(r.returncode, 0, r.stderr)
        data = film(self.project)
        self.assertAlmostEqual(data["cues"]["s01|Rain falls"], 0.1)
        self.assertAlmostEqual(data["cues"]["s02|warms the sea"], 2.61)
        self.assertAlmostEqual(data["caption_onsets"]["s01|s01-01"], 0.11)
        self.assertEqual(data["captions"][1]["start"], 2.4)
        self.assertEqual(data["captions"][0]["end"], 2.4, "a caption ends when the next scene's caption starts")
        self.assertEqual(data["duration"], 4)
        for wrong in (("--estimate", "--language", "en", "--fps", "10"), ("--audio", "audio", "--fps", "0")):
            r = run(self.tmp, "--script", "script.md", "--project", "project", *wrong)
            self.assertEqual(r.returncode, 2)
            self.assertIn("--fps needs", r.stderr)

    def test_missing_caption_metadata_does_not_invent_an_onset(self):
        from build_data import caption_onsets
        self.assertEqual(caption_onsets([]), {})
        self.assertEqual(caption_onsets([{"start": 1, "end": 2, "text": "A flower."}]), {})

    def test_unequal_cue_counts_fail(self):
        (self.tmp / "short.md").write_text(TRANSLATED.replace('- On "descend vers", a stream forms.\n', ""))
        audio = self.tmp / "audio"
        audio.mkdir()
        for name, value in (("cues.json", []), ("captions.json", []), ("timing.json", {"duration": 1})):
            (audio / name).write_text(json.dumps(value))
        r = run(self.tmp, "--script", "short.md", "--project", "project", "--audio", "audio", "--key-script", "script.md")
        self.assertEqual(r.returncode, 1)
        self.assertIn("scene 1: 1 cues, but the key script has 2", r.stderr)


if __name__ == "__main__":
    unittest.main()
