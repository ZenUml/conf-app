import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from user_cohort import in_cohort, user_sample_bucket  # noqa: E402

VECTORS = pathlib.Path(__file__).resolve().parents[4] / "tests/unit/fixtures/user-cohort-vectors.json"


class UserCohortTest(unittest.TestCase):
    def test_matches_browser_golden_vectors(self):
        vectors = json.loads(VECTORS.read_text())
        self.assertGreater(len(vectors), 40)
        for v in vectors:
            self.assertEqual(user_sample_bucket(v["id"]), v["bucket"], v["id"])
            if v["id"]:
                self.assertEqual(in_cohort(v["id"], 0.1), v["in_10pct"], v["id"])

    def test_no_id_is_not_a_cohort_member(self):
        self.assertFalse(in_cohort(None))
        self.assertFalse(in_cohort(""))


if __name__ == "__main__":
    unittest.main()
