"""Composites invented gradient plates and compares every frame with a Pillow blend of the same files."""
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageChops, ImageDraw, ImageStat

COMPOSITE = Path(__file__).resolve().parent / "composite.py"
SIZE = (64, 48)


def plate(red, frame):
    image = Image.linear_gradient("L").resize(SIZE)
    return Image.merge("RGB", (image.point(lambda value: (value + red) % 256), image, Image.new("L", SIZE, frame * 9 % 256)))


def label(frame):
    image = Image.new("RGBA", SIZE, (0, 0, 0, 0))
    ImageDraw.Draw(image).rectangle((frame, 10, frame + 12, 20), fill=(255, 255, 255, 128))
    return image


def psnr(left, right):
    error = sum(value / 3 for value in ImageStat.Stat(ImageChops.difference(left, right)).sum2) / (SIZE[0] * SIZE[1])
    return math.inf if error == 0 else 10 * math.log10(255 ** 2 / error)


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg required")
class CompositeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name) / "100% clay, it's"
        for name in ("day", "night", "type"):
            (self.folder / name).mkdir(parents=True)
        for frame in range(24):
            plate(0, frame).save(self.folder / f"day/{frame:05d}.png")
            plate(90, frame).save(self.folder / f"night/{frame + 100:03d}.png")
            label(frame).save(self.folder / f"type/label_{frame + 1:06d}.png")
        self.spec = {"fps": 24, "plates": {"day": "day/%05d.png", "night": {"pattern": "night/%03d.png", "offset": 100}},
                     "timeline": [{"plate": "day", "first": 2, "last": 6}, {"from": "day", "to": "night", "first": 7, "last": 13},
                                  {"plate": "night", "first": 14, "last": 17}, {"plate": "day", "first": 18, "last": 21}],
                     "overlay": {"pattern": "type/label_%06d.png", "offset": 1}}

    def run_tool(self, *arguments, out="film.mp4", env=None):
        (self.folder / "spec.json").write_text(json.dumps(self.spec))
        return subprocess.run([sys.executable, COMPOSITE, self.folder / "spec.json", self.folder / out, *map(str, arguments)],
                              capture_output=True, text=True, env=env)

    def expected(self, frame, shares, overlay=True):
        """Pillow's picture: the plates blended by share, then the label."""
        day, night = plate(0, frame), plate(90, frame)
        share = shares.get(frame, 1 if 14 <= frame <= 17 else 0)
        picture = Image.blend(day, night, share) if 0 < share < 1 else night if share else day
        if overlay:
            picture = Image.alpha_composite(picture.convert("RGBA"), label(frame)).convert("RGB")
        return picture

    def lossless_frames(self):
        """Every frame through the tool's own graph, before H.264."""
        sys.path.insert(0, str(COMPOSITE.parent))
        import composite
        (self.folder / "spec.json").write_text(json.dumps(self.spec))
        fps, shots, overlay, saturation = composite.read_spec(self.folder / "spec.json")
        head, graph = composite.command(shots, overlay, saturation, fps, "2", self.folder)
        raw = subprocess.run([*head, graph, "-map", "[film]", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], cwd=self.folder,
                             stdin=subprocess.DEVNULL, capture_output=True, check=True).stdout
        size = SIZE[0] * SIZE[1] * 3
        return [Image.frombytes("RGB", SIZE, raw[start:start + size]) for start in range(0, len(raw), size)]

    def test_every_frame_matches_pillow(self):
        for shares, overlay in ((None, False), (None, True), ([0, 0.02, 0.35, 0.81, 0.4, 0.97, 1], False), ([0.5, 1, 1, 0.7, 0, 0, 0.2], False)):
            with self.subTest(shares=shares, overlay=overlay):
                if shares:
                    self.spec["timeline"][1]["shares"] = shares
                if not overlay:
                    layer = self.spec.pop("overlay", None)
                used = dict(zip(range(7, 14), shares or [(index + 1) / 8 for index in range(7)]))
                frames = self.lossless_frames()
                self.assertEqual(len(frames), 20)
                for frame, picture in enumerate(frames, 2):
                    difference = psnr(picture, self.expected(frame, used, overlay))
                    if used.get(frame, 1) in (0, 1) and not overlay:
                        self.assertEqual(difference, math.inf, frame)
                    # Pillow truncates a blend and ffmpeg rounds it, so half the pixels may sit one level apart.
                    self.assertGreater(difference, 48, frame)
                if not overlay and layer:
                    self.spec["overlay"] = layer

    def test_film_has_every_frame_and_bt709_tags(self):
        result = self.run_tool("--preset", "ultrafast")
        self.assertEqual(result.returncode, 0, result.stderr)
        fields = "nb_read_frames,pix_fmt,color_range,color_space,color_primaries,color_transfer,r_frame_rate"
        probe = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-show_entries", f"stream={fields}", "-of", "json", self.folder / "film.mp4"],
                               capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(probe)["streams"][0], {"nb_read_frames": "20", "pix_fmt": "yuv420p", "color_range": "tv", "color_space": "bt709",
                                                           "color_primaries": "bt709", "color_transfer": "bt709", "r_frame_rate": "24/1"})
        self.assertEqual([path.name for path in self.folder.iterdir() if path.name.startswith(".")], [])
        self.assertIn("never overwritten", self.run_tool().stderr)

    def test_a_clip_and_a_still_show_the_films_own_frames(self):
        self.assertEqual(self.run_tool("--still", 10, out="still.png").returncode, 0)
        with Image.open(self.folder / "still.png") as still:
            self.assertGreater(psnr(still, self.expected(10, {10: 0.5})), 48)
        clip = self.run_tool("--frames", "9-15")
        self.assertIn("7 frames 9-15", clip.stdout, clip.stderr)
        self.assertIn("outside the timeline", self.run_tool("--still", 22, out="late.png").stderr)

    def test_saturation_zero_is_grey(self):
        self.spec["saturation"] = 0
        del self.spec["overlay"]
        self.assertEqual(self.run_tool("--still", 3, out="grey.png").returncode, 0)
        with Image.open(self.folder / "grey.png") as grey:
            red, green, blue = grey.split()
        self.assertLessEqual(max(ImageChops.difference(red, green).getextrema()[1], ImageChops.difference(red, blue).getextrema()[1]), 1)

    def test_bad_plates_stop_before_encoding(self):
        target = self.folder / "night/115.png"
        whole = target.read_bytes()
        def smaller():
            Image.new("RGB", (32, 48)).save(target)
        for damage, message in ((target.unlink, "1 plate files are missing"), (smaller, "is 32x48, but"),
                                (lambda: target.write_bytes(whole[:-40]), "is truncated"), (lambda: target.write_bytes(b"GIF89a" * 9), "is not a PNG")):
            with self.subTest(message=message):
                target.write_bytes(whole)
                damage()
                result = self.run_tool()
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertFalse((self.folder / "film.mp4").exists())

    def test_a_plate_with_damaged_pixels_fails_the_encode(self):
        target = self.folder / "night/115.png"
        damaged = bytearray(target.read_bytes())
        start = damaged.index(b"IDAT") + 10
        damaged[start:start + 40] = bytes(40)
        target.write_bytes(damaged)
        self.assertEqual(self.run_tool().returncode, 1)
        self.assertFalse((self.folder / "film.mp4").exists())

    def test_spec_errors_name_the_problem(self):
        for change, message in (({"first": 8}, "must start at frame 7"), ({"shares": [0.5]}, "needs 7 shares"),
                                ({"shares": [2] * 7}, "shares from 0 to 1"), ({"to": "dusk"}, "unknown plates: dusk")):
            with self.subTest(change=change):
                entry = dict(self.spec["timeline"][1])
                self.spec["timeline"][1] = entry | change
                result = self.run_tool()
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.spec["timeline"][1] = entry
        self.assertIn("FFMPEG_THREADS", self.run_tool(env={"PATH": "/usr/bin:/bin", "FFMPEG_THREADS": "many"}).stderr)


if __name__ == "__main__":
    unittest.main()
