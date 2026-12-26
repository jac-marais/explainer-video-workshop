"""The render guard uses a stand-in HyperFrames CLI, so no browser or film is involved."""
from pathlib import Path
import shutil, subprocess, sys, tempfile, unittest
from unittest.mock import patch

RENDER = Path(__file__).resolve().parent / "render.py"
sys.path.insert(0, str(RENDER.parent))
import render  # noqa: E402


def run(cli_body, env_extra=None, input=None):
    with tempfile.TemporaryDirectory() as d:
        cli = Path(d) / "hf.sh"
        cli.write_text(cli_body)
        env = {"PATH": "/usr/bin:/bin", **(env_extra or {})}
        return subprocess.run([sys.executable, RENDER, "--hf", cli, "--project", d, ".", "-o", Path(d) / "out.mp4"],
                              capture_output=True, text=True, env=env, input=input)


class RenderGuardTests(unittest.TestCase):
    def test_renderer_does_not_read_the_callers_pipe(self):
        r = run('read answer || true; echo "stdin=$answer"; exit 3\n', input="q\n")
        self.assertIn("stdin=\n", r.stdout)


    def test_screenshot_fallback_fails_even_when_the_cli_succeeds(self):
        r = run('echo "drawElement self-verification failed; re-rendering via screenshot"\n')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("re-rendering via screenshot", r.stdout)
        self.assertIn("fell back to screenshot capture", r.stderr)
        self.assertFalse(Path(r.args[-1]).exists())

    def test_self_verify_is_off_unless_the_environment_sets_it(self):
        for env, expected in (({}, "0"), ({"HF_DE_VERIFY": "4"}, "4")):
            with self.subTest(env=env):
                r = run('echo "verify=$HF_DE_VERIFY"; exit 3\n', env)
                self.assertIn(f"verify={expected}\n", r.stdout)
                self.assertIn("failed:", r.stderr)

    def test_an_explicit_browser_wins(self):
        r = run('echo "browser=$HYPERFRAMES_BROWSER_PATH"; exit 3\n', {"HYPERFRAMES_BROWSER_PATH": "/opt/example/browser"})
        self.assertIn("browser=/opt/example/browser\n", r.stdout)

    def test_guard_env_flags_and_key_stripping(self):
        r = run(
            'echo "skip=$HYPERFRAMES_SKIP_SKILLS tel=$HYPERFRAMES_NO_TELEMETRY dnt=$DO_NOT_TRACK '
            'upd=$HYPERFRAMES_NO_UPDATE_CHECK auto=$HYPERFRAMES_NO_AUTO_INSTALL '
            'gem=$GEMINI_API_KEY goo=$GOOGLE_API_KEY"; exit 3\n',
            {"GEMINI_API_KEY": "secret-a", "GOOGLE_API_KEY": "secret-b"},
        )
        self.assertIn("skip=1 tel=1 dnt=1 upd=1 auto=1 gem= goo=\n", r.stdout)


class HostBrowserTests(unittest.TestCase):
    def test_linux_order_is_chrome_then_chromium(self):
        for available, expected in (({"google-chrome": "/a/google-chrome", "chromium": "/a/chromium"}, "/a/google-chrome"),
                                    ({"chromium": "/a/chromium", "chromium-browser": "/a/chromium-browser"}, "/a/chromium"),
                                    ({"chromium-browser": "/a/chromium-browser"}, "/a/chromium-browser"),
                                    ({}, None)):
            with self.subTest(available=available), patch.object(render.sys, "platform", "linux"), \
                    patch.object(render.shutil, "which", side_effect=available.get):
                self.assertEqual(render.host_browser(), expected)

    def test_macos_uses_the_app_only_when_installed(self):
        with patch.object(render.sys, "platform", "darwin"), patch.object(render.Path, "exists", return_value=False):
            self.assertIsNone(render.host_browser())
        with patch.object(render.sys, "platform", "darwin"), patch.object(render.Path, "exists", return_value=True):
            self.assertEqual(render.host_browser(), render.CHROME)


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg required")
class EncodedTruePeakTests(unittest.TestCase):
    def test_measures_the_encoded_master(self):
        with tempfile.TemporaryDirectory() as d:
            wav = Path(d) / "tone.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=frequency=1000:duration=2",
                            "-af", "volume=-6dB", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s24le", wav], check=True)
            peak = render.encoded_true_peak(wav)
            self.assertAlmostEqual(peak, render.loudness(wav)[1], delta=1.0)
            self.assertEqual(sorted(p.name for p in Path(d).iterdir()), ["tone.wav"])

    def test_narration_filter_pads_whole_aac_frames(self):
        self.assertEqual(render.narration_filter(), "aresample=48000,pan=stereo|c0=c0|c1=c0")
        self.assertTrue(render.narration_filter(1.0).endswith(",apad=whole_len=47104"))


