#!/usr/bin/env python3
"""Offline tests for uninstall-risk. Synthetic fixtures only; no network, no credentials.

Run from the repo root:
    python3 -m unittest discover -s .claude/skills/uninstall-risk/scripts -p 'test_*.py'
"""
import datetime as dt
import io
import json
import socket
import socketserver
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import risk  # noqa: E402
import risk_core as core  # noqa: E402

DATA = HERE / "testdata"
TODAY = dt.date(2026, 12, 8)


def fixture(name):
    return json.loads((DATA / name).read_text())


def classify(today=TODAY):
    rows = fixture("snapshot.json")["rows"]
    return core.classify(core.installed_production_sites(rows), fixture("licences.json"), today)


def make_db(path, licences, synced=True):
    con = sqlite3.connect(path)
    con.executescript("CREATE TABLE licenses(addonKey TEXT, cloudId TEXT, raw TEXT);"
                      "CREATE TABLE sync_meta(synced_at TEXT, apps TEXT, license_rows INT, tx_rows INT);")
    for r in licences:
        con.execute("INSERT INTO licenses VALUES(?,?,?)", (r["addonKey"], r.get("cloudId"), json.dumps(r)))
    if synced:
        con.execute("INSERT INTO sync_meta VALUES('2026-12-08T00:00:00+00:00','x',0,0)")
    con.commit()
    con.close()


class Join(unittest.TestCase):
    def setUp(self):
        self.at_risk, self.unknown, self.active = classify()
        self.by = {s["site"]: s for s in self.at_risk}

    def test_active_row_means_skip(self):
        self.assertNotIn("example-bravo.atlassian.net", self.by)
        self.assertEqual(self.active, {"example-bravo.atlassian.net", "example-foxtrot.atlassian.net"})

    def test_latest_end_date_row_wins_and_seats_parse(self):
        a = self.by["example-alpha.atlassian.net"]
        self.assertEqual((a["licence_end"], a["seats"], a["licence_rows"]), ("2026-10-12", 4, 2))

    def test_no_licence_row_is_listed_as_unknown_not_dropped(self):
        # echo has only a Full licence row: Lite licence is unknown.
        self.assertEqual([s["site"] for s in self.unknown], ["example-echo.atlassian.net"])

    def test_staging_installs_are_ignored(self):
        self.assertNotIn("example-golf.atlassian.net", self.by)

    def test_cancelled_counts_as_not_active(self):
        self.assertEqual(self.by["example-charlie.atlassian.net"]["licence"], "cancelled")

    def test_missing_end_date_gives_unknown_dates(self):
        d = self.by["example-delta.atlassian.net"]
        self.assertEqual((d["licence_end"], d["predicted_uninstall"], d["days_left"]), (None, None, None))

    def test_hostname_match_ignores_case(self):
        at_risk, unknown, _ = core.classify({"example-alpha.atlassian.net"}, [
            {"addonKey": core.LITE_ADDON, "cloudSiteHostname": "Example-Alpha.Atlassian.net",
             "status": "inactive", "maintenanceEndDate": "2026-10-12"}], TODAY)
        self.assertEqual((len(at_risk), unknown), (1, []))


class DateMaths(unittest.TestCase):
    def test_sixty_days_after_end(self):
        a = {s["site"]: s for s in classify()[0]}["example-alpha.atlassian.net"]
        self.assertEqual((a["predicted_uninstall"], a["days_left"]), ("2026-12-11", 3))

    def test_crosses_year_and_leap_day(self):
        lic = [{"addonKey": core.LITE_ADDON, "cloudSiteHostname": "example-x.atlassian.net", "status": "inactive",
                "maintenanceEndDate": "2027-12-31T00:00:00"}]
        s = core.classify({"example-x.atlassian.net"}, lic, dt.date(2028, 2, 1))[0][0]
        self.assertEqual((s["predicted_uninstall"], s["days_left"]), ("2028-02-29", 28))

    def test_past_prediction_is_negative(self):
        a = {s["site"]: s for s in classify(dt.date(2026, 12, 13))[0]}["example-alpha.atlassian.net"]
        self.assertEqual(a["days_left"], -2)

    def test_seat_parsing(self):
        self.assertEqual([core.parse_seats(t) for t in ("931 Users", "Unlimited Users", None, "")],
                         [931, None, None, None])


