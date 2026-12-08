"""December 2026 emergency sampling boundary for Mixpanel reports.

Source of truth for the rates: src/lib/decemberEmergencySampling.js and
docs/analytics/events-catalog.md ("December 2026 emergency sampling"). The
extra sampling is in force from the production release of PR #1401 (on or after
2026-12-04) to 2027-01-01T00:00Z. Before the release day nothing changes.

Rules for a report that spans the boundary:
- totals: sum 1/sample_rate per event (WEIGHT_JS / weight()), never raw rows;
- exact user counts and per-macro coverage after the boundary are not comparable
  with before: cohort-sampled events (macro_viewed, page_editor_opened) carry
  only 10% of users, and the rest of the sampled events lose users at random;
- experiment arms: restrict both arms to the same cohort (user_cohort.in_cohort)
  so they share one denominator.

macro_viewed left the cohort again in the release after PR #1401 (owner ruling
2026-12-04: no sampling beyond its per-day dedupe). Its cohort span is only the
days between those two releases; the note below still names it for any December
window, so check the release dates in docs/analytics/events-catalog.md.
"""

from __future__ import annotations

import datetime as _dt

WINDOW_START = _dt.date(2026, 12, 1)   # code window; the effective day is the release day
WINDOW_END = _dt.date(2027, 1, 1)      # exclusive

COHORT_SAMPLED = {"macro_viewed", "page_editor_opened"}
OCCURRENCE_SAMPLED = {
    "title_draft_requested",          # pending / no_diagram only
    "agent_link_mcp_button_shown",    # toolbar / more_menu only
    "macro_icon_requested",
    "png_export_state_changed",
    "related_diagrams_lookup_succeeded",
    "related_token_indicators_shown",
    "diagram_audience_registration_succeeded",
}
AFFECTED = COHORT_SAMPLED | OCCURRENCE_SAMPLED

# JQL reducer body: weight of one event. Use with mixpanel.reducer.sum(...).
WEIGHT_JS = (
    "function(e){var r=Number(e.properties.sample_rate);"
    "return r>0&&r<=1?1/r:1;}"
)


def weight(props: dict) -> float:
    """Python twin of WEIGHT_JS."""
    try:
        r = float(props.get("sample_rate"))
    except (TypeError, ValueError):
        return 1.0
    return 1.0 / r if 0 < r <= 1 else 1.0


def _as_date(d) -> _dt.date:
    if isinstance(d, _dt.datetime):
        return d.date()
    if isinstance(d, _dt.date):
        return d
    return _dt.date.fromisoformat(str(d)[:10])


def boundary_note(events, from_date, to_date) -> str | None:
    """A one-line warning when [from_date, to_date] overlaps the window for any
    affected event, else None."""
    hit = sorted(set(events) & AFFECTED)
    if not hit:
        return None
    if _as_date(to_date) < WINDOW_START or _as_date(from_date) >= WINDOW_END:
        return None
    cohort = sorted(set(hit) & COHORT_SAMPLED)
    parts = [
        "NOTE: December 2026 emergency sampling overlaps this window for "
        + ", ".join(hit) + ".",
        "Totals need sum(1/sample_rate).",
    ]
    if cohort:
        parts.append(
            ", ".join(cohort) + ": only a stable 10% user cohort reports, so user counts and"
            " per-macro coverage from the release day are not comparable with before."
        )
    parts.append("See docs/analytics/events-catalog.md.")
    return " ".join(parts)
