import datetime as dt
import os
import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "mixpanel", "scripts"))

import mp_export  # noqa: E402
import team_share_outcome as outcome_script  # noqa: E402
from export_fake import FakeExport, row  # noqa: E402

NOW = dt.datetime(2026, 12, 28, 3, 0, tzinfo=dt.timezone.utc)


def e(event, site, user, stamp, n=""):
    return row(event, user, stamp, f"{event}-{site}-{user}-{stamp}{n}", client_domain=site)


def shown(site, stamp="2026-11-28 01:00", user="owner"):
    return e("team_share_prompt_shown", site, user, stamp)


def saved(site, stamp, user="mate", event="macro_save_succeeded"):
    return e(event, site, user, stamp)


class Outcome(unittest.TestCase):
    def outcome(self, rows):
        with patch.object(mp_export, "export_rows", FakeExport(rows)), \
                patch.object(outcome_script, "internal_markers", lambda: ["whimet"]):
            return outcome_script.outcome("2026-11-28", 30, now=NOW)

    def test_closed_open_copied_and_second_saver(self):
        copied = e("team_share_copied", "one", "owner", "2026-11-28 01:01")
        result = self.outcome([
            shown("one"), shown("one"), copied, saved("one", "2026-12-20 01:00"),
            shown("two"), saved("two", "2026-11-29 01:00", user="owner"),
            saved("two", "2026-11-29 02:00", user="unknown_user_account_id"),
            saved("two", "2026-11-27 23:00"), saved("two", "2026-12-28 02:00"),
            shown("three", "2026-12-10 01:00"), saved("three", "2026-12-11 01:00", event="macro_create_succeeded"),
            shown("four", "2026-12-10 01:00"),
            shown("x-whimet", "2026-11-28 01:00"), shown("unknown_domain"),
            saved("no-prompt", "2026-12-01 01:00"),
        ])
        self.assertEqual(result["groups"], {
            "copied": {"closed": 1, "second": 1, "open": 0, "open_second": 0},
            "not copied": {"closed": 1, "second": 0, "open": 2, "open_second": 1}})
        self.assertEqual(result["first_prompt_days"], ("2026-11-28", "2026-12-10"))
        self.assertEqual(result["read_days"], ("2026-11-28", "2026-12-28"))

    def test_no_site_name_is_printed(self):
        out = StringIO()
        with patch.object(mp_export, "export_rows", FakeExport([shown("secretsite")])), \
                patch.object(outcome_script, "internal_markers", lambda: []), redirect_stdout(out), \
                patch.object(sys, "argv", ["team_share_outcome.py"]):
            outcome_script.main()
        self.assertNotIn("secretsite", out.getvalue())
        self.assertIn("sites with a first prompt: 1", out.getvalue())


if __name__ == "__main__":
    unittest.main()
