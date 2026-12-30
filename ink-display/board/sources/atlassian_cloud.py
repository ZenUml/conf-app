"""REVENUE and NEW CUSTOMERS on a host with no node and no Forge CLI. Read-only, standard library.

The board's own revenue, sites and forge_installs logic runs unchanged. Only two inputs differ:
- the install list comes from Atlassian GraphQL (appInstallationsByApp, plus tenantContexts for host names)
  in place of `forge install list --json`, with the same count-before-and-after completeness check;
- conf-app files come from this checkout, and the Atlassian credentials from CONF_ENV_FILE.

The cloud ledger starts as a copy of the Mac's forge-installs.json when that is in the board home; the original is
never written. Without it, the first read is a baseline: no existing site counts as new, and windows before it are
unknown. A newer copy from the Mac replaces the cloud ledger only when the cloud one is deleted first.
Macro activity (Opened / Created / Active) is read from the dashboard API with the token in the board home's
macro-dashboard.env, into a copy of the Mac's cache; the Mac files are never written.

Output holds customer data: it goes to ink-display/.cloud-out/ (ignored by Git, owner-only) and only totals print.
Not registered in FETCHERS. Run from ink-display/board: python3 -m sources.atlassian_cloud
"""
from __future__ import annotations

import base64
import functools
import json
import os
import shutil
import urllib.request
from pathlib import Path

from . import forge_installs, macro_feed, marketplace, revenue, sites

REPO = Path(__file__).resolve().parents[3]
OUT = REPO / "ink-display/.cloud-out"
ENV_FILE = os.environ.get("CONF_ENV_FILE", str(Path.home() / "team-projects/conf-app/.env.forge.local"))
LIST_QUERY = """query boardInstalls($filter: AppInstallationsByAppFilter!, $after: String) {
  ecosystem { appInstallationsByApp(filter: $filter, first: 100, after: $after) {
    nodes { id installationContext createdAt appEnvironment { type } } pageInfo { hasNextPage endCursor } } } }"""
HOSTS_QUERY = "query boardHosts($ids: [ID!]) { tenantContexts(cloudIds: $ids) { cloudId hostName } }"
BATCH = 20  # tenantContexts refuses more
MAC_LEDGER = forge_installs.LEDGER_PATH

created: dict[str, str] = {}  # installation id -> createdAt, filled by list_installs


def configure() -> None:
    skills = REPO / ".claude/skills"
    marketplace.CONF_APP = str(REPO)
    marketplace.MP_REPORT = str(skills / "marketplace/scripts/mp_report.py")
    marketplace.ENV_FILE = ENV_FILE
    forge_installs.REGISTRY = skills / "customer-data/products.json"
    forge_installs.CHECK = skills / "forge-installs/scripts/check.py"


def graphql(query: str, variables: dict) -> dict:
    creds = forge_installs.credentials(marketplace.ENV_FILE)
    auth = base64.b64encode(f"{creds['FORGE_EMAIL']}:{creds['FORGE_API_TOKEN']}".encode()).decode()
    request = urllib.request.Request(forge_installs.GRAPHQL, json.dumps({"query": query, "variables": variables}).encode(),
                                     {"Authorization": f"Basic {auth}", "Content-Type": "application/json",
                                      "User-Agent": "forge-install-count"})
    with urllib.request.urlopen(request, timeout=30) as response:
        answer = json.load(response)
    if answer.get("errors") or not answer.get("data"):
        raise RuntimeError("Atlassian GraphQL answered with errors")
    return answer["data"]


def list_installs(product: dict, query=graphql) -> str:
    """The `forge install list --json` fields the board reads: [{id, environment, site}], all environments."""
    nodes, after = [], None
    scope = {"apps": {"ids": [f"ari:cloud:ecosystem::app/{product['forge_app_id']}"]}}
    while True:
        page = query(LIST_QUERY, {"filter": scope, "after": after})["ecosystem"]["appInstallationsByApp"]
        nodes += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            break
        after = page["pageInfo"]["endCursor"]
    clouds = sorted({n["installationContext"].rsplit("/", 1)[-1] for n in nodes})
    hosts = {}
    for i in range(0, len(clouds), BATCH):
        for item in query(HOSTS_QUERY, {"ids": clouds[i:i + BATCH]})["tenantContexts"]:
            if item and item.get("hostName"):
                hosts[item["cloudId"]] = item["hostName"]
    rows = []
    for n in nodes:
        host = hosts.get(n["installationContext"].rsplit("/", 1)[-1])
        if not host:
            raise RuntimeError("an installation has no host name")  # never save a partial list
        created[n["id"]] = n["createdAt"]
        rows.append({"id": n["id"], "environment": n["appEnvironment"]["type"].lower(), "site": host})
    return json.dumps(rows)


def save(name: str, data) -> None:
    path = OUT / f"{name}.json"
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as out:
        json.dump(data, out, indent=1)


def fetch_revenue() -> dict:
    return revenue.fetch()


def fetch_sites(ledger: Path = OUT / "forge-installs.json") -> dict:
    if not ledger.exists() and MAC_LEDGER.exists():
        shutil.copyfile(MAC_LEDGER, ledger)
        ledger.chmod(0o600)
    feed = ledger.parent / "macro-feed.json"  # the reader writes its cache, so it gets a copy
    if not feed.exists() and macro_feed.CACHE.exists():
        shutil.copyfile(macro_feed.CACHE, feed)
        feed.chmod(0o600)
    return sites.fetch(forge=lambda: forge_installs.observe(run=list_installs, path=ledger),
                       feed_loader=functools.partial(macro_feed.load, path=feed))


def main() -> None:
    configure()
    OUT.mkdir(mode=0o700, exist_ok=True)
    money = fetch_revenue()
    save("revenue", money)
    print("revenue", {k: money[k] for k in ("d30", "d90", "ytd")}, "rows", len(money["rows"]))
    new = fetch_sites()
    save("sites", new)
    print("sites", "funnel", new["funnel"], "rows", len(new["rows"]), "tracked_since", new.get("tracked_since"),
          "partial", new.get("partial", False), new.get("install_error", ""))


if __name__ == "__main__":
    main()
