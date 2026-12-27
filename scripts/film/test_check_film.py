"""Caption and silence-edge rules use synthetic frames and edge times; the whole check runs on small invented films."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
import unittest

from check_film import caption_checks, caption_plan, file_hash, measure_sound, silence_edges, store

CHECK = Path(__file__).resolve().parent / "check_film.py"


class StoreTests(unittest.TestCase):
    def test_two_writers_with_one_process_id_can_store_the_same_file_at_once(self):
        with tempfile.TemporaryDirectory() as folder, ThreadPoolExecutor(4) as pool:
            path, content = Path(folder) / "sound.json", b"an invented measurement" * 100000
            for written in [pool.submit(store, path, content) for _ in range(100)]:
                written.result()
            self.assertEqual([file.name for file in Path(folder).iterdir()], ["sound.json"])
            self.assertEqual(path.read_bytes(), content)


class CaptionCheckTests(unittest.TestCase):
    def check(self, cue, band_value):
        plan, frames = caption_plan([cue], 30, 100)
        return caption_checks(plan, {n: bytes([band_value(n)] * 300) for n in frames}, 100)[1]

    def test_a_caption_that_never_appears_fails_its_onset(self):
        failures = self.check({"id": "s01-01-C01", "start": 1, "end": 2, "text": "A small flower opens."}, lambda n: 255)
        self.assertTrue(any("onset" in message for message in failures), failures)

    def test_correct_caption_edges_still_pass(self):
        failures = self.check({"id": "first", "start": 1, "end": 2, "text": "A flower."}, lambda n: 255 if 30 <= n < 60 else 0)
        self.assertEqual(failures, [])


class SilenceEdgeTests(unittest.TestCase):
    MASTER = [2.0, 2.4, 6.1, 6.5, 9.0, 9.3]

    def test_one_edge_at_the_noise_floor_passes(self):
        for fps in (25, 30):
            with self.subTest(fps=fps):
                film = [2.0, 2.34, 6.1, 6.5, 9.0, 9.3]
                report, failure = silence_edges(self.MASTER, film, 10, fps)
                self.assertIsNone(failure)
                self.assertEqual(report["unmatched"], 1)

    def test_shifted_audio_fails(self):
        for fps, shift in ((25, 0.05), (30, 0.05), (30, 0.12)):
            with self.subTest(fps=fps, shift=shift):
                report, failure = silence_edges(self.MASTER, [m + shift for m in self.MASTER], 10, fps)
                self.assertEqual(report["unmatched"], 6)
                self.assertIn("more than 1 frame", failure)


def ffmpeg(*arguments):
    return subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-y", *map(str, arguments)], capture_output=True, text=True, check=True).stderr


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg required")
class WholeFilmTests(unittest.TestCase):
    """A 14 s film at 320x180: motion, 1 s of black from 2 s, motion, then a still picture from 6 s; one caption from 4 s to 5 s."""
    BAND = "40,140,240,30"

    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.folder = Path(temporary.name)
        cls.master, cls.film = cls.folder / "master.wav", cls.folder / "film.mp4"
        ffmpeg("-f", "lavfi", "-i", "sine=f=300:d=14:r=48000", "-af", "volume='if(between(mod(t,3),2,2.6),0,0.6)':eval=frame", "-ac", 1, "-c:a", "pcm_s16le", cls.master)
        picture = ("testsrc2=s=320x140:r=20:d=6,drawbox=c=black:t=fill:enable='between(t,2,2.99)',tpad=stop_mode=clone:stop_duration=8,"
                   "pad=320:180:0:0,drawbox=x=60:y=146:w=200:h=18:c=white:t=fill:enable='between(t,3.99,4.99)',"
                   "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p")
        ffmpeg("-f", "lavfi", "-i", picture, "-i", cls.master, "-af", "pan=stereo|c0=c0|c1=c0", "-c:v", "libx264", "-crf", 12, "-c:a", "aac", "-aac_pns", 0,
               "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+write_colr", cls.film)
        cls.captions = cls.folder / "captions.json"
        cls.captions.write_text(json.dumps([{"id": "C1", "start": 4, "end": 5, "text": "An invented line."}]))
        cls.timing = cls.folder / "timing.json"
        cls.timing.write_text(json.dumps({"scenes": [{"id": "s01", "title": "Test"}], "sentences": [
            {"id": "s01-01", "scene_id": "s01", "start": 0, "end": 2}, {"id": "s01-02", "scene_id": "s01", "start": 3, "end": 6}]}))

    def check(self, film=None, *extra):
        sheet = Path(tempfile.mkdtemp(dir=self.folder))
        result = subprocess.run([sys.executable, CHECK, film or self.film, "--size", "320x180", "--fps", "20", "--caption-band", self.BAND,
                                 "--captions", self.captions, "--timing", self.timing, "--narration", self.master, "--sheet", sheet, *map(str, extra)],
                                capture_output=True, text=True)
        report = sheet / "check_film.json"
        return result, json.loads(report.read_text()) if report.exists() else None

    def test_one_pass_measures_what_separate_passes_measure(self):
        _, report = self.check()
        picture = ffmpeg("-i", self.film, "-vf", "crop=iw:140:0:0,freezedetect=n=-60dB:d=1", "-an", "-f", "null", "-")
        self.assertEqual([row["start"] for row in report["frozen"]], [float(x) for x in re.findall(r"freeze_start: ([\d.]+)", picture)])
        black = ffmpeg("-i", self.film, "-vf", "blackdetect=d=0.1:pic_th=1.0:pix_th=0.10", "-an", "-f", "null", "-")
        self.assertEqual([row["end"] for row in report["black"]], [float(x) for x in re.findall(r"black_end:([\d.]+)", black)])
        sound = ffmpeg("-i", self.film, "-vn", "-af", "pan=mono|c0=c0,ebur128=peak=true", "-f", "null", "-")
        self.assertEqual(report["audio"]["integrated_lufs"], float(re.findall(r"I:\s+(-?[\d.]+) LUFS", sound)[-1]))
        self.assertEqual(report["audio"]["true_peak_dbtp"], float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", sound)[-1]))
        self.assertEqual(report["narration"]["silence_edges"]["unmatched"], 0)
        separate = subprocess.run([sys.executable, CHECK.with_name("measure_motion.py"), self.film, "--caption-band", self.BAND], capture_output=True, text=True)
        self.assertTrue(separate.stdout.strip())
        self.assertIn(separate.stdout, self.check()[0].stdout)
        self.assertEqual(report["motion_gate"]["exit"], separate.returncode)
        self.assertEqual([Path(path).name for path in report["sheets"]], ["sheet-s01.png"])

    def test_each_fault_is_reported_once_and_holds_excuse_it(self):
        result, report = self.check()
        self.assertEqual(result.returncode, 1)
        faults = [failure for failure in report["failures"] if "loudness" not in failure and "true peak" not in failure]
        self.assertEqual([failure.split(" 2.")[0].split(" 5.")[0].split(" 6.")[0] for failure in faults], ["blank black picture", "frozen picture"], faults)
        held = self.check(None, "--holds", "2-3,5.9-14")[1]["failures"]
        self.assertFalse([failure for failure in held if "picture" in failure], held)

    def test_missing_and_late_captions_fail(self):
        original = self.captions.read_text()
        self.addCleanup(self.captions.write_text, original)
        for start, end, message in ((0.5, 1.5, "not visible mid-cue"), (3.7, 5, "no change within a frame")):
            with self.subTest(start=start):
                self.captions.write_text(json.dumps([{"id": "C1", "start": start, "end": end, "text": "An invented line."}]))
                failures = self.check()[1]["failures"]
                self.assertTrue(any(message in failure and "C1" in failure for failure in failures), failures)
        self.assertFalse(any("caption" in failure for failure in self.check(None, "--uncaptioned", "C1")[1]["failures"]))

    def test_only_fast_pacing_turns_the_motion_gate_into_a_failure(self):
        for pacing, expected in (("measured", False), ("fast", True)):
            failures = self.check(None, "--pacing", pacing)[1]["failures"]
            self.assertEqual(any("motion gate" in failure for failure in failures), expected, failures)

    def test_a_damaged_or_cut_off_film_fails(self):
        whole = self.film.read_bytes()
        damaged = self.folder / "damaged.mp4"
        start = whole.index(b"mdat") + len(whole) // 3
        damaged.write_bytes(whole[:start] + bytes(4000) + whole[start + 4000:])
        result, report = self.check(damaged)
        self.assertEqual(result.returncode, 1)
        self.assertTrue(report["decode_errors"])
        self.assertEqual(report["motion_gate"]["exit"], 2)
        cut = self.folder / "cut.mp4"
        cut.write_bytes(whole[:-len(whole) // 4])
        self.assertNotEqual(self.check(cut)[0].returncode, 0)

    def test_different_channels_fail(self):
        stereo = self.folder / "stereo.mp4"
        ffmpeg("-i", self.film, "-filter_complex", "[0:a]pan=stereo|c0=c0|c1=0.5*c1[a]", "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", stereo)
        self.assertTrue(any("channels differ" in failure for failure in self.check(stereo)[1]["failures"]))

    def test_a_caption_band_outside_the_picture_stops_the_check(self):
        result, _ = self.check(None, "--caption-band", "40,140,400,30")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--caption-band", result.stderr)

    def test_the_cache_holds_the_master_by_content_and_never_the_film(self):
        cache = self.folder / "cache"
        plain, cached = self.check()[1], self.check(None, "--cache", cache)[1]
        self.assertEqual([path.name for path in cache.iterdir()], [f"sound-{file_hash(self.master)}.json"])
        again = self.check(None, "--cache", cache)[1]
        for report in (plain, cached, again):
            report.pop("sheets")
        self.assertEqual(plain, cached)
        self.assertEqual(cached, again)
        quieter = self.folder / "quieter.wav"
        ffmpeg("-i", self.master, "-af", "volume=0.5", quieter)
        self.assertLess(measure_sound(quieter, cache)["integrated_lufs"], plain["narration"]["integrated_lufs"] - 5)


if __name__ == "__main__":
    unittest.main()
