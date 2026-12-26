#!/usr/bin/env python3
"""Cut and dissolve rendered PNG plates, lay a transparent layer over them, and encode a silent MP4 with one ffmpeg command.

  composite.py SPEC.json OUT.mp4 [--frames FIRST-LAST] [--preset medium]
  composite.py SPEC.json OUT.png --still FRAME

SPEC.json paths are relative to its folder:

  {"fps": 24,
   "plates": {"street": "plates/street/%05d.png", "shop": {"pattern": "plates/shop/%05d.png", "offset": -120}},
   "timeline": [{"plate": "street", "first": 0, "last": 99},
                {"from": "street", "to": "shop", "first": 100, "last": 119},
                {"plate": "shop", "first": 120, "last": 239}],
   "overlay": {"pattern": "plates/type/frame_%06d.png", "offset": 1},
   "saturation": 0.9}

timeline entries follow one another without gaps, and first and last are film frames, both included. A file's number is the
film frame plus offset, 0 by default. A dissolve is linear unless "shares" gives the share of the "to" plate for each of its
frames, from 0 to 1. overlay and saturation (1 leaves the plates' colour alone) are optional.
Plates are 8-bit RGB, blended as a browser blends them. The overlay's transparency is straight, as Chrome's PNG screenshots are.
Every file is checked before encoding: a missing, truncated or differently sized PNG exits 1. OUT is never overwritten.
The MP4 is H.264 at CRF 16 with BT.709 tags; the encoder uses FFMPEG_THREADS threads, 4 if unset. Add the sound with render.py --skip-render.
Needs ffmpeg/ffprobe and the standard library.
"""
import argparse, itertools, json, os, re, shutil, struct, subprocess, sys, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_film import probe, stream  # noqa: E402

INVISIBLE_SHARE = 1 / 512  # under half of one 8-bit level
PRESETS = ("ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow")
BRIGHTNESS_WEIGHTS = {"r": 0.2126, "g": 0.7152, "b": 0.0722}
TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]


class Layer:
    """Numbered PNG files; a film frame reads the file at its number plus offset."""

    def __init__(self, source, folder):
        source = {"pattern": source} if isinstance(source, str) else source
        self.pattern, self.offset = folder / source["pattern"], source.get("offset", 0)
        if not re.fullmatch(r"[^%]*%0?\d*d[^%]*", self.pattern.name):
            raise ValueError(f"{self.pattern}: the file name needs one number such as %05d")

    def file(self, frame):
        return self.pattern.with_name(self.pattern.name % (frame + self.offset))

    def input_arguments(self, first, fps, threads):
        # ffmpeg reads % in a folder name as another number.
        pattern = f"{str(self.pattern.parent).replace('%', '%%')}/{self.pattern.name}"
        return ["-threads", threads, "-framerate", str(fps), "-start_number", str(first + self.offset), "-i", pattern]


def png_size(path):
    """Width and height of a complete PNG."""
    with open(path, "rb") as file:
        header = file.read(24)
        if header[:8] != b"\x89PNG\r\n\x1a\n" or len(header) < 24:
            raise ValueError(f"{path} is not a PNG")
        file.seek(-min(12, path.stat().st_size), os.SEEK_END)
        if file.read()[4:8] != b"IEND":
            raise ValueError(f"{path} is truncated")
    return struct.unpack(">II", header[16:24])


def split_dissolve(first, last, layers, shares):
    """The entry as shots; a dissolve's frames that show only one of its plates become plain shots of that plate."""
    if shares is None:
        return [{"first": first, "last": last, "layers": layers, "shares": None}]
    # ffmpeg's blend ignores a command that sets its opacity to exactly 0 or 1.
    visible = [None if INVISIBLE_SHARE < share < 1 - INVISIBLE_SHARE else round(share) for share in shares]
    shots = []
    for only, frames in itertools.groupby(range(len(shares)), key=visible.__getitem__):
        frames = list(frames)
        shots.append({"first": first + frames[0], "last": first + frames[-1], "layers": layers if only is None else [layers[only]],
                      "shares": [shares[index] for index in frames] if only is None else None})
    return shots


def read_spec(path):
    spec, folder = json.loads(path.read_text()), path.resolve().parent
    plates = {name: Layer(source, folder) for name, source in spec["plates"].items()}
    overlay = Layer(spec["overlay"], folder) if spec.get("overlay") else None
    shots, expected = [], None
    for entry in spec["timeline"]:
        first, last = entry["first"], entry["last"]
        if last < first or (expected is not None and first != expected):
            raise ValueError(f"timeline entry {first}-{last} must start at frame {first if expected is None else expected} and not end before it starts")
        names = [entry["plate"]] if "plate" in entry else [entry["from"], entry["to"]]
        if unknown := set(names) - set(plates):
            raise ValueError(f"timeline names unknown plates: {', '.join(sorted(unknown))}")
        count, shares = last - first + 1, None
        if "plate" not in entry:
            shares = entry.get("shares") or [(index + 1) / (count + 1) for index in range(count)]
            if len(shares) != count or not all(0 <= share <= 1 for share in shares):
                raise ValueError(f"dissolve {first}-{last} needs {count} shares from 0 to 1")
        shots += split_dissolve(first, last, [plates[name] for name in names], shares)
        expected = last + 1
    if not shots:
        raise ValueError("timeline is empty")
    return spec["fps"], shots, overlay, spec.get("saturation", 1)


def cut(shots, first, last):
    """The part of the timeline between two film frames."""
    if not shots[0]["first"] <= first <= last <= shots[-1]["last"]:
        raise ValueError(f"frames {first}-{last} are outside the timeline {shots[0]['first']}-{shots[-1]['last']}")
    kept = []
    for shot in shots:
        start, end = max(first, shot["first"]), min(last, shot["last"])
        if start <= end:
            shares = shot["shares"] and shot["shares"][start - shot["first"]:end - shot["first"] + 1]
            kept.append({**shot, "first": start, "last": end, "shares": shares})
    return kept


