"""Verify serialization, priority, affinity, thread-pool defaults and crash release with short local commands."""
import json
import os
from pathlib import Path
import signal
import runpy
from unittest.mock import Mock, patch
import subprocess
import sys
import tempfile
import time
import unittest

HEAVY = Path(__file__).with_name("heavy")
BOOT = (
    "from pathlib import Path; from unittest.mock import patch; import runpy,sys; "
    "root=sys.argv.pop(1); tool=sys.argv.pop(1); "
    "patch('pathlib.Path.home',return_value=Path(root)).start(); "
    "runpy.run_path(tool,run_name='__main__')"
)


class HeavyTests(unittest.TestCase):
    def test_nested_command_reuses_lock_and_priority(self):
        with tempfile.TemporaryDirectory() as directory:
            nested = [
                sys.executable, "-c", BOOT, directory, str(HEAVY), sys.executable, "-c",
                "import os; print(os.getpriority(os.PRIO_PROCESS, 0))",
            ]
            code = f"import subprocess; subprocess.run({nested!r}, check=True)"
            process = subprocess.Popen(
                [sys.executable, "-c", BOOT, directory, str(HEAVY), sys.executable, "-c", code],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                start_new_session=True,
            )
            try:
                out, err = process.communicate(timeout=5)
                self.assertEqual(process.returncode, 0, err)
                ceiling = 19 if sys.platform == "linux" else 20
                self.assertEqual(int(out.strip()), min(ceiling, os.getpriority(os.PRIO_PROCESS, 0) + 15))
                self.assertNotIn("waiting for", err)
                self.assertTrue((Path(directory) / ".cache" / "heavy-compute.lock").exists())
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                process.communicate()

    def test_inherited_lock_does_not_adjust_priority_again(self):
        mod = runpy.run_path(str(HEAVY))
        main = mod["main"]
        default_lock = str(Path.home() / ".cache" / "heavy-compute.lock")
        for env_key in ("HEAVY_COMPUTE_LOCK_HELD", "EXPLAINER_VIDEO_HEAVY_LOCK"):
            with self.subTest(env_key=env_key):
                execute = Mock(return_value=0)
                with patch.dict(os.environ, {env_key: default_lock}, clear=False), \
                        patch.object(sys, "argv", ["heavy", "example"]), \
                        patch.object(os, "nice") as nice, \
                        patch.dict(main.__globals__, {"execute": execute}):
                    self.assertEqual(main(), 0)
                nice.assert_not_called()
                execute.assert_called_once_with(["example"])

    def test_thread_defaults_and_cpu_cap_selection(self):
        mod = runpy.run_path(str(HEAVY))
        target_cpus = mod["target_cpus"]
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(target_cpus(range(24)), list(range(8)))
            self.assertEqual(target_cpus(range(8)), [0, 1, 2, 3])
            self.assertEqual(target_cpus(range(2)), [0, 1])
        with patch.dict(os.environ, {"HEAVY_CPU_COUNT": "4"}, clear=True):
            self.assertEqual(target_cpus(range(24)), [0, 1, 2, 3])
        with patch.dict(os.environ, {"HEAVY_CPU_AFFINITY": "2-5,10"}, clear=True):
            self.assertEqual(target_cpus(range(12)), [2, 3, 4, 5, 10])

    def test_exports_thread_defaults_and_preserves_overrides(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {k: v for k, v in os.environ.items() if k not in (
                "HEAVY_COMPUTE_LOCK_HELD", "EXPLAINER_VIDEO_HEAVY_LOCK",
                "OMP_NUM_THREADS", "FFMPEG_THREADS", "BLENDER_THREADS",
                "HEAVY_CPU_COUNT", "HEAVY_CPU_AFFINITY",
            )}
            env["OMP_NUM_THREADS"] = "2"
            env["HEAVY_CPU_COUNT"] = "2"
            probe = (
                "import json, os; "
                "aff = sorted(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else None; "
                "print(json.dumps({'omp': os.environ.get('OMP_NUM_THREADS'), "
                "'ffmpeg': os.environ.get('FFMPEG_THREADS'), "
                "'blender': os.environ.get('BLENDER_THREADS'), "
                "'lock': os.environ.get('HEAVY_COMPUTE_LOCK_HELD'), "
                "'aff': aff}))"
            )
            result = subprocess.run(
                [sys.executable, "-c", BOOT, directory, str(HEAVY), sys.executable, "-c", probe],
                env=env, capture_output=True, text=True, timeout=5, check=True,
            )
            data = json.loads(result.stdout)
            self.assertEqual(data["omp"], "2")
            self.assertEqual(data["ffmpeg"], "4")
            self.assertEqual(data["blender"], "4")
            self.assertTrue(data["lock"].endswith("/.cache/heavy-compute.lock"))
            if data["aff"] is not None:
                self.assertLessEqual(len(data["aff"]), 2)

    def test_concurrent_commands_and_crash_release(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            processes = []
            def start(code):
                process = subprocess.Popen(
                    [sys.executable, "-c", BOOT, str(root), str(HEAVY), sys.executable, "-c", code],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                )
                processes.append(process)
                return process
            try:
                events = root / "events"
                def command(name):
                    return (
                        f"import os,time; f=open({str(events)!r},'a'); "
                        f"f.write('{name} start '+str(os.getpriority(os.PRIO_PROCESS,0))+'\\n'); "
                        f"f.flush(); time.sleep(0.3); f.write('{name} end\\n'); f.close()"
                    )
                first = start(command("first"))
                deadline = time.monotonic() + 5
                while not events.exists() and time.monotonic() < deadline:
                    time.sleep(0.01)
                self.assertTrue(events.exists())
                second = start(command("second"))
                _, err1 = first.communicate(timeout=10)
                _, err2 = second.communicate(timeout=10)
                self.assertEqual(first.returncode, 0, err1)
                self.assertEqual(second.returncode, 0, err2)
                self.assertIn("waiting for", err2)
                lines = events.read_text().splitlines()
                self.assertEqual(
                    [line.split()[:2] for line in lines],
                    [["first", "start"], ["first", "end"], ["second", "start"], ["second", "end"]],
                )
                self.assertGreaterEqual(int(lines[0].split()[2]), 15)
                crashed = start("import os,signal; os.kill(os.getpid(),signal.SIGKILL)")
                crashed.communicate(timeout=5)
                self.assertEqual(crashed.returncode, -signal.SIGKILL)
                after = start("print('released')")
                out, err = after.communicate(timeout=5)
                self.assertEqual(after.returncode, 0, err)
                self.assertEqual(out.strip(), "released")
            finally:
                for process in processes:
                    if process.poll() is None:
                        process.kill()
                    process.communicate()


if __name__ == "__main__":
    unittest.main()
