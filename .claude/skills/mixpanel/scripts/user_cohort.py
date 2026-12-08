"""Stable per-user sampling cohort, a port of src/lib/decemberEmergencySampling.js.

December 2026 emergency sampling (docs/analytics/events-catalog.md) sends
`macro_viewed` and `page_editor_opened` only for users whose bucket is below
USER_COHORT_RATE. An analysis that joins those events with unsampled events
(insert_hint_*, macro_create_succeeded, ...) must restrict the unsampled side
to the same users, or the two sides have different denominators:

    from user_cohort import in_cohort
    exposed = [e for e in insert_hint_rows if in_cohort(e["user_account_id"])]

The bucket must match the browser exactly; the shared golden vectors in
tests/unit/fixtures/user-cohort-vectors.json are checked by both
tests/unit/decemberEmergencySampling.spec.ts and test_user_cohort.py.
"""

from __future__ import annotations

USER_COHORT_RATE = 0.1


def _utf16_units(s: str):
    data = s.encode("utf-16-le")
    for i in range(0, len(data), 2):
        yield data[i] | (data[i + 1] << 8)


def user_sample_bucket(user_id) -> float:
    """Bucket in [0, 1): FNV-1a over UTF-16 code units, murmur3 fmix32."""
    h = 0x811C9DC5
    for unit in _utf16_units(str(user_id)):
        h ^= unit
        h = (h * 0x01000193) & 0xFFFFFFFF
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & 0xFFFFFFFF
    h ^= h >> 16
    return h / 0x100000000


def in_cohort(user_id, rate: float = USER_COHORT_RATE) -> bool:
    """True when the user is in the stable cohort of share `rate`."""
    if not user_id:
        return False
    return user_sample_bucket(user_id) < rate


if __name__ == "__main__":
    import sys

    for arg in sys.argv[1:]:
        print(f"{arg}\t{user_sample_bucket(arg):.6f}\t{in_cohort(arg)}")