class Usage(unittest.TestCase):
    def setUp(self):
        self.events = core.parse_export((DATA / "export.ndjson").read_text())

    def test_dedupe_by_insert_id_with_fallback(self):
        self.assertEqual(len(self.events), 9)
        self.assertEqual(len(core.dedupe(self.events)), 6)

    def test_counts_after_dedupe_and_product_filter(self):
        u = core.summarize_usage(self.events, TODAY)
        self.assertEqual({k: u[k] for k in ("viewers_30d", "viewers_all", "diagrams", "spaces", "last_view")},
                         {"viewers_30d": 3, "viewers_all": 4, "diagrams": 4, "spaces": 2,
                          "last_view": "2026-12-07"})
        self.assertEqual((u["events_raw"], u["events_unique"]), (9, 6))

    def test_empty_export_is_a_real_zero(self):
        u = core.summarize_usage(core.parse_export(""), TODAY)
        self.assertEqual((u["status"], u["viewers_30d"], u["last_view"]), ("ok", 0, None))

    def test_where_uses_bare_subdomain(self):
        self.assertEqual(core.export_where(["example-acme.atlassian.net"]),
                         'properties["client_domain"] == "example-acme"')


AUTH = ("Basic c2VjcmV0", {})
SITES = [f"example-{n}.atlassian.net" for n in ("alpha", "bravo", "charlie", "delta")]


def line(sub, time_="2026-12-07 10:00:00", event="macro_viewed", insert_id=None, user="u1", **props):
    stamp = int(dt.datetime.fromisoformat(time_).replace(tzinfo=dt.timezone.utc).timestamp())
    p = {"client_domain": sub, "time": stamp, "distinct_id": user, **props}
    if insert_id:
        p["$insert_id"] = insert_id
    return json.dumps({"event": event, "properties": p})


class Resp(io.BytesIO):
    """A complete response, as http.client presents a chunked one."""
    chunked, length = True, None


def usage(sites, opener, sleep=lambda s: None):
    err = io.StringIO()
    with redirect_stderr(err):
        got = risk.fetch_usage(sites, "2026-04-18", TODAY, AUTH, opener=opener, sleep=sleep)
    return got, err.getvalue()


