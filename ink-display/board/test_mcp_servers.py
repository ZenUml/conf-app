"""The read-only MCP servers. All data here is synthetic."""
import asyncio
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from mcp_servers import payload
from store import Store

HAS_SDK = importlib.util.find_spec("mcp") is not None
SERVE = Path(__file__).resolve().parent / "mcp_servers/serve.py"
NOW = datetime(2026, 11, 6, 12, 0)
SECRET = ("Northwind", "northwind", "Jane Citizen", "Contoso", "/home/someone", "Basic abc")

WAITING = {"schema_version": 2, "count": 3, "oldest_days": 5, "read_errors": False, "evidence_expired": False,
           "generated_at": "2026-11-06T09:00:00+11:00", "checked_at": "2026-11-06T12:00", "errors": 0,
           "by_source": {"email": 2, "Northwind inbox": 1}, "note": "Northwind",
           "rows": [{"customer": "Northwind", "what": "Jane Citizen asked about export", "ask": "Reply to Northwind",
                     "kind": "reply", "source": "email", "days": 5, "marked": True},
                    {"customer": "Contoso", "what": "Contoso invoice", "ask": "Decide", "kind": "decision",
                     "source": "Northwind inbox", "days": 2, "marked": False},
                    {"customer": "Northwind", "what": "x", "ask": "y", "kind": "Northwind", "source": "email",
                     "days": 1, "marked": False}]}
SITES = {"funnel": {"now": [2, 1, None, 0, 0], "before": [1, 1, 1, 0, 0]},
         "funnel_status": {"now": [None, "lower_bound", "unknown", "not_observed", None], "before": [None] * 5},
         "window_labels": ["31 OCT–06 NOV", "24 OCT–30 OCT"], "tracked_since": "01 NOV", "forge_marketplace_only": True,
         "activity_observed_through": "2026-11-06T11:00:00+11:00", "partial": True,
         "install_error": "LITE: northwind refused", "activity_errors": {"lite": "Basic abc"},
         "rows": [{"product": "LITE", "name": "northwind", "place": "APAC / AU", "seats": "25",
                   "steps": [True, True, None, None, False], "recent": True},
                  {"product": "FULL", "name": "contoso trial", "place": "EMEA / Côte d'Ivoire", "seats": "1,200",
                   "steps": [None, None, None, None, None], "recent": False, "kept": True,
                   "confirmed_at": "2026-11-05T10:00:00+11:00"},
                  {"product": "Northwind", "name": "northwind paid", "place": "/home/someone", "seats": "Contoso",
                   "steps": ["Contoso"], "recent": True}]}
REVENUE = {"d30": "$1,000", "d90": "-$20", "ytd": "$9,999",
           "rows": [{"product": "FULL", "name": "northwind", "amount": "$12.50", "date": "1 Nov", "type": "Renewal",
                     "seats": "10 users"},
                    {"product": "LITE", "name": "Contoso", "amount": "Contoso", "date": "Contoso", "type": "Contoso",
                     "seats": ""},
                    {"product": "FULL", "name": "northwind", "amount": "-$1.00", "date": "2 Nov", "type": "Refund",
                     "seats": ""}]}
OTHER = {"tokens": {"cells": [{"name": "CLAUDE", "percent": "50%"}], "partial": True,
                    "errors": {"codex": "no log under /home/someone"}},
         "figmamcp": {"active_7d": 1}, "diagramly": {"daily": []}, "aws": {"today": "$1"}, "gcp": {"today": "$2"},
         "mixpanel": {"used": 3}}
ALL = {"waiting": WAITING, "sites": SITES, "revenue": REVENUE, **OTHER}


def write_cache(out: Path, when: datetime) -> None:
    store = Store(out / "cache")
    for name, data in ALL.items():
        store.save(name, data, when)


class PayloadTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        write_cache(self.out, NOW)

    def get(self, name, now=NOW):
        return payload.get(name, self.out, now)

    def assertNoSecrets(self, answer):
        text = json.dumps(answer, ensure_ascii=False)
        for secret in SECRET:
            self.assertNotIn(secret, text)

    def test_the_nine_sections_of_the_board(self):
        self.assertEqual(sorted(payload.SECTIONS), sorted(ALL))

    def test_waiting_keeps_counts_kinds_and_days_only(self):
        answer = self.get("waiting")
        self.assertNoSecrets(answer)
        data = answer["data"]
        self.assertEqual((data["count"], data["oldest_days"]), (3, 5))
        self.assertEqual(data["by_source"], {"email": 2, "other": 1})
        self.assertEqual(data["rows"][0], {"customer": "客户甲", "kind": "reply", "source": "email", "days": 5,
                                           "marked": True})
        self.assertEqual([row["customer"] for row in data["rows"]], ["客户甲", "客户乙", "客户甲"])
        self.assertEqual(data["rows"][2]["kind"], None)

    def test_waiting_is_stale_when_the_board_would_mark_it(self):
        self.assertFalse(self.get("waiting")["stale"])
        store = Store(self.out / "cache")
        for change in ({"generated_at": "2026-11-02T09:00:00+11:00"}, {"evidence_expired": True}, {"unavailable": True}):
            store.save("waiting", {**WAITING, **change}, NOW)  # the cache is new, the feed behind it is not good
            self.assertTrue(self.get("waiting")["stale"], change)

    def test_an_unavailable_feed_stays_unavailable(self):
        Store(self.out / "cache").save("waiting", {"unavailable": True, "checked_at": "2026-11-06T12:00"}, NOW)
        self.assertIs(self.get("waiting")["data"]["unavailable"], True)

    def test_sites_hides_names_and_error_text(self):
        answer = self.get("sites")
        self.assertNoSecrets(answer)
        data = answer["data"]
        self.assertEqual(data["funnel"], SITES["funnel"])
        self.assertEqual(data["funnel_status"], SITES["funnel_status"])
        self.assertEqual(data["window_labels"], SITES["window_labels"])
        self.assertIs(data["partial"], True)
        self.assertEqual([(r["name"], r["event"]) for r in data["rows"]],
                         [("站点甲", "install"), ("站点乙", "trial"), ("站点甲", "paid")])
        self.assertEqual([r["place"] for r in data["rows"][:2]], ["APAC / AU", "EMEA / Côte d'Ivoire"])
        self.assertEqual([r["seats"] for r in data["rows"][:2]], ["25", "1,200"])  # the sites reader writes a bare number
        self.assertEqual(data["rows"][1]["confirmed_at"], SITES["rows"][1]["confirmed_at"])
        self.assertEqual((data["rows"][2]["product"], data["rows"][2]["seats"], data["rows"][2]["steps"]),
                         (None, None, [None]))

    def test_sites_keeps_the_exact_zeros_of_a_week_with_no_new_site(self):
        funnel = {"now": [0] * 5, "before": [1, 1, 1, 0, 0]}
        statuses = {"now": [None, "exact", "exact", "exact", None], "before": [None] * 5}
        Store(self.out / "cache").save("sites", {**SITES, "funnel": funnel, "funnel_status": statuses}, NOW)
        data = self.get("sites")["data"]
        self.assertEqual((data["funnel"], data["funnel_status"]), (funnel, statuses))

    def test_revenue_keeps_amounts_and_hides_names(self):
        answer = self.get("revenue")
        self.assertNoSecrets(answer)
        data = answer["data"]
        self.assertEqual((data["d30"], data["d90"], data["ytd"]), ("$1,000", "-$20", "$9,999"))
        self.assertEqual(data["rows"][0], {"product": "FULL", "name": "站点甲", "amount": "$12.50", "date": "1 Nov",
                                           "type": "Renewal", "seats": "10 users"})
        self.assertEqual([r["name"] for r in data["rows"]], ["站点甲", "站点乙", "站点甲"])
        self.assertEqual(data["rows"][2]["amount"], "-$1.00")

    def test_tokens_drops_error_text(self):
        answer = self.get("tokens")
        self.assertNoSecrets(answer)
        self.assertEqual(answer["data"], {"cells": OTHER["tokens"]["cells"], "partial": True})

    def test_age_and_last_result(self):
        (self.out / "runs.jsonl").write_text("\n".join([
            json.dumps({"sections": {"gcp": "failed:CalledProcessError", "aws": "ok"}}),
            json.dumps({"sections": {"gcp": "cached", "aws": "cached"}}),
            "{ half a line"]))
        answer = self.get("gcp", NOW + timedelta(seconds=901))
        self.assertEqual((answer["fetched_at"], answer["stale"], answer["last_result"]),
                         (NOW.isoformat(), True, "failed:CalledProcessError"))
        self.assertEqual((self.get("aws")["stale"], self.get("aws")["last_result"]), (False, "ok"))
        self.assertIsNone(self.get("mixpanel")["last_result"])

    def test_no_cache(self):
        self.assertEqual(payload.get("aws", self.out / "nowhere", NOW),
                         {"available": False, "data": None, "fetched_at": None, "stale": True, "last_result": None})
        self.assertFalse((self.out / "nowhere").exists())  # reading creates nothing


@unittest.skipUnless(HAS_SDK, "the mcp SDK is not installed (mcp_servers/requirements.txt)")
class ProtocolTest(unittest.TestCase):
    """Each server over stdio, with HOME pointing at an empty directory: no credential can be read."""

    def test_nine_servers(self):
        from mcp import Client, StdioServerParameters

        with tempfile.TemporaryDirectory() as tmp:
            out, home = Path(tmp) / "out", Path(tmp) / "home"
            home.mkdir()
            now = datetime.now(ZoneInfo("Australia/Melbourne"))  # the renderer writes Melbourne time, on any host
            write_cache(out, now.replace(tzinfo=None))
            fresh = {**WAITING, "generated_at": now.isoformat(timespec="seconds")}
            Store(out / "cache").save("waiting", fresh, now.replace(tzinfo=None))

            async def call(name):
                server = StdioServerParameters(command=sys.executable, args=[str(SERVE), name],
                                               env={"HOME": str(home), "INK_BOARD_OUT": str(out)})
                async with Client(server) as client:
                    tools = [tool.name for tool in (await client.list_tools()).tools]
                    result = await client.call_tool(f"get_{name}", {})
                    return tools, result

            for name in payload.SECTIONS:
                with self.subTest(name):
                    tools, result = asyncio.run(call(name))
                    self.assertEqual(tools, [f"get_{name}"])
                    self.assertFalse(result.is_error)
                    answer = json.loads(result.content[0].text)
                    self.assertTrue(answer["available"])
                    self.assertFalse(answer["stale"])
                    for secret in SECRET:
                        self.assertNotIn(secret, result.model_dump_json())
            self.assertEqual(list(home.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
