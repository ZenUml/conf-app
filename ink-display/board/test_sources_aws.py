import json
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from sources import aws

NOW = datetime.fromisoformat("2026-11-25T21:30:00+11:00")
LINUX = {"PlatformDetails": "Linux/UNIX", "Placement": {"AvailabilityZone": "region-a-1", "Tenancy": "default"}}


class AwsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.write("aws-billing.json", {"credits": [
            {"name": "Activate", "remaining": 1200, "total": 2000},
            {"name": "Free Tier", "remaining": 75, "total": 100},
            {"name": "Explore", "remaining": 30, "total": 60}]})
        self.cost_days = None
        self.cost_hours = None
        self.credit_days = {}  # UTC day -> credit applied, a positive amount
        self.published = {"region-a": {"large": "0.2898000000", "small": "0.1000000000"}}
        self.price_reads = []
        self.instances = [
            {"InstanceId": "i-stopped", **LINUX, "State": {"Name": "stopped"}, "InstanceType": "large",
             "LaunchTime": "2026-11-20T00:00:00+00:00", "Tags": [{"Key": "conf-ci-pool", "Value": "x"}],
             "BlockDeviceMappings": [{"Ebs": {"VolumeId": "vol-1"}}, {"Ebs": {"VolumeId": "vol-2"}}]},
            {"InstanceId": "i-running", **LINUX, "State": {"Name": "running"}, "InstanceType": "small",
             "LaunchTime": "2026-11-25T07:30:00+00:00",  # 3 h before NOW (10:30 UTC)
             "Tags": [{"Key": "diagramly-ci-pool", "Value": "x"}],
             "InstanceLifecycle": "spot", "Placement": {"AvailabilityZone": "region-a-1", "Tenancy": "default"}}]

    def write(self, name, data, stamp=NOW):
        (self.home / name).write_text(json.dumps({"checked_at": stamp.isoformat(), **data}))

    def runner(self, *args):
        operation = args[1]
        if operation == "describe-regions":
            return {"Regions": [{"RegionName": "region-a"}, {"RegionName": "region-empty"}]}
        if operation == "describe-instances":
            if "region-empty" in args:
                return {"Reservations": []}
            return {"Reservations": [{"Instances": self.instances}]}
        if operation == "describe-volumes":
            return {"Volumes": [{"VolumeId": "vol-1", "Size": 30}, {"VolumeId": "vol-2", "Size": 45}]}
        if operation == "describe-spot-price-history":
            return {"SpotPriceHistory": [
                {"Timestamp": "2026-11-25T08:00:00Z", "SpotPrice": "0.095"},
                {"Timestamp": "2026-11-25T10:00:00Z", "SpotPrice": "0.0347"}]}
        if operation == "get-cost-and-usage":
            if "HOURLY" in args:
                if self.cost_hours is None:
                    raise subprocess.CalledProcessError(254, "aws")  # hourly granularity not enabled
                start = datetime.fromisoformat(args[args.index("--time-period") + 1][6:].split(",")[0])
                self.assertGreaterEqual(start, self.now - timedelta(days=14))  # Cost Explorer keeps 14 days
                return {"ResultsByTime": [{"TimePeriod": {"Start": t}, "Total": {"UnblendedCost": {"Amount": str(v)}}}
                                          for t, v in self.cost_hours.items()]}
            if self.cost_days is None:
                raise subprocess.CalledProcessError(254, "aws")  # AccessDenied: keep the dated snapshot
            start = args[args.index("--time-period") + 1][6:].split(",")[0]
            group = lambda kind, v: {"Keys": [kind], "Metrics": {"UnblendedCost": {"Amount": str(v)}}}
            return {"ResultsByTime": [{"TimePeriod": {"Start": d}, "Total": {}, "Groups": [
                *([group("Usage", self.cost_days[d])] if d in self.cost_days else []),
                *([group("Credit", -self.credit_days[d])] if d in self.credit_days else [])]}
                for d in sorted({*self.cost_days, *self.credit_days}) if d >= start]}
        self.fail(operation)

    def price_page(self, path):
        """The two public AWS files: region names, and one region's Linux On-Demand prices."""
        self.price_reads.append(path)
        if path == aws.LOCATIONS:
            return {"Zone (region-a)": {"code": "region-a", "type": "AWS Local Zone"},
                    **{f"Place ({r})": {"code": r, "type": "AWS Region"} for r in self.published}}
        region = next(r for r in self.published if f"/Place%20%28{r}%29/Linux/" in path)
        return {"manifest": {"currencyCode": "USD"}, "regions": {f"Place ({region})": {
            f"{kind} key": {"Instance Type": kind, "Operating System": "Linux", "Pre Installed S/W": "NA",
                            "price": price} for kind, price in self.published[region].items()}}}

    def no_price_page(self, path):
        self.price_reads.append(path)
        raise OSError("timed out")

    def fetch(self, runner=None, now=NOW, get=None):
        self.now = now
        return aws.fetch(runner or self.runner, self.home, now, get or self.price_page)

    def rates(self, **kwargs):
        return {s["name"]: s["rate"] for s in self.fetch(**kwargs)["servers"]}

    def test_live_inventory_latest_spot_quote_and_aggregate_credits(self):
        self.cost_days = {"2026-11-25": 0.0}
        data = self.fetch()
        self.assertEqual((data["credit"], data["credit_total"]), ("$1,305", "$2.16K"))
        self.assertEqual([s["name"] for s in data["servers"]], ["i-running", "i-stopped"])
        self.assertEqual([s["rate"] for s in data["servers"]], ["0.0347", "0.2898"])
        self.assertEqual(data["servers"][1]["disk"], "75 GB")

    def test_running_runner_shows_uptime_from_launch_time_and_stopped_shows_state_only(self):
        servers = {s["name"]: s for s in self.fetch()["servers"]}
        self.assertEqual(servers["i-running"]["status"], "running 3h, spot")
        self.assertTrue(servers["i-running"]["up"])
        self.assertEqual(servers["i-stopped"]["status"], "stopped")
        self.assertFalse(servers["i-stopped"]["up"])

    def test_only_ci_pool_instances_are_listed(self):
        self.instances.append({"InstanceId": "i-untagged", "State": {"Name": "running"}, "InstanceType": "small",
                               "LaunchTime": "2026-11-25T10:00:00+00:00",
                               "Tags": [{"Key": "Name", "Value": "amp-runner"}, {"Key": "purpose", "Value": "x"}]})
        data = self.fetch()
        self.assertEqual([s["name"] for s in data["servers"]], ["i-running", "i-stopped"])
        self.assertIn("2 of 2 VMs", data["footer"])

    def test_all_five_pool_runners_fit_ahead_of_untagged_instances(self):
        def runner(name, state, pool):
            return {"InstanceId": f"i-{name}", "State": {"Name": state}, "InstanceType": "small",
                    "LaunchTime": "2026-11-25T10:00:00+00:00",
                    "Tags": [{"Key": "Name", "Value": name}, {"Key": pool, "Value": "x"}]}
        self.instances = [
            {"InstanceId": "i-amp", "State": {"Name": "stopped"}, "InstanceType": "small",
             "Tags": [{"Key": "Name", "Value": "amp-runner"}]},
            runner("conf-aws-use1", "running", "conf-ci-pool"),
            runner("conf-aws-usw2", "running", "conf-ci-pool"),
            runner("conf-aws-apse2", "stopped", "conf-ci-pool"),
            runner("diagramly-ci-use1-a", "stopped", "diagramly-ci-pool"),
            runner("diagramly-ci-use1-b", "stopped", "diagramly-ci-pool")]
        names = [s["name"] for s in self.fetch()["servers"]]
        self.assertEqual(names, ["conf-aws-use1", "conf-aws-usw2", "conf-aws-apse2", "diagramly-ci-use1-a",
                                 "diagramly-ci-use1-b"])

    def test_all_seven_pool_runners_are_listed_running_first(self):
        def runner(name, state, pool):
            return {"InstanceId": f"i-{name}", "State": {"Name": state}, "InstanceType": "small",
                    "LaunchTime": "2026-11-25T10:00:00+00:00",
                    "Tags": [{"Key": "Name", "Value": name}, {"Key": pool, "Value": "x"}]}
        self.instances = [
            {"InstanceId": "i-amp", "State": {"Name": "running"}, "InstanceType": "small",
             "Tags": [{"Key": "Name", "Value": "amp-runner"}]},
            runner("conf-aws-apse2", "stopped", "conf-ci-pool"),
            runner("conf-aws-use1", "running", "conf-ci-pool"),
            runner("conf-aws-use2", "stopped", "conf-ci-pool"),
            runner("conf-aws-usw2", "stopped", "conf-ci-pool"),
            runner("diagramly-ci-use1-a", "stopped", "diagramly-ci-pool"),
            runner("diagramly-ci-use1-b", "running", "diagramly-ci-pool"),
            runner("diagramly-ci-use2-standby", "stopped", "diagramly-ci-pool")]
        data = self.fetch()
        self.assertEqual([s["name"] for s in data["servers"]],
                         ["conf-aws-use1", "diagramly-ci-use1-b", "conf-aws-apse2", "conf-aws-use2", "conf-aws-usw2",
                          "diagramly-ci-use1-a", "diagramly-ci-use2-standby"])
        self.assertIn("7 of 7 VMs", data["footer"])

    def test_runners_beyond_the_board_capacity_are_counted_and_running_ones_stay(self):
        self.instances = [
            {"InstanceId": f"i-{n:02}", "State": {"Name": "running" if n >= 10 else "stopped"},
             "InstanceType": "small", "LaunchTime": "2026-11-25T10:00:00+00:00",
             "Tags": [{"Key": "Name", "Value": f"pool-{n:02}"}, {"Key": "conf-ci-pool", "Value": "x"}]}
            for n in range(12)]
        data = self.fetch()
        self.assertEqual(len(data["servers"]), aws.MAX_SERVERS)
        self.assertEqual([s["name"] for s in data["servers"][:2]], ["pool-10", "pool-11"])
        self.assertIn(f"{aws.MAX_SERVERS} of 12 VMs", data["footer"])

    def test_on_demand_price_is_read_for_the_region_and_type_of_each_server(self):
        # Board of 23 Dec 2026: the only stored quote was one month old and for another type and region.
        self.write("aws-prices.json", {"rates": {"region-a/xlarge": 0.2898}}, NOW - timedelta(days=28))
        self.published = {"region-a": {"large": "1.8547200000"}, "region-b": {"large": "2.3184000000"}}
        def two_regions(*args):
            if args[1] == "describe-regions":
                return {"Regions": [{"RegionName": "region-a"}, {"RegionName": "region-b"}]}
            if args[1] == "describe-instances":
                region = args[args.index("--region") + 1]
                return {"Reservations": [{"Instances": [{**self.instances[0], "InstanceId": f"i-{region}"}]}]}
            return self.runner(*args)
        self.assertEqual(self.rates(runner=two_regions), {"i-region-a": "1.8547", "i-region-b": "2.3184"})

    def test_new_instance_type_is_priced_without_another_read(self):
        self.fetch()
        reads = len(self.price_reads)
        self.instances[0]["InstanceType"] = "small"
        self.assertEqual(self.rates(now=NOW + timedelta(minutes=5))["i-stopped"], "0.1000")
        self.assertEqual(len(self.price_reads), reads)

    def test_on_demand_prices_are_read_once_a_day_and_follow_a_price_change(self):
        self.fetch()
        self.published["region-a"]["large"] = "0.3000000000"
        self.assertEqual(self.rates(now=NOW + timedelta(hours=23))["i-stopped"], "0.2898")
        self.assertEqual(len(self.price_reads), 2)  # region names and one region
        self.assertEqual(self.rates(now=NOW + timedelta(hours=25))["i-stopped"], "0.3000")
        self.assertEqual(len(self.price_reads), 4)

    def test_failed_price_read_keeps_the_last_price_for_a_week_then_unknown(self):
        self.assertEqual(self.rates(get=self.no_price_page), {"i-running": "0.0347", "i-stopped": "—"})
        self.fetch()
        self.assertEqual(self.rates(now=NOW + timedelta(days=6), get=self.no_price_page)["i-stopped"], "0.2898")
        self.assertEqual(self.rates(now=NOW + timedelta(days=8), get=self.no_price_page)["i-stopped"], "—")
        self.assertEqual(self.rates(now=NOW + timedelta(days=8))["i-stopped"], "0.2898")

    def test_unusable_price_file_is_unknown_and_not_stored(self):
        for change in ({"manifest": {"currencyCode": "CNY"}}, {"regions": {}}, {"regions": None}):
            def bad(path):
                return self.price_page(path) if path == aws.LOCATIONS else {**self.price_page(path), **change}
            self.assertEqual(self.rates(get=bad)["i-stopped"], "—")
        self.published["region-a"]["large"] = "0.0000000000"
        self.assertEqual(self.rates()["i-stopped"], "—")

    def test_spot_and_on_demand_prices_are_never_exchanged(self):
        # Both servers are the same type, which has a Spot and an On-Demand price.
        self.instances[0]["InstanceType"] = "small"
        self.assertEqual(self.rates(), {"i-running": "0.0347", "i-stopped": "0.1000"})
        def no_spot(*args):
            if args[1] == "describe-spot-price-history":
                raise subprocess.CalledProcessError(1, "aws")
            return self.runner(*args)
        self.assertEqual(self.rates(runner=no_spot), {"i-running": "—", "i-stopped": "0.1000"})
        self.instances[0]["InstanceLifecycle"] = "capacity-block"  # neither Spot nor On-Demand
        self.assertEqual(self.rates()["i-stopped"], "—")

    def test_linux_shared_price_is_not_applied_to_another_platform_or_tenancy(self):
        for server in self.instances:
            server["PlatformDetails"] = "Windows"
        self.assertEqual(self.rates(), {"i-running": "—", "i-stopped": "—"})
        for server in self.instances:
            server.update(LINUX, Placement={"AvailabilityZone": "region-a-1", "Tenancy": "dedicated"})
        self.assertEqual(self.rates(), {"i-running": "—", "i-stopped": "—"})

    def console_snapshot(self):
        """A console read on 26 Nov that holds usage through UTC day 25 Nov, all but the last of it."""
        self.write("aws-billing.json", {"credits": [{"name": "Activate", "remaining": 4840, "total": 5000},
                                                    {"name": "Free Tier", "remaining": 0, "total": 100},
                                                    {"name": "Explore", "remaining": 40, "total": 100}]},
                   datetime.fromisoformat("2026-11-26T23:05:00+11:00"))
        self.cost_days = {"2026-12-24": 28.93}
        # 25 Nov grew to 330 after the console, holding 310 of it, was read.
        self.credit_days = {"2026-11-24": 10.0, "2026-11-25": 330.0, "2026-11-26": 100.0, "2026-11-30": 80.0,
                            "2026-12-24": 600.0}
        return datetime.fromisoformat("2026-12-25T21:30:00+11:00")

    def test_credit_left_is_the_snapshot_less_credits_applied_after_it(self):
        data = self.fetch(now=self.console_snapshot())
        self.assertEqual((data["credit"], data["credit_total"]), ("$4,080", "$5.2K"))
        self.assertEqual(data["credit_label"], "EST CREDIT LEFT")
        self.assertIn("credit est 26 Nov 23:05 less applied", data["footer"])

    def test_credits_from_grants_the_snapshot_does_not_list_are_not_taken_as_late_postings(self):
        now = self.console_snapshot()
        self.credit_days["2026-10-01"] = 500.0  # more than the day before the read could still post
        self.assertEqual(self.fetch(now=now)["credit"], "$4,100")

    def test_credits_do_not_change_the_spend_before_credits(self):
        data = self.fetch(now=self.console_snapshot())
        self.assertEqual((data["yesterday"], data["month"]), ("$29", "$29"))

    def test_failed_read_keeps_the_last_estimate_and_marks_it_stale(self):
        now = self.console_snapshot()
        self.fetch(now=now)
        self.cost_days = None
        data = self.fetch(now=now + timedelta(hours=2))
        self.assertEqual((data["credit"], data["credit_label"]), ("$4,080", "EST CREDIT STALE"))

    def test_snapshot_is_never_shown_when_no_credits_were_read(self):
        now = self.console_snapshot()
        self.cost_days = None
        data = self.fetch(now=now)
        self.assertEqual((data["credit"], data["credit_label"]), ("--", "EST CREDIT STALE"))
        self.assertEqual((data["today"], data["yesterday"], data["month"], data["daily"]), ("--", "--", "--", []))

    def test_new_snapshot_is_not_combined_with_credits_read_for_the_old_one(self):
        now = self.console_snapshot()
        self.fetch(now=now)
        self.write("aws-billing.json", {"credits": [{"name": "All", "remaining": 4080, "total": 5200}]}, now)
        later = now + timedelta(minutes=5)
        self.assertEqual(self.fetch(now=later)["credit"], "$4,080")  # read again inside the hour
        self.write("aws-billing.json", {"credits": [{"name": "Activate", "remaining": 4000, "total": 5200}]},
                   now + timedelta(days=1))
        self.cost_days = None
        self.assertEqual(self.fetch(now=now + timedelta(days=1, minutes=5))["credit"], "--")

    def test_more_credits_applied_than_the_snapshot_held_is_unknown(self):
        now = self.console_snapshot()
        self.credit_days["2026-12-01"] = 20000.0  # only a grant the snapshot does not hold could pay this
        self.assertEqual(self.fetch(now=now)["credit"], "--")

    def test_one_day_split_over_two_pages_is_added_up(self):
        now = self.console_snapshot()
        def paged(*args):
            result = self.runner(*args)
            if args[1] != "get-cost-and-usage" or "DAILY" not in args:
                return result
            second = "--next-page-token" in args
            rows = [{**r, "Groups": r["Groups"][1:] if second else r["Groups"][:1]} for r in result["ResultsByTime"]]
            return {"ResultsByTime": rows, **({} if second else {"NextPageToken": "next"})}
        data = self.fetch(paged, now=now)
        self.assertEqual((data["credit"], data["yesterday"]), ("$4,080", "$29"))

    def test_cost_snapshot_fills_utc_days_and_keeps_unobserved_days_unknown(self):
        self.write("aws-billing.json", {"credits": [{"name": "Activate", "remaining": 900, "total": 1000}],
                                         "costs": {"checked_at": NOW.isoformat(), "daily": {
                                             "2026-11-23": 1.0, "2026-11-24": 5.35, "2026-11-25": 157.28}}})
        data = self.fetch(now=datetime.fromisoformat("2026-11-26T23:05:00+11:00"))
        # 23:05 AEDT on 26 Nov is 12:05 UTC on 26 Nov: today has no data and stays unknown, not zero.
        self.assertEqual((data["today"], data["yesterday"], data["month"]), ("--", "$157", "$164"))
        self.assertEqual([d["cost"] for d in data["daily"]][-4:], [None, 1.0, 5.35, 157.28])
        self.assertEqual(len(data["daily"]), 14)
        self.assertIn("cost read 25 Nov 21:30 / UTC days / before credits", data["footer"])

    def test_live_cost_read_supersedes_snapshot_and_keeps_unposted_today_unknown(self):
        self.write("aws-billing.json", {"costs": {"checked_at": NOW.isoformat(), "daily": {"2026-11-25": 1.0}}})
        self.cost_days = {"2026-11-24": 5.3522, "2026-11-25": 165.6558}
        now = datetime.fromisoformat("2026-11-26T09:00:00+11:00")  # 22:00 UTC on 25 Nov
        data = self.fetch(now=now)
        self.assertEqual((data["today"], data["yesterday"], data["month"]), ("$166", "$5", "$171"))
        self.assertEqual([d["cost"] for d in data["daily"]][-2:], [None, 5.35])
        self.cost_days = {}
        (self.home / "cache/aws-costs.json").unlink()
        data = self.fetch(now=now)  # an empty read must not erase the snapshot
        self.assertEqual(data["today"], "$1")

    def test_hourly_data_counts_melbourne_days_not_utc_days(self):
        now = datetime.fromisoformat("2026-11-26T09:00:00+11:00")  # 22:00 UTC on 25 Nov
        self.cost_hours = {
            "2026-11-12T05:00:00Z": 100.0,  # Melbourne 12 Nov began before the 14-day window: not a whole day
            "2026-11-24T14:00:00Z": 4.0,    # 25 Nov 01:00 Melbourne
            "2026-11-25T12:00:00Z": 3.0,    # 25 Nov 23:00 Melbourne
            "2026-11-25T13:00:00Z": 7.0,    # 26 Nov 00:00 Melbourne, still 25 Nov in UTC
            "2026-11-25T21:00:00Z": 2.0}
        # The month began before the hourly window: UTC days up to 13 Nov, hourly data after.
        self.cost_days = {"2026-11-01": 10.0, "2026-11-12": 20.0, "2026-11-24": 4.0, "2026-11-25": 12.0}
        data = self.fetch(now=now)
        self.assertEqual((data["today"], data["yesterday"], data["month"]), ("$9", "$7", "$46"))
        self.assertNotIn(100.0, [d["cost"] for d in data["daily"]])
        self.assertIn("Melbourne days, month start UTC / before credits", data["footer"])

    def test_hourly_month_starts_at_melbourne_midnight(self):
        self.cost_hours = {"2026-11-30T12:00:00Z": 50.0,  # 30 Nov 23:00 Melbourne: November
                           "2026-11-30T13:00:00Z": 5.0}   # 1 Dec 00:00 Melbourne
        self.cost_days = {"2026-11-30": 55.0}
        data = self.fetch(now=datetime.fromisoformat("2026-12-05T09:00:00+11:00"))
        self.assertEqual((data["month"], data["month_label"]), ("$5", "DEC"))
        self.assertEqual(data["daily"][-5:][0]["cost"], 50.0)  # 30 Nov bar
        self.assertIn("Melbourne days / before credits", data["footer"])

    def test_unpopulated_hourly_data_falls_back_to_utc_days(self):
        # Right after the opt-in Cost Explorer answers every hour with 0 while daily data shows spend.
        self.cost_hours = {"2026-11-24T14:00:00Z": 0.0, "2026-11-25T13:00:00Z": 0.0}
        self.cost_days = {"2026-11-24": 5.3522, "2026-11-25": 165.6558}
        data = self.fetch(now=datetime.fromisoformat("2026-11-26T09:00:00+11:00"))
        self.assertEqual((data["today"], data["yesterday"]), ("$166", "$5"))
        self.assertIn("/ UTC days / before credits", data["footer"])

    def test_live_costs_are_read_at_most_hourly(self):
        calls = []
        def counting(*args):
            calls.extend(a for a in args if a == "get-cost-and-usage")
            return self.runner(*args)
        self.cost_days = {"2026-11-25": 1.0}
        self.fetch(counting)
        self.fetch(counting, now=NOW + timedelta(minutes=55))
        self.assertEqual(len(calls), 2)  # one DAILY read, one denied HOURLY read
        self.cost_days = {"2026-11-25": 2.0}
        self.assertEqual(self.fetch(counting, now=NOW + timedelta(minutes=61))["today"], "$2")

    def test_stale_cost_snapshot_is_marked(self):
        self.write("aws-billing.json", {"costs": {"checked_at": NOW.isoformat(), "daily": {"2026-11-24": 2.0}}})
        data = self.fetch(now=NOW + timedelta(days=2))
        self.assertTrue(data["footer"].startswith("STALE cost"))

    def test_missing_invalid_or_future_snapshots_do_not_invent_credit(self):
        for stamp in (None, "bad", "2026-11-25T21:30:00", (NOW + timedelta(days=1)).isoformat()):
            (self.home / "aws-billing.json").write_text(json.dumps({"checked_at": stamp}))
            self.assertEqual(self.fetch()["credit"], "--")
        (self.home / "aws-billing.json").unlink()
        self.assertEqual(self.fetch()["credit"], "--")

    def test_quote_failure_keeps_inventory_but_inventory_failure_raises(self):
        def no_quote(*args):
            if args[1] == "describe-spot-price-history":
                raise subprocess.CalledProcessError(1, "aws")
            return self.runner(*args)
        self.assertEqual(self.fetch(no_quote)["servers"][0]["rate"], "—")
        def broken(*args):
            raise subprocess.CalledProcessError(1, "aws")
        with self.assertRaises(subprocess.CalledProcessError):
            self.fetch(broken)