class OneExport(unittest.TestCase):
    # The same $insert_id on two sites must count on both: dedupe happens after the split.
    ROWS = [
        line("example-alpha", insert_id="a", user="u1", custom_content_id="1", confluence_space="S"),
        line("example-alpha", insert_id="a", user="u1", custom_content_id="1", confluence_space="S"),
        line("example-bravo", insert_id="a", user="u1", macro_uuid="m"),
        line("example-alpha", "2026-11-08 00:00:00", "view_macro", "b", "u2"),     # 30 days before
        line("example-alpha", "2026-11-07 23:59:59", "view_macro", "c", "u3"),     # 31 days before
        line("example-bravo", event="view_macro", user="u4"),                      # no $insert_id, twice
        line("example-bravo", event="view_macro", user="u4"),
        line("example-bravo", insert_id="d", user="u5", product_type="full"),
        line("example-charlie", "2026-05-01 00:00:00", insert_id="e", user="unknown_user", product_type="lite"),
    ]

    def test_one_request_and_the_same_figures_as_one_export_per_site(self):
        urls = []

        def opener(req, timeout):
            urls.append(req.full_url)
            return Resp("\n".join(self.ROWS).encode())
        got, err = usage(SITES, opener)
        per_site = {h: core.summarize_usage(core.parse_export("\n".join(
            r for r in self.ROWS if json.loads(r)["properties"]["client_domain"] == core.subdomain(h))), TODAY)
            for h in SITES}
        self.assertEqual(got, per_site)
        self.assertEqual([(u["viewers_30d"], u["viewers_all"], u["events_raw"], u["events_unique"])
                          for u in got.values()], [(2, 3, 4, 3), (2, 2, 4, 3), (0, 0, 1, 1), (0, 0, 0, 0)])
        self.assertEqual(len(urls), 1)
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(urls[0]).query)
        self.assertEqual(q["where"], [" or ".join(f'properties["client_domain"] == "{core.subdomain(h)}"'
                                                  for h in SITES)])
        self.assertEqual((q["from_date"], q["to_date"], json.loads(q["event"][0])),
                         (["2026-04-18"], ["2026-12-08"], ["macro_viewed", "view_macro"]))
        self.assertIn("1 export request", err)
        self.assertNotIn("example-", err)
        self.assertNotIn("c2VjcmV0", err)

    def test_hosts_with_one_subdomain_share_its_rows(self):
        got, _ = usage(["example-alpha.atlassian.net", "example-alpha.jira-dev.com"],
                       lambda req, timeout: Resp(line("example-alpha").encode()))
        self.assertEqual([u["viewers_30d"] for u in got.values()], [1, 1])

    def test_unusual_characters_stay_inside_the_string(self):
        self.assertEqual(core.export_where(['a"b\\c.atlassian.net', "d' or x.atlassian.net", "é.atlassian.net"]),
                         'properties["client_domain"] == "a\\"b\\\\c" or properties["client_domain"] == '
                         '"d\' or x" or properties["client_domain"] == "é"')

    def test_no_site_means_no_request(self):
        def opener(req, timeout):
            self.fail("request sent")
        self.assertEqual(usage([], opener)[0], {})

    def test_no_credentials_is_unknown(self):
        got = risk.fetch_usage(SITES, "2026-04-18", TODAY, None)
        self.assertEqual({u["status"] for u in got.values()}, {"unknown"})

    def test_429_backs_off_then_succeeds(self):
        calls, sleeps = [], []

        def opener(req, timeout):
            calls.append(1)
            if len(calls) < 3:
                raise urllib.error.HTTPError(req.full_url, 429, "slow down", {}, None)
            return Resp(b"")
        got, err = usage(SITES, opener, sleeps.append)
        self.assertEqual(({u["status"] for u in got.values()}, sleeps), ({"ok"}, [60, 120]))
        self.assertIn("3 export requests", err)

    def test_429_exhausted_and_other_http_errors_are_unknown(self):
        for code, sent, waits in ((429, 4, [60, 120, 180]), (500, 1, []), (400, 1, [])):
            calls, sleeps = [], []

            def opener(req, timeout):
                calls.append(1)
                raise urllib.error.HTTPError(req.full_url, code, "no", {}, None)
            got, err = usage(SITES, opener, sleeps.append)
            self.assertEqual(got, {h: {"status": "unknown", "reason": f"HTTP {code}"} for h in SITES})
            self.assertEqual((len(calls), sleeps), (sent, waits))
            self.assertIn(f"{sent} export request", err)
            self.assertIn(f"HTTP {code}", err)
            self.assertNotIn("example-", err)

    def test_bad_rows_make_every_site_unknown(self):
        good = line("example-alpha")
        for bad in ('{"event": "macro_vi', "[1]", '{"event": "macro_viewed"}',
                    line("example-zulu"), line("Example-Alpha"), line(None), line(["example-alpha"]),
                    '{"event": "macro_viewed", "properties": {"client_domain": "example-bravo"}}',
                    '{"event": "macro_viewed", "properties": {"client_domain": "example-bravo", "time": 1e30}}'):
            got, err = usage(SITES, lambda req, timeout: Resp(f"{good}\n{bad}".encode()))
            self.assertEqual({u["status"] for u in got.values()}, {"unknown"}, bad)
            self.assertFalse(any("viewers_30d" in u for u in got.values()))
            self.assertNotIn("zulu", err)

    def test_follow_up_needs_known_usage_to_say_no(self):
        self.assertEqual(core.follow_up({"seats": 5, "usage": {"status": "unknown"}}), "unknown")
        self.assertEqual(core.follow_up({"seats": 5}), "unknown")
        self.assertEqual(core.follow_up({"seats": 5, "usage": {"status": "ok", "viewers_30d": 9}}), "no")
        self.assertEqual(core.follow_up({"seats": 5, "usage": {"status": "ok", "viewers_30d": 10}}), "yes")
        self.assertEqual(core.follow_up({"seats": 101, "usage": {"status": "unknown"}}), "yes")
        self.assertEqual(core.follow_up({"seats": 100, "usage": {"status": "ok", "viewers_30d": 0}}), "no")


