"""first_touch_candidates.classify keeps the same exclusions as workers/first-touch/logic.ts."""
import importlib.util, pathlib, unittest

HERE = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("first_touch_candidates", HERE / "scripts" / "first_touch_candidates.py")
ftc = importlib.util.module_from_spec(spec); spec.loader.exec_module(ftc)


def row(host):
    return {"cloudSiteHostname": host, "status": "active", "licenseType": "EVALUATION",
            "maintenanceStartDate": "2026-11-22",
            "contactDetails": {"technicalContact": {"email": f"admin@{host}", "name": "Alex Doe"}}}


class Exclusions(unittest.TestCase):
    # Owner, 2026-12-08: a customer's dev, test or sandbox site gets the welcome too.
    def test_customer_sandbox_staging_and_test_sites_are_reachable(self):
        for h in ("example-sandbox2", "example-staging", "example-test", "example-qa", "stg-example"):
            self.assertEqual(ftc.classify(row(f"{h}.atlassian.net"), "full", set())["exclude"], [], h)

    def test_bug_bounty_hosts_are_skipped(self):
        for h in ("example-bugbounty", "example-bug-bounty-1", "example-bugcrowd", "example-hackerone"):
            self.assertEqual(ftc.classify(row(f"{h}.atlassian.net"), "lite", set())["exclude"], ["bug-bounty host"], h)

    def test_internal_sites_are_skipped(self):
        self.assertIn("internal host", ftc.classify(row("zenuml-demo.atlassian.net"), "lite", set())["exclude"])


if __name__ == "__main__":
    unittest.main()
