"""Verify serialization, priority, CPU share, thread defaults and crash release with short local commands."""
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
HEAVY_SETTINGS = ("HEAVY_COMPUTE_LOCK", "HEAVY_COMPUTE_LOCK_HELD", "HEAVY_CPU_AFFINITY", "HEAVY_CPU_COUNT")


def isolated_environment(**settings):
    """The test runner's environment without heavy's settings, which a wrapped test run would otherwise leak in."""
    environment = {key: value for key, value in os.environ.items() if key not in HEAVY_SETTINGS}
    return {**environment, **settings}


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
                start_new_session=True, env=isolated_environment(),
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
        main = runpy.run_path(str(HEAVY))["main"]
        execute = Mock(return_value=0)
        held = str(Path.home() / ".cache" / "heavy-compute.lock")
        with patch.dict(os.environ, isolated_environment(HEAVY_COMPUTE_LOCK_HELD=held), clear=True), \
                patch.object(sys, "argv", ["heavy", "example"]), patch.object(os, "nice") as nice, \
                patch.dict(main.__globals__, {"execute": execute}):
            self.assertEqual(main(), 0)
        nice.assert_not_called()
        execute.assert_called_once_with(["example"])

    def test_cpu_share_and_overrides(self):
        target_cpus = runpy.run_path(str(HEAVY))["target_cpus"]
        with patch.dict(os.environ, isolated_environment(), clear=True):
            self.assertEqual(target_cpus(range(24)), list(range(8)))
            self.assertEqual(target_cpus(range(8)), [0, 1, 2, 3])
            self.assertEqual(target_cpus(range(2)), [0, 1])
        with patch.dict(os.environ, isolated_environment(HEAVY_CPU_COUNT="4"), clear=True):
            self.assertEqual(target_cpus(range(24)), [0, 1, 2, 3])
        with patch.dict(os.environ, isolated_environment(HEAVY_CPU_AFFINITY="2-5,10"), clear=True):
            self.assertEqual(target_cpus(range(12)), [2, 3, 4, 5, 10])
        for setting in ({"HEAVY_CPU_AFFINITY": "x"}, {"HEAVY_CPU_AFFINITY": "5-2"}, {"HEAVY_CPU_AFFINITY": "1,"},
                        {"HEAVY_CPU_AFFINITY": "64"}, {"HEAVY_CPU_COUNT": "0"}, {"HEAVY_CPU_COUNT": "two"}):
            with self.subTest(setting=setting), patch.dict(os.environ, isolated_environment(**setting), clear=True):
                self.assertRaises(ValueError, target_cpus, range(12))

    @unittest.skipUnless(hasattr(os, "sched_setaffinity"), "the OS has no CPU affinity")
    def test_invalid_cpu_setting_stops_before_the_lock(self):
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [sys.executable, "-c", BOOT, directory, str(HEAVY), sys.executable, "-c", "print('ran')"],
                env=isolated_environment(HEAVY_CPU_AFFINITY="x"), capture_output=True, text=True, timeout=5,
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("HEAVY_CPU_AFFINITY=x", result.stderr)
            self.assertNotIn("ran", result.stdout)
            self.assertFalse((Path(directory) / ".cache" / "heavy-compute.lock").exists())

    def test_lock_override_thread_defaults_and_caller_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            custom_lock = str(Path(directory) / "custom.lock")
            environment = isolated_environment(HEAVY_COMPUTE_LOCK=custom_lock, HEAVY_CPU_COUNT="2", OMP_NUM_THREADS="2")
            for key in ("FFMPEG_THREADS", "BLENDER_THREADS"):
                environment.pop(key, None)
            probe = (
                "import json, os; "
                "cpus = sorted(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else None; "
                "print(json.dumps({'omp': os.environ.get('OMP_NUM_THREADS'), "
                "'ffmpeg': os.environ.get('FFMPEG_THREADS'), "
                "'blender': os.environ.get('BLENDER_THREADS'), "
                "'lock': os.environ.get('HEAVY_COMPUTE_LOCK_HELD'), "
                "'cpus': cpus}))"
            )
            result = subprocess.run(
                [sys.executable, "-c", BOOT, directory, str(HEAVY), sys.executable, "-c", probe],
                env=environment, capture_output=True, text=True, timeout=5, check=True,
            )
            data = json.loads(result.stdout)
            self.assertEqual(data["omp"], "2")
            self.assertEqual(data["ffmpeg"], "4")
            self.assertEqual(data["blender"], "4")
            self.assertEqual(data["lock"], custom_lock)
            self.assertTrue(Path(custom_lock).exists())
            self.assertFalse((Path(directory) / ".cache" / "heavy-compute.lock").exists())
            if data["cpus"] is not None:
                self.assertLessEqual(len(data["cpus"]), 2)

    def test_concurrent_commands_and_crash_release(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            processes = []
            def start(code):
                process = subprocess.Popen(
                    [sys.executable, "-c", BOOT, str(root), str(HEAVY), sys.executable, "-c", code],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=isolated_environment(),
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
