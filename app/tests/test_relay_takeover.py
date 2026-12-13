import importlib.util
import base64
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest


RELAY = Path(__file__).resolve().parents[1] / "cloudpc-relay.py"
SPEC = importlib.util.spec_from_file_location("relay", RELAY)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

OLD_RELAY = """
import importlib.util, signal, sys, time

spec = importlib.util.spec_from_file_location("relay", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class OldRelay(module.Relay):
    def emit(self, packet):
        pass

    def exchange(self, request, interim=None):
        if request["op"] == "replace":
            time.sleep(60)  # Old terminal's blocked notification prevents the reply.
        return super().exchange(request, interim)

signal.signal(signal.SIGTERM, signal.SIG_IGN)
relay = OldRelay(sys.argv[2])
relay.start({"machine": sys.argv[3]})
if sys.argv[4] == "offline":
    relay.stop.set()
print("ready", flush=True)
signal.pause()
"""


@unittest.skipUnless(sys.platform == "linux" and hasattr(os, "pidfd_open"), "requires Linux pidfds")
class RelayTakeoverTests(unittest.TestCase):
    def start_fixture(self, machine, offline=False):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        previous = subprocess.Popen(
            [sys.executable, "-c", OLD_RELAY, str(RELAY), folder.name, machine, "offline" if offline else "connected"],
            stdout=subprocess.PIPE, text=True,
        )

        def stop_fixture():
            if previous.poll() is None:
                previous.kill()
            previous.wait(timeout=5)
            previous.stdout.close()

        self.addCleanup(stop_fixture)
        self.assertEqual(previous.stdout.readline().strip(), "ready")
        replacement = MODULE.Relay(folder.name)
        replacement.emit = lambda packet: None
        self.addCleanup(replacement.close)
        return previous, replacement

    def test_a_stuck_relay_from_the_same_machine_is_replaced(self):
        previous, replacement = self.start_fixture("previous-local-machine")
        replacement.start({"machine": "current-device-key", "legacyMachine": "previous-local-machine"})
        self.assertLess(previous.wait(timeout=5), 0)
        with socket.socket(socket.AF_UNIX) as probe:
            probe.settimeout(1)
            probe.connect(str(replacement.path))
            status = replacement.relay_request(probe, "status")
        self.assertTrue(status["connected"])
        self.assertEqual(status["pc"]["machine"], "current-device-key")

    def test_a_stuck_relay_from_another_machine_is_left_running(self):
        previous, replacement = self.start_fixture("unrelated-machine")
        with self.assertRaisesRegex(RuntimeError, "旧的兼容连接未能结束"):
            replacement.start({"machine": "current-device-key", "legacyMachine": "previous-local-machine"})
        self.assertIsNone(previous.poll())

    def test_a_stuck_relay_with_the_current_pairing_needs_no_legacy_machine(self):
        previous, replacement = self.start_fixture("current-device-key", offline=True)
        replacement.start({"machine": "current-device-key"})
        self.assertLess(previous.wait(timeout=5), 0)
        self.assertEqual(replacement.pc["machine"], "current-device-key")

    def test_an_unrelated_relay_is_not_killed_without_a_legacy_machine(self):
        previous, replacement = self.start_fixture("unrelated-machine")
        with self.assertRaisesRegex(RuntimeError, "旧的兼容连接未能结束"):
            replacement.start({"machine": "current-device-key"})
        self.assertIsNone(previous.poll())


RUN_RELAY = r'''
import importlib.util, os, signal, sys
spec = importlib.util.spec_from_file_location("relay", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
relay = module.Relay(sys.argv[2])
if sys.argv[3] == "signal-during-stop":
    notify = relay.stop._cond.notify_all
    interrupted = False
    def interrupt_cleanup():
        global interrupted
        if not interrupted:
            interrupted = True
            os.kill(os.getpid(), signal.SIGTERM)
        notify()
    relay.stop._cond.notify_all = interrupt_cleanup
elif sys.argv[3] in ("blocked-output", "output-timeout"):
    if sys.argv[3] == "output-timeout":
        module.OUTPUT_TIMEOUT = 0.2
    start = relay.start
    def fill_output(hello):
        start(hello)
        relay.emit({"t": "test-output", "data": "x" * (2 * 1024 * 1024)})
    relay.start = fill_output
relay.run()
'''


@unittest.skipUnless(sys.platform in ("linux", "darwin"), "requires Unix relay processes")
class RelayShutdownTests(unittest.TestCase):
    def launch(self, mode):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        process = subprocess.Popen(
            [sys.executable, "-c", RUN_RELAY, str(RELAY), folder.name, mode],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )

        def cleanup():
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=5)

        self.addCleanup(cleanup)
        hello = base64.b64encode(json.dumps({"t": "hello", "machine": "device"}).encode()).decode()
        packet = {"t": "data", "id": "hello", "n": 0, "data": hello, "end": True}
        return process, Path(folder.name), b"CPCMCP1:" + json.dumps(packet).encode() + b"\n"

    def test_sigterm_during_event_cleanup_does_not_reenter_its_lock(self):
        process, directory, hello = self.launch("signal-during-stop")
        output, error = process.communicate(hello, timeout=3)
        self.assertEqual(process.returncode, 0, error.decode())
        self.assertIn(b"CPCMCP1:", output)
        self.assertFalse((directory / "link.sock").exists())

    def test_sigterm_releases_a_relay_whose_stdout_is_not_being_read(self):
        process, directory, hello = self.launch("blocked-output")
        process.stdin.write(hello)
        process.stdin.flush()
        deadline = time.monotonic() + 3
        while not (directory / "link.sock").exists():
            self.assertLess(time.monotonic(), deadline, "relay did not start")
            time.sleep(0.01)
        time.sleep(0.1)
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(timeout=3), 0)
        self.assertFalse((directory / "link.sock").exists())

    def test_blocked_output_expires_and_releases_the_socket_without_a_signal(self):
        process, directory, hello = self.launch("output-timeout")
        process.stdin.write(hello)
        process.stdin.flush()
        self.assertEqual(process.wait(timeout=3), 0)
        self.assertFalse((directory / "link.sock").exists())
