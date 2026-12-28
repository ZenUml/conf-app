"""Offline endpoint, normalization and audit tests with synthetic events only."""

from contextlib import redirect_stdout
from copy import deepcopy
from io import BytesIO, StringIO
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import mp_event_audit as audit
import mp_events as mp
import mp_query


STAMP = 1796688000123


def row(identity="synthetic-actor", stamp=STAMP, insert="synthetic-insert", **props):
    return {"event": "synthetic-event", "properties": {
        "distinct_id": identity, "time": stamp, "$insert_id": insert,
        "client_domain": "site.example", "product": "one", **props,
    }}


def raw_response(rows):
    return BytesIO(b"".join((mp.canonical(r) + "\n").encode() for r in rows))


def arguments(command, *extra, start="2026-12-08", end="2026-12-08"):
    return mp.parser().parse_args([command, "--event", "synthetic-event", "--start", start,
                                   "--end", end, *extra])


def on(platform):
    return patch.object(mp.sys, "platform", platform)


class DatesAndRequests(unittest.TestCase):
    def setUp(self):
        mac = on("darwin")
        mac.start()
        self.addCleanup(mac.stop)

    def test_melbourne_dst_both_transitions(self):
        for local_day, utc_start, utc_stop, hours in (
            ("2026-10-04", "2026-10-03T14:00:00.000Z", "2026-10-04T13:00:00.000Z", 23),
            ("2026-04-05", "2026-04-04T13:00:00.000Z", "2026-04-05T14:00:00.000Z", 25),
        ):
            args = arguments("raw", start=local_day, end=local_day)
            start, stop, dates = mp.get_window(args)
            self.assertEqual((mp.utc_string(start), mp.utc_string(stop)), (utc_start, utc_stop))
            self.assertEqual(stop - start, hours * 3_600_000)
            self.assertEqual(dates, {"from_date": utc_start[:10], "to_date": utc_stop[:10]})

    def test_partial_melbourne_day_does_not_request_tomorrow_in_utc(self):
        args = arguments("raw", start="2026-12-09", end="2026-12-09")
        start, stop, dates = mp.get_window(args, now=mp.instant(STAMP))
        self.assertEqual(mp.utc_string(start), "2026-12-08T13:00:00.000Z")
        self.assertEqual(mp.utc_string(stop), "2026-12-09T13:00:00.000Z")
        self.assertEqual(dates, {"from_date": "2026-12-08", "to_date": "2026-12-08"})

    def test_export_get_repeats_and_clips_exact_milliseconds(self):
        args = arguments("raw", "--region", "eu", "--event", "second",
                         start=mp.utc_string(STAMP), end=mp.utc_string(STAMP + 2))
        fixture = [row(stamp=STAMP - 1), row(), row(), row(stamp=STAMP + 1), row(stamp=STAMP + 2)]
        with patch.object(mp, "build_opener") as build:
            build.return_value.open.return_value = raw_response(fixture)
            result = list(mp.export_rows(args, "Basic synthetic", mp.get_window(args),
                                         'properties["$distinct_id"] == "synthetic-actor"'))
        self.assertEqual([r for r, _ in result], fixture[1:4])
        self.assertEqual([json.loads(line) for _, line in result], fixture[1:4])
        req = build.return_value.open.call_args.args[0]
        uri = urlsplit(req.full_url)
        params = parse_qs(uri.query)
        self.assertEqual((req.get_method(), req.data, uri.netloc, uri.path),
                         ("GET", None, "data-eu.mixpanel.com", "/api/2.0/export"))
        self.assertEqual(req.get_header("Authorization"), "Basic synthetic")
        self.assertEqual(params["project_id"], ["3373228"])
        self.assertEqual(json.loads(params["event"][0]), ["synthetic-event", "second"])
        self.assertEqual(params["time_in_ms"], ["true"])
        self.assertNotIn("limit", params)
        self.assertEqual(build.return_value.open.call_count, 1)
        self.assertIsNone(build.call_args.args[1].redirect_request(None, None, 302, None, None, "/x"))

    def test_seconds_response_cannot_silently_report_empty(self):
        args = arguments("raw")
        with patch.object(mp, "get", return_value=raw_response([row(stamp=STAMP // 1000)])):
            with self.assertRaisesRegex(RuntimeError, "epoch milliseconds"):
                list(mp.export_rows(args, "", mp.get_window(args)))

    def test_raw_stream_can_yield_before_failure_without_restarting(self):
        args = arguments("raw", start=mp.utc_string(STAMP), end=mp.utc_string(STAMP + 2))
        fixture = raw_response([row()]).read() + b'{"error":"synthetic"}\n'
        with patch.object(mp, "get", return_value=BytesIO(fixture)) as get:
            lines = mp.export_rows(args, "", mp.get_window(args))
            self.assertEqual(next(lines)[0], row())
            with self.assertRaisesRegex(RuntimeError, "line 2"):
                next(lines)
            self.assertEqual(get.call_count, 1)

    def test_query_get_and_typed_filters(self):
        args = arguments("query", "--split", "platform", "--workspace-id", "55",
                         "--filter", 'product="one"', "--filter", "build=1",
                         "--where", 'defined(properties["flag"])')
        fixture = {"data": {"values": {"web": {"2026-12-08": 3}}}}
        with patch.object(mp, "build_opener") as build:
            build.return_value.open.return_value = BytesIO(json.dumps(fixture).encode())
            result = mp.query_reports(args, "Basic synthetic", mp.combined_where(args))
        req = build.return_value.open.call_args.args[0]
        uri = urlsplit(req.full_url)
        self.assertEqual((req.get_method(), uri.netloc, uri.path),
                         ("GET", "mixpanel.com", "/api/query/segmentation"))
        params = parse_qs(uri.query)
        self.assertEqual(params["on"], ['properties["platform"]'])
        self.assertEqual(params["workspace_id"], ["55"])
        self.assertEqual(params["where"], [
            '(defined(properties["flag"])) and (properties["product"] == "one") and (properties["build"] == 1)'
        ])
        self.assertEqual(result["reports"][0]["values"]["web"], {"2026-12-08": 3})
        output = StringIO()
        with redirect_stdout(output):
            mp.render(result, args)
        self.assertIn('"web"', output.getvalue())

    def test_auth_failure_does_not_try_network_or_fallback(self):
        argv = ["mp_query.py", "query", "--event", "synthetic", "--start", "2026-12-08",
                "--end", "2026-12-08"]
        with patch.object(sys, "argv", argv), patch.object(mp, "build_opener") as opener, \
                patch.object(mp, "credentials", side_effect=RuntimeError("Keychain denied")), \
                patch.dict("os.environ", {"MIXPANEL_SA_USER": "synthetic", "MIXPANEL_SA_SECRET": "fake",
                                          "MIXPANEL_API_SECRET": "also fake"}), patch.object(sys, "stderr", StringIO()):
            self.assertEqual(mp.main(), 1)
            opener.assert_not_called()
            self.assertEqual(sys.stderr.getvalue(), "DATA_MISSING [credentials] Keychain denied\n")


    def test_count_distinguishes_failure_from_successful_empty_export(self):
        argv = ["mp_query.py", "count", "--event", "synthetic", "--start", "2026-12-08",
                "--end", "2026-12-08", "--format", "json"]
        for response, label in (
            (mp.HTTPError("private", 401, "private", {}, BytesIO()), "HTTP 401"),
            (mp.HTTPError("private", 403, "private", {}, BytesIO()), "HTTP 403"),
            (mp.HTTPError("private", 429, "private", {}, BytesIO()), "HTTP 429"),
            (mp.URLError("private"), "URLError"),
            (BytesIO(b"private"), "Invalid Raw Export JSON"),
            (raw_response([]), None),
        ):
            with self.subTest(label=label), patch.object(sys, "argv", argv), \
                    patch.object(mp, "credentials", return_value=("synthetic", "fake")), \
                    patch.object(mp, "get", side_effect=[response]), \
                    patch.object(sys, "stderr", StringIO()), redirect_stdout(StringIO()) as out:
                status = mp.main()
                if label:
                    self.assertEqual(status, 1)
                    self.assertEqual(out.getvalue(), "")
                    self.assertIn(label, sys.stderr.getvalue())
                    self.assertNotIn("private", sys.stderr.getvalue())
                else:
                    self.assertEqual(status, 0)
                    self.assertEqual(json.loads(out.getvalue())["count"], 0)
                    self.assertEqual(sys.stderr.getvalue(), "")


FAKE_SA = {"MIXPANEL_SA_USER": "synthetic-user", "MIXPANEL_SA_SECRET": "synthetic-secret"}


class CredentialSources(unittest.TestCase):
    """macOS reads the Keychain only; other hosts the service account of the environment or
    .env.mixpanel. Fake values only."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.env_file = os.path.join(folder.name, ".env.mixpanel")
        patcher = patch.object(mp_query, "env_file_paths", lambda: [self.env_file])
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_cli(self, argv, platform, environ, keychain=None):
        out, err = StringIO(), StringIO()
        keychain = keychain or RuntimeError("must not be read")
        with on(platform), patch.dict("os.environ", environ, clear=True), patch.object(mp, "build_opener") as opener, \
                patch.object(mp, "credentials", side_effect=[keychain]) as read, \
                patch.object(sys, "argv", ["mp_query.py", *argv]), patch.object(sys, "stderr", err), redirect_stdout(out):
            status = mp.main()
        self.keychain_reads = read.call_count
        opener.assert_not_called()
        return status, out.getvalue(), err.getvalue()

    def header(self, platform, environ, keychain=None):
        with on(platform), patch.dict("os.environ", environ, clear=True), \
                patch.object(mp, "credentials", return_value=keychain):
            return mp.auth_header()

    def test_linux_uses_the_environment_account(self):
        self.assertEqual(self.header("linux", FAKE_SA), "Basic c3ludGhldGljLXVzZXI6c3ludGhldGljLXNlY3JldA==")
        status, out, _ = self.run_cli(["auth-status"], "linux", FAKE_SA)
        self.assertEqual((status, self.keychain_reads), (0, 0))
        self.assertIn("environment", out)
        self.assertNotIn("synthetic", out)

    def test_linux_reads_the_env_file_and_names_it_as_the_source(self):
        with open(self.env_file, "w") as f:
            f.write("MIXPANEL_SA_USER=synthetic-user\nMIXPANEL_SA_SECRET=synthetic-secret\n")
        status, out, _ = self.run_cli(["auth-status"], "linux", {})
        self.assertEqual(status, 0)
        self.assertIn(".env.mixpanel", out)
        self.assertNotIn("synthetic", out)

    def test_half_an_account_names_the_missing_half(self):
        status, _, err = self.run_cli(["auth-status"], "linux", {"MIXPANEL_SA_USER": "synthetic-user"})
        self.assertEqual(status, 1)
        self.assertTrue(err.startswith("DATA_MISSING [credentials]"), err)
        self.assertIn("MIXPANEL_SA_SECRET is not set", err)

    def test_the_pair_comes_from_one_source(self):
        half_file = "MIXPANEL_SA_SECRET=synthetic-file-secret\n"
        full_file = "MIXPANEL_SA_USER=synthetic-user\nMIXPANEL_SA_SECRET=synthetic-secret\n"
        for environ, text in (({"MIXPANEL_SA_USER": "synthetic-user"}, half_file),   # two halves
                              ({"MIXPANEL_SA_USER": "synthetic-user"}, full_file),   # half beside a pair
                              (FAKE_SA, half_file),                                  # pair beside a half
                              ({}, half_file)):
            with self.subTest(environ=sorted(environ), file=text.count("=")):
                with open(self.env_file, "w") as f:
                    f.write(text)
                status, out, err = self.run_cli(["auth-status"], "linux", environ)
                self.assertEqual((status, out), (1, ""))
                self.assertIn("is not set", err)
                self.assertNotIn("synthetic", err)

    def test_two_env_files_do_not_make_one_pair(self):
        other = self.env_file + ".other"
        for path, line in ((self.env_file, "MIXPANEL_SA_USER=synthetic-user"),
                           (other, "MIXPANEL_SA_SECRET=synthetic-secret")):
            with open(path, "w") as f:
                f.write(line + "\n")
        with patch.object(mp_query, "env_file_paths", lambda: [self.env_file, other]):
            status, _, err = self.run_cli(["auth-status"], "linux", {})
        self.assertEqual(status, 1)
        self.assertIn("is not set", err)

    def test_no_account_is_data_missing_for_count_and_raw(self):
        for command in ("count", "raw"):
            status, out, err = self.run_cli([command, "--event", "e", "--start", "2026-12-08",
                                             "--end", "2026-12-08"], "linux", {"MIXPANEL_API_SECRET": "fake"})
            self.assertEqual((status, out), (1, ""))
            self.assertTrue(err.startswith("DATA_MISSING [credentials]"), err)
            self.assertIn("MIXPANEL_SA_USER", err)

    def test_macos_ignores_the_environment_and_reads_the_keychain(self):
        self.assertEqual(self.header("darwin", FAKE_SA, keychain=("k", "s")), "Basic azpz")
        status, out, _ = self.run_cli(["auth-status"], "darwin", FAKE_SA, keychain=("synthetic-k", "synthetic-s"))
        self.assertEqual(status, 0)
        self.assertIn("Keychain", out)
        self.assertNotIn("synthetic", out)


class NormalizationAndAudit(unittest.TestCase):
    def test_four_keys_preserve_cross_identity_event_time_and_unkeyed_rows(self):
        other_event = {**row(), "event": "another-event"}
        no_identity = row(identity=None)
        no_time = row(stamp=None)
        rows = [row(), row(), row(identity="another-actor"), row(stamp=STAMP + 1), other_event,
                no_identity, no_identity, no_time, no_time, row(insert=""), row(insert="")]
        args = arguments("count", "--basis", "four-key", "--split", "product", "--split", "client_domain")
        result = mp.summarized(rows, args, mp.get_window(args))
        self.assertEqual(result["count"], 10)
        self.assertEqual(result["rows_without_complete_key"], 6)
        self.assertEqual(result["retention_groups"], {"single": 3, "identical": 1})
        metrics = audit.distribution(rows)
        self.assertEqual(metrics["insert_ids_shared_across_distinct_ids"], 1)
        self.assertEqual(metrics["event_distinct_insert_triples_with_multiple_times"], 1)

    def test_winner_uses_api_receipt_not_processing_or_export_order(self):
        newest = row(**{mp.RECEIVED: STAMP + 100, mp.PROCESSED: STAMP + 200, "product": "new"})
        older = row(**{mp.RECEIVED: STAMP + 10, mp.PROCESSED: STAMP + 900, "product": "old"})
        self.assertEqual(mp.retained_candidates([newest, older]), ([newest], "latest_api_receipt"))
        self.assertEqual(mp.retained_candidates([older, newest]), ([newest], "latest_api_receipt"))
        missing = row(**{mp.PROCESSED: STAMP + 1, "product": "unplaced"})
        tied = deepcopy(newest)
        tied["properties"]["product"] = "tied"
        args = arguments("count", "--basis", "four-key", "--split", "product", "--split", "client_domain")
        for variants, method in (([newest, older, missing], "unresolved_missing_receipt"),
                                 ([older, newest, tied], "unresolved_receipt_tie")):
            out = mp.summarized(variants, args, mp.get_window(args))
            self.assertEqual(out["retention_groups"], {method: 1})
            self.assertEqual(out["groups"][0]["unresolved_splits"], ["product"])
            self.assertEqual(out["groups"][0]["dimensions"]["client_domain"], "site.example")
            self.assertEqual(out["count"], 1)

    def test_audit_compares_multisets_in_two_requests_without_identifiers_in_output(self):
        args = arguments("audit", start=mp.utc_string(STAMP), end=mp.utc_string(STAMP + 2))
        original = row(**{mp.RECEIVED: STAMP + 100})
        late = row(**{mp.RECEIVED: STAMP + 90_000_000, "product": "late", "$import": True})
        local = [original, late, original, row(client_domain="other.example")]
        remote = [late, original, original]
        with patch.object(mp, "get", side_effect=[raw_response(local), raw_response(remote)]) as get:
            report = audit.audit(args, "", mp.get_window(args))
        self.assertEqual(get.call_count, 2)
        params = [call.args[2] for call in get.call_args_list]
        self.assertNotIn("where", params[0])
        self.assertEqual(params[1].pop("where"), 'properties["client_domain"] == "site.example"')
        self.assertEqual(params[0], params[1])
        self.assertTrue(report["multiset"]["equal"])
        self.assertEqual(report["local_site"]["four_key_multiplicity_groups"], {3: 1})
        self.assertEqual(report["local_site"]["repeated_keys_with_multiple_api_receipt_times"], 1)
        self.assertEqual(report["local_site"]["api_receipt_delay_repeated_rows"]["1d_or_more"], 1)
        self.assertEqual(report["local_site"]["repeated_keys_with_import_flag"], 1)
        self.assertEqual(report["local_site"]["repeated_keys_with_property_conflict_excluding_receipt_and_processing"], 1)
        self.assertNotIn("site.example", json.dumps(report))
        self.assertNotIn("synthetic-insert", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
