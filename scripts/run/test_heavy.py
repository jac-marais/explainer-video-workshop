"""Verify serialization, queue order, CPU limits, thread defaults and crash release with short local commands."""
import contextlib
import fcntl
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


def isolated_environment(**settings):
    """The test runner's environment without heavy's settings, which a wrapped test run would otherwise leak in."""
    environment = {key: value for key, value in os.environ.items() if not key.startswith("HEAVY_")}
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


class QueueTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.lock = self.root / "test.lock"
        self.queue = self.root / "test.lock.queue"
        self.finished = self.root / "finished"
        self.tool = runpy.run_path(str(HEAVY))

    def start(self, *arguments, **settings):
        process = subprocess.Popen(
            [sys.executable, str(HEAVY), *arguments], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            env=isolated_environment(HEAVY_COMPUTE_LOCK=str(self.lock), **settings),
        )

        def stop():
            if process.poll() is None:
                process.kill()
            process.communicate()
        self.addCleanup(stop)
        return process

    def run_heavy(self, *arguments, **settings):
        process = self.start(*arguments, **settings)
        out, err = process.communicate(timeout=20)
        return process.returncode, out, err

    def status(self):
        code, out, err = self.run_heavy("--status")
        self.assertEqual(code, 0, err)
        return json.loads(out)

    def waiting_labels(self):
        return [ticket["label"] for ticket in self.status()["waiting"]]

    def wait_until(self, condition):
        deadline = time.monotonic() + 20
        while not condition():
            self.assertLess(time.monotonic(), deadline, "the condition did not come true")
            time.sleep(0.02)

    def start_waiter(self, label, *arguments, **settings):
        """Queue a command that appends its label to the finished file."""
        record = f"import sys; open({str(self.finished)!r}, 'a').write({label!r} + '\\n')"
        process = self.start("--label", label, *arguments, sys.executable, "-c", record, **settings)
        self.wait_until(lambda: label in self.waiting_labels())
        return process

    def assert_finish_order(self, processes, labels):
        for process in processes:
            _, err = process.communicate(timeout=20)
            self.assertEqual(process.returncode, 0, err)
        self.assertEqual(self.finished.read_text().split(), labels)

    @contextlib.contextmanager
    def raw_flock(self):
        """Hold the lock the way a program that does not use heavy would."""
        with self.lock.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    @contextlib.contextmanager
    def heavy_holder(self):
        holder = subprocess.Popen(
            [sys.executable, str(HEAVY), "--label", "holder", sys.executable, "-c", "input()"], stdin=subprocess.PIPE,
            text=True, env=isolated_environment(HEAVY_COMPUTE_LOCK=str(self.lock)),
        )
        try:
            self.wait_until(lambda: self.status()["holder"])
            yield holder
        finally:
            holder.communicate("\n", timeout=20)

    @contextlib.contextmanager
    def live_ticket(self, weight, waited_seconds=0):
        """Queue a ticket for this test process, which counts as live while its file stays open."""
        ticket = {"pid": os.getpid(), "label": "test", "weight": weight,
                  "enqueued_at": time.monotonic() - waited_seconds}
        path, file = self.tool["write_locked_record"](self.queue, ticket)
        with file:
            yield path

    def test_heavier_waiters_run_first_behind_either_kind_of_holder(self):
        for hold in (self.raw_flock, self.heavy_holder):
            with self.subTest(holder=hold.__name__):
                self.finished.unlink(missing_ok=True)
                with hold():
                    waiters = [self.start_waiter("low", "--priority", "low"), self.start_waiter("normal"),
                               self.start_waiter("high", HEAVY_PRIORITY="high")]
                    self.assertEqual(self.waiting_labels(), ["high", "normal", "low"])
                    self.assertFalse(self.finished.exists())
                self.assert_finish_order(waiters, ["high", "normal", "low"])
                self.assertEqual(self.waiting_labels(), [])

    def test_equal_weights_run_in_arrival_order(self):
        with self.raw_flock():
            waiters = [self.start_waiter(label) for label in ("first", "second", "third")]
        self.assert_finish_order(waiters, ["first", "second", "third"])

    def test_waiting_time_raises_effective_priority(self):
        def ticket(weight, enqueued_at, pid=1):
            return {"weight": weight, "enqueued_at": enqueued_at, "pid": pid}
        order, score = self.tool["queue_order"], self.tool["effective_priority"]
        self.assertAlmostEqual(score(ticket(10, 1000), 1000), 10)
        self.assertAlmostEqual(score(ticket(10, 1000), 1000 + 80 * 60), 50)
        low = ticket(10, 1000)
        self.assertLess(order(ticket(50, 1000 + 79 * 60)), order(low))
        self.assertLess(order(low), order(ticket(50, 1000 + 81 * 60)))
        self.assertLess(order(ticket(100, 1000 + 99 * 60)), order(ticket(50, 1000)))
        self.assertLess(order(ticket(50, 1000, pid=1)), order(ticket(50, 1000, pid=2)))

    def test_only_an_outranking_ticket_holds_back_a_command_on_a_free_lock(self):
        with self.live_ticket(weight=10):
            code, out, err = self.run_heavy(sys.executable, "-c", "print('ran')")
            self.assertEqual((code, out.strip()), (0, "ran"), err)
        with self.live_ticket(weight=10, waited_seconds=2 * 60 * 60):
            waiter = self.start_waiter("normal")
            time.sleep(1.2)
            self.assertFalse(self.finished.exists())
        self.assert_finish_order([waiter], ["normal"])

    def test_dead_waiters_and_reused_process_ids_lose_their_place(self):
        with self.raw_flock():
            killed = self.start_waiter("killed", "--priority", "urgent")
            low = self.start_waiter("low", "--priority", "low")
            killed.kill()
            killed.wait(timeout=20)
            with self.live_ticket(weight=200) as reused_id_ticket:
                pass
            truncated_ticket = self.queue / "1-1.json"
            truncated_ticket.touch()
            self.assertEqual(self.waiting_labels(), ["low"])
            self.assertFalse(reused_id_ticket.exists())
            self.assertFalse(truncated_ticket.exists())
            self.assertEqual(len(list(self.queue.iterdir())), 1)
        self.assert_finish_order([low], ["low"])

    @unittest.skipUnless(sys.platform == "linux", "only Linux reports a suspended process in /proc")
    def test_suspended_waiter_is_passed_over_until_it_resumes(self):
        with self.raw_flock():
            high = self.start_waiter("high", "--priority", "high")
            low = self.start_waiter("low", "--priority", "low")
            high.send_signal(signal.SIGSTOP)
            self.wait_until(lambda: self.waiting_labels() == ["low"])
        low.wait(timeout=20)
        high.send_signal(signal.SIGCONT)
        self.assert_finish_order([low, high], ["low", "high"])

    def test_signalled_waiter_removes_its_ticket_and_dies_by_that_signal(self):
        with self.raw_flock():
            for signal_number in (signal.SIGTERM, signal.SIGINT):
                with self.subTest(signal=signal_number.name):
                    waiter = self.start_waiter("waiter")
                    self.assertEqual(len(list(self.queue.iterdir())), 1)
                    waiter.send_signal(signal_number)
                    waiter.communicate(timeout=20)
                    self.assertEqual(waiter.returncode, -signal_number)
                    self.assertEqual(list(self.queue.iterdir()), [])
        self.assertFalse(self.finished.exists())

    def test_status_describes_the_holder_and_the_waiters(self):
        self.assertEqual(self.status(), {"lock": str(self.lock), "held": False, "holder": None, "waiting": []})
        with self.heavy_holder() as holder:
            waiter = self.start_waiter("waiter", "--weight", "72.5")
            report = self.status()
            self.assertTrue(report["held"])
            self.assertEqual([report["holder"][key] for key in ("pid", "label", "weight")], [holder.pid, "holder", 50])
            self.assertGreaterEqual(report["holder"]["running_seconds"], 0)
            [ticket] = report["waiting"]
            self.assertEqual([ticket[key] for key in ("pid", "label", "weight")], [waiter.pid, "waiter", 72.5])
            self.assertGreaterEqual(ticket["effective_priority"], 72.5)
            self.assertGreaterEqual(ticket["waited_seconds"], 0)
        self.assert_finish_order([waiter], ["waiter"])
        with self.raw_flock():
            report = self.status()
            self.assertEqual((report["held"], report["holder"]), (True, None))

    def test_has_higher_waiter_compares_weights_without_waiting_time(self):
        self.assertEqual(self.run_heavy("--has-higher-waiter")[0], 1)
        with self.live_ticket(weight=50, waited_seconds=10 * 60 * 60):
            self.assertEqual(self.run_heavy("--has-higher-waiter")[0], 1)
            self.assertEqual(self.run_heavy("--has-higher-waiter", "--priority", "low")[0], 0)
            self.assertEqual(self.run_heavy("--has-higher-waiter", "--weight", "49.9")[0], 0)
            self.assertEqual(self.run_heavy("--has-higher-waiter", "--weight", "50.1")[0], 1)

    def test_running_command_compares_waiters_with_its_own_weight_and_can_nest(self):
        """The nested calls also show that a queued heavier waiter does not hold back a call that has the lock."""
        nested = (
            "import subprocess, sys; input(); "
            f"print(subprocess.run([sys.executable, {str(HEAVY)!r}, '--has-higher-waiter']).returncode, flush=True); "
            f"subprocess.run([sys.executable, {str(HEAVY)!r}, sys.executable, '-c', 'print(\"nested\")'], check=True)"
        )
        for priority, expected in (("low", "0"), ("high", "1")):
            with self.subTest(priority=priority):
                self.finished.unlink(missing_ok=True)
                batch = subprocess.Popen(
                    [sys.executable, str(HEAVY), "--priority", priority, sys.executable, "-c", nested],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                    env=isolated_environment(HEAVY_COMPUTE_LOCK=str(self.lock)),
                )
                try:
                    self.wait_until(lambda: self.status()["holder"])
                    waiter = self.start_waiter("normal")
                finally:
                    out, _ = batch.communicate("\n", timeout=20)
                self.assertEqual(out.split(), [expected, "nested"])
                self.assert_finish_order([waiter], ["normal"])

    def test_weight_sources_and_invalid_values(self):
        probe = (sys.executable, "-c", "import os; print(os.environ['HEAVY_WEIGHT'])")
        for flags, settings, expected in (
            ((), {}, 50), ((), {"HEAVY_PRIORITY": "urgent"}, 200),
            ((), {"HEAVY_PRIORITY": "urgent", "HEAVY_WEIGHT": "7.5"}, 7.5),
            (("--priority", "low"), {"HEAVY_WEIGHT": "7.5"}, 10),
            (("--priority", "low", "--weight", "120"), {}, 120),
        ):
            with self.subTest(flags=flags, settings=settings):
                code, out, err = self.run_heavy(*flags, *probe, **settings)
                self.assertEqual((code, err), (0, ""))
                self.assertEqual(float(out), expected)
        self.lock.unlink()
        for flags, settings in (
            (("--priority", "top"), {}), ((), {"HEAVY_PRIORITY": "top"}), ((), {"HEAVY_WEIGHT": "-1"}),
            *((("--weight", weight), {}) for weight in ("0", "nan", "inf", "many", "")),
        ):
            with self.subTest(flags=flags, settings=settings):
                code, out, err = self.run_heavy(*flags, *probe, **settings)
                self.assertEqual((code, out), (2, ""))
                self.assertIn("=".join(flags or next(iter(settings.items()))), err)
                self.assertFalse(self.lock.exists())

    def test_command_arguments_are_passed_on_unread(self):
        probe = (sys.executable, "-c", "import sys; print(sys.argv[1:])", "--priority", "top", "--", "--status")
        for prefix in ((), ("--",), ("--label", "probe"), ("--priority", "high", "--")):
            with self.subTest(prefix=prefix):
                code, out, err = self.run_heavy(*prefix, *probe)
                self.assertEqual((code, out.strip()), (0, "['--priority', 'top', '--', '--status']"), err)
        for arguments in ((), ("--",), ("--status", "true"), ("--status", "--has-higher-waiter")):
            with self.subTest(arguments=arguments):
                self.assertEqual(self.run_heavy(*arguments)[0], 2)

    def test_mixed_callers_never_overlap(self):
        busy = self.root / "busy"
        # Exclusive creation fails when another command is still inside.
        exclusive = f"import os, time; open({str(busy)!r}, 'x').close(); time.sleep(0.02); os.unlink({str(busy)!r})"
        raw = f"import fcntl; lock = open({str(self.lock)!r}, 'a'); fcntl.flock(lock, fcntl.LOCK_EX); {exclusive}"
        with self.raw_flock():
            waiters = [self.start("--priority", priority, sys.executable, "-c", exclusive)
                       for priority in ("low", "normal", "high", "urgent")]
            waiters += [subprocess.Popen([sys.executable, "-c", raw], stderr=subprocess.PIPE, text=True)
                        for _ in range(4)]
            killed = self.start("--priority", "urgent", sys.executable, "-c", exclusive)
            self.wait_until(lambda: len(self.waiting_labels()) == 5)
            killed.kill()
        for waiter in waiters:
            _, err = waiter.communicate(timeout=20)
            self.assertEqual(waiter.returncode, 0, err)


if __name__ == "__main__":
    unittest.main()
