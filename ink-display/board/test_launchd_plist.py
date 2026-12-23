import plistlib
import unittest
from pathlib import Path

PLIST = Path(__file__).parent / "launchd" / "com.pengxiao.remarkable-board.plist"


class LaunchdPlistTest(unittest.TestCase):
    def test_the_board_is_not_a_resource_limited_job(self):
        # Without ProcessType launchd throttles the job's CPU and I/O (man launchd.plist), and its CLI children inherit
        # that. On a busy Mac four Forge CLIs then took 46 s to start (normally 1 s) and hit the 60 s read limit.
        self.assertEqual(plistlib.loads(PLIST.read_bytes()).get("ProcessType"), "Interactive")


if __name__ == "__main__":
    unittest.main()
