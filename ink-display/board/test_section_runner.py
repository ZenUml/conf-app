import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

BOARD = Path(__file__).resolve().parent

# One process that reads the "mixpanel" section with a fake source making CALLS budgeted calls.
CHILD = """
import sys, time
from pathlib import Path
import section_runner
from sources import mpapi

out, calls, hold = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])

def fetch():
    for _ in range(calls):
        mpapi._spend()
    (out / "started").touch()
    while hold.exists():
        time.sleep(0.02)
    return {"used": calls}

print(section_runner.run_section("mixpanel", out=out, fetch=fetch))
"""


# Two AWS reads with a fake AWS command that only answers Cost Explorer; prints the billed requests sent.
COST_CHILD = """
import sys
from pathlib import Path
import section_runner
from sources import aws

sent = []
aws.run = lambda *args: sent.append(args) or {}
aws.fetch = lambda runner, home: runner("ce", "get-cost-and-usage")
for _ in range(2):
    print(section_runner.run_section("aws", out=Path(sys.argv[1]), cost_explorer=True))
    (Path(sys.argv[1]) / "cache/aws.json").unlink(missing_ok=True)
print(len(sent))
"""


# A read that Mixpanel refuses; the message carries text that must not reach the run log.
REFUSED_CHILD = """
import sys
from pathlib import Path
import section_runner
from sources import mpapi

def fetch():
    raise mpapi.MixpanelUnavailable("Mixpanel HTTP 429: response text", status=429)

print(section_runner.run_section("diagramly", out=Path(sys.argv[1]), fetch=fetch))
"""


class RunSectionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name)
        self.hold = self.out / "hold"

    def child(self, calls):
        return subprocess.Popen([sys.executable, "-c", CHILD, str(self.out), str(calls), str(self.hold)],
                                cwd=BOARD, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def finish(self, process):
        stdout, stderr = process.communicate(timeout=30)
        self.assertEqual(process.returncode, 0, stderr)
        return stdout.strip().splitlines()[-1]

    def spent(self):
        return len(json.loads((self.out / "mixpanel-state.json").read_text())["calls"])

    def test_a_second_process_is_busy_and_the_shared_call_budget_holds(self):
        self.hold.touch()
        first = self.child(15)
        deadline = time.time() + 20
        while not (self.out / "started").exists():
            self.assertLess(time.time(), deadline, "the first process never read its source")
            time.sleep(0.02)
        second = self.child(15)
        self.assertEqual(self.finish(second), "busy")
        self.hold.unlink()
        self.assertEqual(self.finish(first), "ok")
        self.assertEqual(self.spent(), 15)

    def test_the_budget_of_an_earlier_process_counts(self):
        self.assertEqual(self.finish(self.child(15)), "ok")
        (self.out / "cache/mixpanel.json").unlink()  # make the section due again
        self.assertTrue(self.finish(self.child(15)).startswith("failed:"))
        self.assertEqual(self.spent(), 20)

    def test_a_section_that_is_not_due_is_not_read(self):
        self.assertEqual(self.finish(self.child(1)), "ok")
        self.assertEqual(self.finish(self.child(1)), "not_due")
        self.assertEqual(self.spent(), 1)

    def test_a_failed_section_waits(self):
        self.assertTrue(self.finish(self.child(30)).startswith("failed:"))
        self.assertEqual(self.finish(self.child(1)), "paused")  # a failed Mixpanel call pauses the group

    def test_a_mixpanel_refusal_records_its_status_and_no_error_text(self):
        done = subprocess.run([sys.executable, "-c", REFUSED_CHILD, str(self.out)], cwd=BOARD, capture_output=True,
                              text=True, timeout=30)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.split(), ["failed:MixpanelUnavailable:429"])

    def test_cost_explorer_is_asked_once_in_six_hours(self):
        done = subprocess.run([sys.executable, "-c", COST_CHILD, str(self.out)], cwd=BOARD, capture_output=True,
                              text=True, timeout=30)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.split(), ["ok", "failed:SubprocessError", "1"])


if __name__ == "__main__":
    unittest.main()
