#!/usr/bin/env python3
"""Read CustomContent of ONE site without showing a row that may be of another site.

Prints one read-only SQL statement; it does not connect to anything. Send the statement with your D1 access:

    python3 scripts/site-proof/site_proof.py newest-diagrams --cloud-id <cloudId> --app-id <appId> [--content-id <id>]
    python3 scripts/site-proof/site_proof.py count-by-space  --cloud-id <cloudId> --app-id <appId>

The rule is in unproven.sql, the reasons in reasons.json.
"""
import argparse
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
REASONS = json.loads((HERE / "reasons.json").read_text())


def _sql(name):
    return re.sub(r"^--.*\n", "", (HERE / name).read_text(), flags=re.M).strip()


# For a CustomContent row `c`: a code of REASONS, or NULL when the row may be shown as a row of the site c.cloudId.
UNPROVEN = _sql("unproven.sql")
# The same for an ArchitectureTokenOccurrence row `c`: a save wrote the cloudId of its own site, the batch tool did not.
TOKEN_UNPROVEN = "CASE WHEN c.runId GLOB 'save:[0-9]*' THEN NULL ELSE 'batch-indexed' END"


# Not macroUuid and diagramType: a save without them keeps the old values, which can be of another site.
COLUMNS = ("contentId", "type", "latestVersionNumber", "body", "createdAt", "appId", "spaceId", "title", "pageId", "status", "cloudId")


def newest_diagrams(cloud_id, app_id, content_id=None):
    """Proven rows, newest first. `withheld` is on every row, and there is one row with only `withheld` when nothing is proven.
    `v1CreatedAt` is empty when version 1 is missing or has the date of another diagram.
    A row has no macroUuid and no diagramType, see COLUMNS."""
    only = f" AND c.contentId = '{content_id}'" if content_id else ""
    return f"""WITH checked AS (
  SELECT c.contentId, c.appId, {UNPROVEN} AS reason
  FROM CustomContent c WHERE c.cloudId = '{cloud_id}' AND c.appId = '{app_id}' AND c.status = 'current'{only}
)
SELECT w.withheld, {', '.join(f'cc.{name}' for name in COLUMNS)}, v1.createdAt AS v1CreatedAt
FROM (SELECT json_group_object(reason, n) AS withheld FROM (SELECT reason, count(*) AS n FROM checked WHERE reason IS NOT NULL GROUP BY reason)) w
LEFT JOIN checked ON checked.reason IS NULL
LEFT JOIN CustomContent cc ON cc.contentId = checked.contentId AND cc.appId = checked.appId
LEFT JOIN CustomContentVersion v1 ON v1.contentId = cc.contentId AND v1.appId = cc.appId AND v1.versionNumber = 1
  AND abs(unixepoch(v1.createdAt) - unixepoch(cc.createdAt)) <= 5
ORDER BY cc.createdAt DESC, cc.contentId DESC"""


def count_by_space(cloud_id, app_id):
    """Per space: `diagrams` proven to be of the site, and `withheld`, which may be of this site or another."""
    return f"""SELECT spaceId, sum(reason IS NULL) AS diagrams, sum(reason IS NOT NULL) AS withheld FROM (
  SELECT c.spaceId, {UNPROVEN} AS reason FROM CustomContent c WHERE c.cloudId = '{cloud_id}' AND c.appId = '{app_id}'
) GROUP BY spaceId ORDER BY diagrams DESC, spaceId"""


def _checked(pattern):
    def check(value):
        if not re.fullmatch(pattern, value):
            raise argparse.ArgumentTypeError("not a valid ID")
        return value
    return check


def main(argv=None):
    uuid = _checked(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("query", choices=("newest-diagrams", "count-by-space"))
    parser.add_argument("--cloud-id", type=uuid, required=True)
    parser.add_argument("--app-id", type=uuid, required=True)
    parser.add_argument("--content-id", type=_checked(r"[0-9]{1,30}"), help="newest-diagrams: only this diagram")
    args = parser.parse_args(argv)
    if args.query == "newest-diagrams":
        print(newest_diagrams(args.cloud_id, args.app_id, args.content_id))
    elif args.content_id:
        parser.error("--content-id is only for newest-diagrams")
    else:
        print(count_by_space(args.cloud_id, args.app_id))


if __name__ == "__main__":
    main()
