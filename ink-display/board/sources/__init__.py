"""Data sources for the board. Each module has fetch() returning one section's JSON (see ../DESIGN.md)."""
from . import aws, diagramly, figmamcp, gcp, mixpanel, revenue, sites, tokens, waiting

FETCHERS = {"tokens": tokens.fetch, "sites": sites.fetch, "revenue": revenue.fetch, "gcp": gcp.fetch, "aws": aws.fetch,
            "waiting": waiting.fetch, "figmamcp": figmamcp.fetch, "diagramly": diagramly.fetch,
            "mixpanel": mixpanel.fetch}  # preserve the independent billing history, not a screen panel