def check_files(shots, overlay):
    files = [layer.file(frame) for shot in shots for layer in shot["layers"] for frame in range(shot["first"], shot["last"] + 1)]
    if overlay:
        files += [overlay.file(frame) for frame in range(shots[0]["first"], shots[-1]["last"] + 1)]
    missing = [path for path in files if not path.is_file()]
    if missing:
        raise ValueError(f"{len(missing)} plate files are missing, first: {missing[0]}")
    size = png_size(files[0])
    for path in files:
        if png_size(path) != size:
            raise ValueError(f"{path} is {'x'.join(map(str, png_size(path)))}, but {files[0]} is {'x'.join(map(str, size))}")
    return size


def command(shots, overlay, saturation, fps, threads, work):
    """ffmpeg's arguments up to the picture labelled [film]. Dissolve scripts go to work, where ffmpeg must run."""
    inputs, chains = [], []

    def add(layer, first, last, label, extra=""):
        chains.append(f"[{inputs.count('-i')}:v]trim=end_frame={last - first + 1},format=gbrp,setsar=1{extra}[{label}]")
        inputs.extend(layer.input_arguments(first, fps, threads))

    for number, shot in enumerate(shots):
        first, last, label = shot["first"], shot["last"], f"shot{number}"
        if shot["shares"] is None:
            add(shot["layers"][0], first, last, label)
            continue
        script = f"dissolve{number}.cmd"
        # Each opacity arrives half a frame early, so rounded timestamps cannot delay it by a frame.
        (work / script).write_text("".join(f"{max(0, (index - 0.5) / fps):.6f} blend@mix{number} all_opacity {share:.8f};\n"
                                           for index, share in enumerate(shot["shares"])))
        add(shot["layers"][0], first, last, f"under{number}")
        add(shot["layers"][1], first, last, f"over{number}", f",sendcmd=f={script}")
        chains.append(f"[over{number}][under{number}]blend@mix{number}=all_mode=normal:all_opacity={shot['shares'][0]:.8f}[{label}]")
    picture = "".join(f"[shot{number}]" for number in range(len(shots))) + f"concat=n={len(shots)}:v=1:a=0,settb=1/{fps},setpts=N"
    if saturation != 1:
        mixer = ":".join(f"{result}{source}={(1 - saturation) * weight + saturation * (result == source):.6f}"
                         for result in "rgb" for source, weight in BRIGHTNESS_WEIGHTS.items())
        picture += f",format=gbrp12,colorchannelmixer={mixer},format=gbrp"
    if overlay:
        chains.append(f"{picture}[plate];[{inputs.count('-i')}:v]format=gbrap[type];[plate][type]overlay=format=gbrp:shortest=1[film]")
        inputs.extend(overlay.input_arguments(shots[0]["first"], fps, threads))
    else:
        chains.append(f"{picture}[film]")
    return ["ffmpeg", "-v", "error", "-nostdin", "-xerror", *inputs, "-filter_complex"], ";".join(chains)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("spec", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--frames", metavar="FIRST-LAST", help="encode only these film frames")
    parser.add_argument("--still", type=int, metavar="FRAME", help="write this film frame as a PNG instead of encoding")
    parser.add_argument("--preset", choices=PRESETS, default="medium", help="libx264 preset; the default is medium")
    a = parser.parse_args()
    if a.still is not None and a.frames:
        parser.error("choose --frames or --still")
    if a.frames and not re.fullmatch(r"\d+-\d+", a.frames):
        parser.error("--frames needs FIRST-LAST, such as 0-239")
    out = a.out.resolve()
    if out.exists():
        sys.exit(f"{out} exists and is never overwritten")
    threads = os.environ.get("FFMPEG_THREADS") or "4"
    if not re.fullmatch(r"[1-9][0-9]*", threads):
        sys.exit(f"FFMPEG_THREADS={threads} is not a positive integer")
    fps, shots, overlay, saturation = read_spec(a.spec)
    first, last = (a.still, a.still) if a.still is not None else map(int, a.frames.split("-")) if a.frames else (shots[0]["first"], shots[-1]["last"])
    shots, frames = cut(shots, first, last), last - first + 1
    width, height = check_files(shots, overlay)
    out.parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=f".{out.stem}.", dir=out.parent))
    try:
        head, graph = command(shots, overlay, saturation, fps, threads, work)
        made = work / f"made{out.suffix}"
        if a.still is not None:
            run = [*head, graph, "-map", "[film]", "-frames:v", "1", "-pix_fmt", "rgb24", made]
        else:
            graph = graph.removesuffix("[film]") + ",scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p[film]"
            run = [*head, graph, "-map", "[film]", "-frames:v", str(frames), "-c:v", "libx264", "-crf", "16", "-preset", a.preset,
                   "-threads", threads, *TAGS, "-movflags", "+faststart", made]
        subprocess.run([str(item) for item in run], stdin=subprocess.DEVNULL, cwd=work, check=True)
        if a.still is None:
            encoded = int(stream(probe(made), "video")["nb_read_packets"])
            if encoded != frames:
                raise ValueError(f"encoded {encoded} of {frames} frames")
        # A hard link fails if OUT appeared meanwhile, so nothing is ever replaced.
        os.link(made, out)
    finally:
        shutil.rmtree(work)
    print(f"{out}: {frames} frames {first}-{last} at {fps} fps, {width}x{height}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"{type(error).__name__}: {error}" if isinstance(error, KeyError) else str(error))
