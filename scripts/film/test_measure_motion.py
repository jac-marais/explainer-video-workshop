import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import measure_motion

MEASURE_SCRIPT = Path(__file__).resolve().with_name("measure_motion.py")


class MeasureMotionTests(unittest.TestCase):
    def test_parse_caption_band_validates_syntax(self):
        self.assertIsNone(measure_motion.parse_caption_band(None))
        self.assertEqual(measure_motion.parse_caption_band("120,870,1680,120"), (120, 870, 1680, 120))
        for bad in ("", "120,870,1680", "120,0,1680,120", "-1,870,1680,120", "a,b,c,d"):
            with self.assertRaises(ValueError, msg=bad):
                measure_motion.parse_caption_band(bad)

    def test_caption_band_crop_prevents_caption_swaps_resetting_still_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            mp4 = Path(tmp) / "still_with_captions.mp4"
            # Static picture above y=870, alternating white caption bars inside y=870..990 every 1s
            vf = (
                "drawbox=x=120:y=880:w=1680:h=100:color=black:t=fill,"
                "drawbox=x=200:y=895:w=1200:h=35:color=white:t=fill:enable='lt(mod(t,2),1)',"
                "drawbox=x=500:y=935:w=1100:h=35:color=white:t=fill:enable='gte(mod(t,2),1)'"
            )
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-f", "lavfi", "-i", "color=c=#334455:s=1920x1080:r=30:d=5",
                    "-vf", vf, "-pix_fmt", "yuv420p", str(mp4),
                ],
                stdin=subprocess.DEVNULL, check=True,
            )

            # Without --caption-band, caption swaps reset the 5s frozen picture so near-still falsely passes
            uncropped = subprocess.run(
                [sys.executable, str(MEASURE_SCRIPT), str(mp4)],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
            )
            self.assertRegex(uncropped.stdout, r"near-still run\s+1\.00s\s+< 3s\s+PASS")

            # With --caption-band, only rows above y=870 are measured so the 5s freeze fails
            cropped = subprocess.run(
                [sys.executable, str(MEASURE_SCRIPT), str(mp4), "--caption-band", "120,870,1680,120"],
                stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
            )
            self.assertEqual(cropped.returncode, 1)
            self.assertRegex(cropped.stdout, r"near-still run\s+5\.00s\s+< 3s\s+FAIL")

            for bad_band in ("", "bad", "120,1080,1680,120", "120,1000,1680,120", "300,870,1680,120"):
                bad = subprocess.run(
                    [sys.executable, str(MEASURE_SCRIPT), str(mp4), "--caption-band", bad_band],
                    stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False,
                )
                self.assertEqual(bad.returncode, 2, (bad_band, bad.stdout, bad.stderr))


if __name__ == "__main__":
    unittest.main()