class Transfer(unittest.TestCase):
    """Real urllib and http.client against a server on 127.0.0.1 that writes the bytes given."""
    ROW = (line("example-alpha") + "\n").encode()

    def serve(self, payload, hold=0):
        class Handler(socketserver.BaseRequestHandler):
            def handle(self):
                self.request.recv(65536)
                time.sleep(hold)
                try:
                    self.request.sendall(payload)
                except OSError:
                    pass
        server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server.server_address[1]

    def get(self, port, timeout=5):
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        return usage(SITES[:2], lambda req, **kw: local.open(f"http://127.0.0.1:{port}/", timeout=timeout))[0]

    def response(self, body, *headers):
        return "\r\n".join(["HTTP/1.1 200 OK", "Connection: close", *headers, "", ""]).encode() + body

    def chunk(self, data):
        return f"{len(data):x}\r\n".encode() + data + b"\r\n"

    def assert_unknown(self, got):
        self.assertEqual([u["status"] for u in got.values()], ["unknown", "unknown"], got)

    def test_complete_responses_count_and_an_empty_one_is_zero(self):
        n = len(self.ROW)
        for payload, views in (
                (self.response(self.ROW, f"Content-Length: {n}"), 1),
                (self.response(self.chunk(self.ROW) + b"0\r\n\r\n", "Transfer-Encoding: chunked"), 1),
                (self.response(b"", "Content-Length: 0"), 0),
                (self.response(b"0\r\n\r\n", "Transfer-Encoding: chunked"), 0)):
            got = self.get(self.serve(payload))
            self.assertEqual([(u["status"], u["viewers_30d"]) for u in got.values()], [("ok", views), ("ok", 0)])

    def test_cut_transfer_is_unknown(self):
        n = len(self.ROW)
        for payload in (
                self.response(self.ROW, f"Content-Length: {2 * n}"),              # cut at a line end
                self.response(b"", f"Content-Length: {n}"),
                self.response(self.chunk(self.ROW), "Transfer-Encoding: chunked"),  # no last chunk
                self.response(self.chunk(self.ROW)[:20], "Transfer-Encoding: chunked"),
                self.response(b"", "Transfer-Encoding: chunked"),
                self.response(self.ROW),                                          # end cannot be known
                self.response(b""),
                self.response(self.ROW, "Content-Length: many"),
                b""):
            self.assert_unknown(self.get(self.serve(payload)))

    def test_timeout_is_unknown(self):
        self.assert_unknown(self.get(self.serve(b"", hold=0.5), timeout=0.1))

    def test_connection_error_is_unknown(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.assert_unknown(self.get(port))


def site(host, days_left, end="2026-11-01"):
    return {"site": host, "licence_end": end, "seats": 10, "days_left": days_left,
            "predicted_uninstall": "2026-12-31"}


class Tiers(unittest.TestCase):
    def run_diff(self, prev, at_risk, unknown=(), active=(), installed=None):
        installed = installed if installed is not None else {s["site"] for s in at_risk} | {
            s["site"] for s in unknown} | set(active)
        return core.diff_state(prev, list(at_risk), list(unknown), set(active), installed, TODAY)

    def test_first_seen_within_seven_reports_once_tightest_tier(self):
        ch, sites = self.run_diff({}, [site("a", 5)])
        self.assertEqual(ch["newly_at_risk"], [{"site": "a", "kind": "at_risk", "tier": 7}])
        self.assertEqual(sites["a"]["alerted_tiers"], [21, 14, 7])
        ch2, _ = self.run_diff({"sites": sites}, [site("a", 4)])
        self.assertFalse(core.has_changes(ch2))

    def test_jump_over_two_tiers_reports_tightest(self):
        _, sites = self.run_diff({}, [site("a", 30)])
        self.assertEqual(sites["a"]["alerted_tiers"], [])
        ch, sites = self.run_diff({"sites": sites}, [site("a", 10)])
        self.assertEqual(ch["tier"], [{"site": "a", "tier": 14, "days_left": 10}])
        self.assertEqual(sites["a"]["alerted_tiers"], [21, 14])
        ch, _ = self.run_diff({"sites": sites}, [site("a", 7)])
        self.assertEqual(ch["tier"], [{"site": "a", "tier": 7, "days_left": 7}])

    def test_same_day_rerun_has_no_changes(self):
        _, sites = self.run_diff({}, [site("a", 20)], [{"site": "u", "licence": "unknown"}])
        ch, again = self.run_diff({"sites": sites}, [site("a", 20)], [{"site": "u", "licence": "unknown"}])
        self.assertFalse(core.has_changes(ch))
        self.assertEqual(again, sites)

    def test_removed_reported_once_then_dropped(self):
        _, sites = self.run_diff({}, [site("a", 1)])
        ch, sites = self.run_diff({"sites": sites}, [], installed=set())
        self.assertEqual([x["site"] for x in ch["removed"]], ["a"])
        self.assertNotIn("a", sites)
        ch, _ = self.run_diff({"sites": sites}, [], installed=set())
        self.assertFalse(core.has_changes(ch))

    def test_back_to_active_reported_once_then_dropped(self):
        _, sites = self.run_diff({}, [site("a", 30)])
        ch, sites = self.run_diff({"sites": sites}, [], active={"a"})
        self.assertEqual([x["site"] for x in ch["back_to_active"]], ["a"])
        self.assertEqual(sites, {})

    def test_unknown_site_tracked_and_licence_appearing_noted(self):
        _, sites = self.run_diff({}, [], [{"site": "u", "licence": "unknown"}])
        self.assertEqual(sites["u"]["kind"], "unknown")
        ch, sites = self.run_diff({"sites": sites}, [site("u", 40)])
        self.assertEqual(ch["licence_known"], ["u"])
        self.assertEqual(ch["newly_at_risk"], [])

    def test_extended_licence_can_alert_again(self):
        _, sites = self.run_diff({}, [site("a", 6)])
        _, sites = self.run_diff({"sites": sites}, [site("a", 40, end="2026-12-20")])
        self.assertEqual(sites["a"]["alerted_tiers"], [])
        ch, _ = self.run_diff({"sites": sites}, [site("a", 20, end="2026-12-20")])
        self.assertEqual(ch["tier"], [{"site": "a", "tier": 21, "days_left": 20}])


class EndToEndOffline(unittest.TestCase):
    """risk.main with --snapshot, a fixture DB and --no-usage: no network at all."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.db = self.tmp / "m.db"
        make_db(self.db, fixture("licences.json"))
        self.state = self.tmp / "st/state.json"

    def run_main(self, *extra):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = risk.main(["--snapshot", str(DATA / "snapshot.json"), "--db", str(self.db), "--no-usage",
                              "--today", "2026-12-08", "--state", str(self.state), *extra])
        return code, out.getvalue(), err.getvalue()

    def test_json_report_and_state(self):
        code, out, _ = self.run_main("--json")
        self.assertEqual(code, 0)
        r = json.loads(out)
        self.assertEqual(r["counts"], {"installed_production": 6, "active": 2, "at_risk": 3,
                                       "licence_unknown": 1, "follow_up": 1})
        self.assertEqual([s["site"].split(".")[0] for s in r["at_risk"]], ["example-alpha", "example-charlie", "example-delta"])
        self.assertEqual(r["sources"]["usage"], "skipped")
        self.assertTrue(r["first_run"])
        self.assertEqual(len(r["changes"]["newly_at_risk"]), 4)
        state = json.loads(self.state.read_text())
        self.assertEqual(state["forge_queried_at"], "2026-12-08T00:00:00+00:00")
        code, out, _ = self.run_main("--json")
        self.assertFalse(core.has_changes(json.loads(out)["changes"]))

    def test_text_output_lists_unknown_section(self):
        code, out, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("## Licence unknown (installed, no Lite licence row): 1", out)
        self.assertIn("| example-alpha.atlassian.net | 4 | 2026-10-12 | 2026-12-11 | 3 |", out)

    def test_no_save_leaves_state_untouched(self):
        self.run_main("--no-save")
        self.assertFalse(self.state.exists())

    def test_one_export_for_all_listed_sites_and_no_site_in_the_log(self):
        calls = []

        def fetch(hosts, *a, **kw):
            calls.append(hosts)
            return ""
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(risk, "fetch_export", fetch), \
                mock.patch.object(risk, "mixpanel_auth", lambda: (AUTH, None)), \
                redirect_stdout(out), redirect_stderr(err):
            code = risk.main(["--snapshot", str(DATA / "snapshot.json"), "--db", str(self.db),
                              "--today", "2026-12-08", "--state", str(self.state), "--json"])
        self.assertEqual(code, 0)
        self.assertEqual([sorted(h.split(".")[0] for h in c) for c in calls],
                         [["example-alpha", "example-charlie", "example-delta", "example-echo"]])
        r = json.loads(out.getvalue())
        self.assertEqual({s["usage"]["viewers_30d"] for s in r["at_risk"] + r["licence_unknown"]}, {0})
        self.assertNotIn("example-", err.getvalue())

    def test_missing_db_fails_without_creating_it(self):
        self.db = self.tmp / "absent.db"
        code, _, err = self.run_main()
        self.assertEqual(code, 2)
        self.assertIn("no Marketplace snapshot", err)
        self.assertFalse(self.db.exists())

    def test_unsynced_db_fails(self):
        self.db = self.tmp / "u.db"
        make_db(self.db, [], synced=False)
        self.assertEqual(self.run_main()[0], 2)

    def test_older_snapshot_than_state_is_refused(self):
        self.state.parent.mkdir(parents=True)
        self.state.write_text(json.dumps({"forge_queried_at": "2026-12-09T00:00:00+00:00", "sites": {}}))
        code, _, err = self.run_main()
        self.assertEqual(code, 2)
        self.assertIn("older than", err)

    def test_failed_snapshot_file_is_refused(self):
        bad = self.tmp / "bad.json"
        bad.write_text(json.dumps({"read_status": "failed", "rows": []}))
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = risk.main(["--snapshot", str(bad), "--db", str(self.db), "--no-usage",
                              "--state", str(self.state)])
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
