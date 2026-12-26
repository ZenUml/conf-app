import json
import subprocess
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from sources import gcp

NOW = datetime.fromisoformat("2026-11-06T21:40:00+11:00")


def instance(name, status, machine, start, stop, model="STANDARD", disks=(100,)):
    return {"name": name, "status": status, "machineType": f"https://x/zones/us-central1-a/machineTypes/{machine}",
            "lastStartTimestamp": start, "lastStopTimestamp": stop, "scheduling": {"provisioningModel": model},
            "disks": [{"diskSizeGb": str(d)} for d in disks]}


INSTANCES = [
    instance("diagramly-e2e-dev", "TERMINATED", "c4d-highcpu-8", "2026-11-05T17:54:27-08:00", "2026-11-05T18:43:37-08:00"),
    instance("diagramly-ci-c4n48-central", "TERMINATED", "c4n-standard-48", "2026-11-06T00:11:00-08:00",
             "2026-11-06T02:29:00-08:00", "SPOT", (300, 200)),
    instance("diagramly-up-box", "RUNNING", "c4d-highcpu-8", "2026-11-05T14:00:00-08:00", None),
    instance("other", "TERMINATED", "n2-standard-2", None, None),
]


def bq_rows(**days):
    return json.dumps([{"day": d, "invoice_month": d[:4] + d[5:7], "cost": str(c)} for d, c in days.items()])


READ_AT = "2026-11-03T14:08:42+11:00"


class GcpTest(unittest.TestCase):
    def cost_file(self, content):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "gcp_cost.json"
        if content is not None:
            path.write_text(json.dumps(content))
        return path

    def fetch(self, rows=None, credit=None, applied="0"):
        rows = rows or json.dumps([])
        credit = {"credit_left": 1768.06, "credit_total": 2000, "read_at": READ_AT} if credit is None else credit
        self.queries = []
        def bq(sql):
            self.queries.append(sql)
            return json.dumps([{"applied": applied}]) if "PROMOTION" in sql else rows
        return gcp.fetch(gcloud=lambda: json.dumps(INSTANCES), bq=bq,
                         cost_file=self.cost_file(credit), now=NOW,
                         price_file=self.cost_file({"checked_at": NOW.isoformat(), "rates": {
                             "us-central1/c4d-highcpu-8/STANDARD": 0.31406167,
                             "us-central1/c4n-standard-48/SPOT": 1.44228}}))

    def test_servers_up_first_then_latest_stop(self):
        servers = self.fetch()["servers"]
        self.assertEqual([s["name"] for s in servers], ["up-box", "ci-c4n48-central", "e2e-dev", "other"])
        self.assertEqual(servers[0], {"name": "up-box", "machine": "c4d-highcpu-8", "disk": "100 GB",
                                      "status": "up 12h", "rate": "0.3141", "up": True})
        self.assertEqual(servers[1]["status"], "off 11m, spot")
        self.assertEqual(servers[1]["disk"], "500 GB")
        self.assertEqual(servers[1]["rate"], "1.4423")
        self.assertEqual(servers[3]["rate"], "--")
        self.assertEqual(servers[3]["status"], "off")

    def test_servers_capped_at_five(self):
        many = [instance(f"diagramly-s{i}", "TERMINATED", "c4d-highcpu-8", None, f"2026-11-0{i + 1}T00:00:00Z") for i in range(8)]
        self.assertEqual(len(gcp.servers(json.dumps(many), NOW)), 5)

    def test_spend_and_daily(self):
        rows = bq_rows(**{"2026-11-06": 21.4, "2026-11-05": 44.2, "2026-11-01": 114.7, "2026-10-30": 0.01})
        data = self.fetch(rows)
        self.assertEqual((data["today"], data["yesterday"], data["month_label"]), ("$21", "$44", "NOV"))
        self.assertEqual(data["month"], "$180")
        self.assertEqual(len(data["daily"]), 14)
        self.assertEqual(data["daily"][-1], {"day": "6", "cost": 21.4})
        self.assertEqual(data["daily"][0]["day"], "24")
        self.assertEqual(data["daily"][2], {"day": "26", "cost": None})

    def test_missing_prices_and_billing_are_unknown_not_zero(self):
        data = gcp.fetch(gcloud=lambda: json.dumps(INSTANCES), bq=lambda s: "[]",
                         cost_file=Path("/nonexistent/x.json"), price_file=Path("/nonexistent/p.json"), now=NOW)
        self.assertEqual(data["daily"], [])
        self.assertEqual((data["today"], data["month"]), ("--", "--"))
        self.assertTrue(all(s["rate"] == "--" for s in data["servers"]))

    def test_credit_formats(self):
        data = self.fetch(credit={"credit_left": 1772.4, "credit_total": 2000, "read_at": READ_AT})
        self.assertEqual((data["credit"], data["credit_total"]), ("$1,772", "$2K"))
        missing = gcp.fetch(gcloud=lambda: "[]", bq=lambda s: "[]", cost_file=Path("/nonexistent/x.json"), now=NOW)
        self.assertEqual((missing["credit"], missing["credit_total"]), ("--", "--"))

    def test_credit_left_is_the_console_figure_less_credits_exported_after_the_read(self):
        data = self.fetch(credit={"credit_left": 1500, "credit_total": 2000, "read_at": READ_AT}, applied="-120")
        self.assertEqual((data["credit"], data["credit_label"]), ("$1,380", "EST CREDIT LEFT"))
        sql = next(q for q in self.queries if "PROMOTION" in q)
        self.assertIn("export_time > TIMESTAMP '2026-11-03 03:08:42+00:00'", sql)
        self.assertIn("credit 03 Nov 14:08 less applied", data["footer"])

    def test_undated_console_figure_is_unknown_not_shown_as_current(self):
        data = self.fetch(credit={"credit_left": 1500, "credit_total": 2000})
        self.assertEqual((data["credit"], data["credit_label"]), ("--", "EST CREDIT STALE"))

    def test_more_credits_applied_than_the_console_held_is_unknown(self):
        self.assertEqual(self.fetch(applied="-5000")["credit"], "--")

    def test_money(self):
        self.assertEqual([gcp.money(v) for v in (0.01, 21.4, 1772.4)], ["$0.01", "$21", "$1,772"])

    def test_refused_or_skipped_server_list_keeps_the_spend(self):
        def refused():
            raise subprocess.CalledProcessError(1, "gcloud")
        for gcloud in (refused, None):
            data = gcp.fetch(gcloud=gcloud, bq=lambda s: bq_rows(**{"2026-11-06": 21.4}),
                             cost_file=Path("/nonexistent/x.json"), price_file=Path("/nonexistent/p.json"), now=NOW)
            self.assertEqual((data["today"], data["servers"]), ("$21", []))
            self.assertIn("VMs not read", data["footer"])

    def test_failures_propagate(self):
        def boom(*a):
            raise RuntimeError("bq failed")
        with self.assertRaises(RuntimeError):
            gcp.fetch(gcloud=lambda: "[]", bq=boom, cost_file=Path("/x"), now=NOW)


if __name__ == "__main__":
    unittest.main()