def ffmpeg(*arguments):
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", *map(str, arguments)], check=True, capture_output=True, text=True).stdout


def packets(path, kind):
    return [line for line in ffmpeg("-i", path, "-map", f"0:{kind}", "-c", "copy", "-f", "framemd5", "-").splitlines() if not line.startswith("#")]


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg required")
class MuxTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.master = self.folder / "master.wav"
        ffmpeg("-f", "lavfi", "-i", "sine=f=440:d=2.9:r=48000", "-af", "volume=0.5", "-ac", 1, self.master)
        encode = ["-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p"]
        for number in range(3):
            ffmpeg("-f", "lavfi", "-i", f"testsrc2=s=64x48:r=30:d=1,hue=h={number * 90}", *encode, self.folder / f"part{number}.mp4")
        self.segments = self.folder / "film.ffconcat"
        self.segments.write_text("ffconcat version 1.0\n" + "".join(f"file 'part{n}.mp4'\nduration 1.000000\n" for n in range(3)))
        self.whole = self.folder / "whole.mp4"
        ffmpeg("-f", "concat", "-safe", 0, "-i", self.segments, "-c", "copy", self.whole)

    def mux(self, source, name, *extra):
        return subprocess.run([sys.executable, RENDER, "--skip-render", source, "-o", self.folder / name, "--narration", self.master, "--expect-seconds", "3",
                               *map(str, extra)], capture_output=True, text=True)

    def test_a_segment_list_makes_the_same_film_as_its_joined_mp4(self):
        for name, source in (("list.mp4", self.segments), ("joined.mp4", self.whole)):
            result = self.mux(source, name)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("frames: 90 at 30 fps", result.stdout)
        for kind in "va":
            self.assertEqual(packets(self.folder / "list.mp4", kind), packets(self.folder / "joined.mp4", kind))

    def test_the_sound_equals_one_encode_straight_into_the_film(self):
        self.assertEqual(self.mux(self.whole, "film.mp4").returncode, 0)
        direct = self.folder / "direct.mp4"
        ffmpeg("-i", self.whole, "-i", self.master, "-map", "0:v", "-map", "1:a", "-af", render.narration_filter(3), *render.aac_args(), "-c:v", "copy", direct)
        self.assertEqual(packets(self.folder / "film.mp4", "a"), packets(direct, "a"))
        durations = [subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=start_time,duration", "-of", "csv=p=0", path],
                                    capture_output=True, text=True).stdout for path in (self.folder / "film.mp4", direct)]
        self.assertEqual(*durations)

    def test_the_cache_reuses_only_the_same_narration_and_length(self):
        cache = self.folder / "cache"
        first, again = self.mux(self.whole, "a.mp4", "--cache", cache), self.mux(self.whole, "b.mp4", "--cache", cache)
        self.assertNotIn("reused", first.stdout)
        self.assertIn("reused", again.stdout)
        self.assertEqual(packets(self.folder / "a.mp4", "a"), packets(self.folder / "b.mp4", "a"))
        track = next(cache.glob("*.m4a"))
        track.write_bytes(track.read_bytes()[:-50])
        self.assertNotIn("reused", self.mux(self.whole, "c.mp4", "--cache", cache).stdout)
        ffmpeg("-f", "lavfi", "-i", "sine=f=220:d=2.9:r=48000", "-af", "volume=0.5", "-ac", 1, self.master)
        changed = self.mux(self.whole, "d.mp4", "--cache", cache)
        self.assertNotIn("reused", changed.stdout)
        self.assertNotEqual(packets(self.folder / "a.mp4", "a"), packets(self.folder / "d.mp4", "a"))
        with patch.object(render, "aac_args", return_value=["-c:a", "aac", "-b:a", "96k", "-aac_pns", "0"]):
            work = self.folder / "work"
            work.mkdir()
            self.assertEqual(render.narration_track(self.master, 3, work, cache), work / "narration.m4a")

    def test_narration_longer_than_the_picture_or_changed_in_loudness_fails(self):
        ffmpeg("-f", "lavfi", "-i", "sine=f=440:d=3.5:r=48000", "-ac", 1, self.master)
        result = self.mux(self.segments, "film.mp4")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("longer than the video", result.stderr)
        ffmpeg("-f", "lavfi", "-i", "sine=f=440:d=2.9:r=48000", "-ac", 1, self.master)
        with patch.object(sys, "argv", ["render.py", "--skip-render", str(self.whole), "-o", str(self.folder / "quiet.mp4"), "--narration", str(self.master)]), \
                patch.object(render, "narration_filter", return_value="aresample=48000,volume=0.8,pan=stereo|c0=c0|c1=c0"):
            with self.assertRaisesRegex(SystemExit, "loudness moved"):
                render.main()
        self.assertFalse((self.folder / "quiet.mp4").exists())


if __name__ == "__main__":
    unittest.main()
