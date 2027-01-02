"""Render the reMarkable board: a 1404x1872 grayscale page built from five section dicts.

Geometry follows DESIGN.md. Live data varies, so text is shortened with "…" or wrapped, never asserted.
"""
from __future__ import annotations

import io
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from sources.waiting import inbox_stale

WIDTH, HEIGHT = 1404, 1872
GRAY = 0x44
RAIL = 0x22  # side tabs: 0x44 reads too light on the panel
FONT_FILE = Path(__file__).resolve().parent / "fonts" / "Inter.ttf"

L, R = 56, 1348
COL2, DIV = 728, 704
BADGE = 34
MAX_SERVER_ROWS = 10  # cloud table: five rows, or two columns of five
LETTER = {"LITE": "L", "FULL": "F", "BOTH": "B", "DIAGRAMLY": "D", "ASYNCAPI": "A"}

# name -> (label, top, height)
SECTIONS = {
    "tokens": ("TOKENS", 0, 210),
    "signals": ("SIGNALS", 210, 353),
    "sites": ("NEW CUSTOMERS", 563, 330),
    "revenue": ("REVENUE", 893, 436),
    "aws": ("AWS", 1329, 403),
    "gcp": ("GCP", 1732, 140),  # left half: cost summary; right half: Mixpanel event burn-down
}

_fonts: dict = {}


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    key = (size, bold)
    if key not in _fonts:
        f = ImageFont.truetype(str(FONT_FILE), size)
        f.set_variation_by_name("Bold" if bold else "Regular")
        _fonts[key] = f
    return _fonts[key]


# Inter has no CJK glyphs; text with CJK characters (customer asks can be Chinese) is drawn and measured with
# a macOS system font instead. Index 0 = W3, 1 = W6 in the Hiragino Sans GB collection.
CJK_FONT = Path("/System/Library/Fonts/Hiragino Sans GB.ttc")


def font_for(value, size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    if CJK_FONT.exists() and any(ord(ch) >= 0x2E80 for ch in str(value)):
        key = ("cjk", size, bold)
        if key not in _fonts:
            _fonts[key] = ImageFont.truetype(str(CJK_FONT), size, index=1 if bold else 0)
        return _fonts[key]
    return font(size, bold)


def tlen(value: str, size: int, bold: bool = False) -> float:
    return font_for(value, size, bold).getlength(value)


def fit(value: str, size: int, bold: bool, width: float) -> str:
    """Cut with an ellipsis when the text is wider than `width`."""
    value = str(value)
    if tlen(value, size, bold) <= width:
        return value
    while value and tlen(value.rstrip() + "…", size, bold) > width:
        value = value[:-1]
    return value.rstrip() + "…"


def wrap(value: str, size: int, width: float, max_lines: int = 2) -> list[str]:
    lines, current = [], ""
    for word in str(value).split():
        trial = f"{current} {word}".strip()
        if tlen(trial, size) <= width or not current:
            current = trial
        else:
            lines.append(current)
            current = word
    lines.append(current)
    if len(lines) > max_lines:
        lines = lines[:max_lines - 1] + [fit(" ".join(lines[max_lines - 1:]), size, False, width - 1)]
    return [fit(line, size, False, width) for line in lines]


class Canvas:
    def __init__(self):
        self.image = Image.new("L", (WIDTH, HEIGHT), 255)
        self.d = ImageDraw.Draw(self.image)

    def text(self, x, y, value, size=24, bold=False, fill=0, anchor="ls"):
        self.d.text((x, y), str(value), font=font_for(value, size, bold), fill=fill, anchor=anchor)

    def rect(self, x, y, w, h, fill=0, outline=None, width=2):
        self.d.rectangle((round(x), round(y), round(x + w) - 1, round(y + h) - 1), fill=fill,
                         outline=outline, width=width)

    def hline(self, x0, x1, y, w=2):
        self.rect(x0, y - w // 2, x1 - x0, w)

    def vline(self, x, y0, y1, w=2):
        self.rect(x - w // 2, y0, w, y1 - y0)

    def tab(self, top, height, label):
        self.rect(0, top, 40, height, fill=RAIL)
        spacing = 3
        size = 24
        while size > 14:
            width = sum(tlen(c, size, True) + spacing for c in label) - spacing
            if width <= height - 16:
                break
            size -= 2
        tmp = Image.new("L", (int(height), 40), RAIL)
        td = ImageDraw.Draw(tmp)
        x = (height - width) / 2
        for c in label:
            td.text((x, 29), c, font=font(size, True), fill=255, anchor="ls")
            x += tlen(c, size, True) + spacing
        self.image.paste(tmp.rotate(90, expand=True), (0, int(top)))

    def badge(self, x, baseline, product):
        y = baseline - 27
        self.rect(x, y, BADGE, BADGE, fill=255, outline=0, width=2)
        self.text(x + BADGE / 2, baseline - 2, LETTER.get(product, str(product)[:1].upper()), 24, True,
                  anchor="ms")


def _icon_reset(d, x, y):
    d.arc((x + 2, y + 4, x + 17, y + 19), start=20, end=290, fill=0, width=3)
    d.polygon([(x + 13, y), (x + 19, y + 6), (x + 10, y + 9)], fill=0)


def _chart(c: Canvas, cell, x0):
    """Chart box x0+170 .. x0+CELL_WIDTH, y 36..152, with the even-use diagonal and the usage curve."""
    cx0, cx1, top, bottom = x0 + 170, x0 + CELL_WIDTH, 36, 152
    for guide in (top, (top + bottom) // 2):
        for gx in range(cx0, cx1, 8):
            c.d.point((gx, guide), fill=170)
    for x in range(cx0, cx1, 12):
        end = min(x + 6, cx1)
        at = lambda v: top + (v - cx0) * (bottom - top) / (cx1 - cx0)
        c.d.line((x, at(x), end, at(end)), fill=0, width=3)  # PIL width 2 is 1-2 px on this slope
    c.d.line((cx0, 155, cx1, 155), fill=0, width=2)
    levels = list(cell.get("chart") or [])
    peak = cell.get("max") or 50
    n = max(len(levels), 2)
    pts = [(cx0 + i * (cx1 - cx0) / (n - 1), bottom - min(max(v, 0), peak) * (bottom - top) / peak)
           for i, v in enumerate(levels) if v is not None]
    if len(pts) == 1:
        px, py = pts[0]
        c.d.rectangle((px - 2, py - 2, px + 2, py + 2), fill=0)
    elif pts:
        c.d.line(pts, fill=0, width=4, joint="curve")


STALE_AFTER = 30 * 60


def updated_label(sampled_at, now: datetime) -> tuple[str, bool]:
    """Last sample time as local HH:MM; over 30 minutes old it gets a STALE prefix."""
    if sampled_at is None:
        return "", False
    when = datetime.fromtimestamp(sampled_at)
    if (now - when).total_seconds() > STALE_AFTER:
        return f"STALE {when:%H:%M}", True
    return f"{when:%H:%M}", False


CELL_X, CELL_WIDTH = (56, 436, 816), 340  # the three providers; the chart is the part from x0+170
COLUMN_L, COLUMN_R = 1178, 1364  # battery, then the disks
# Inside of the battery outline (x 1301..1356) less a 2 px gap on each side: 100% fills it all.
BATTERY_FILL_MAX = 46
# label, value baseline. The "not updating" banner covers y 0..95, so both rows start below it.
DISK_ROWS = (("CLOUD", 124), ("MAC", 176))


def _draw_disk(c: Canvas, label: str, y: int, row: dict):
    """Value line: label left, free space right, boxed when low and inverted when critical. Below: the words."""
    gb, level = row.get("gb"), row.get("level")
    value = "— GB" if gb is None else f"{gb} GB"
    width = COLUMN_R - COLUMN_L
    size, label_size = 26, 18
    if tlen(label, label_size, True) + 12 + tlen(value, size, True) > width - 6:
        size, label_size = 22, 16
    while size > 16 and tlen(label, label_size, True) + tlen(value, size, True) > width - 16:
        size -= 1  # a number is never cut short
    box = tlen(value, size, True) + 10
    if level == "critical":
        c.rect(COLUMN_R - box, y - 25, box, 32, fill=0)
    elif level == "low":
        c.rect(COLUMN_R - box, y - 25, box, 32, fill=255, outline=0, width=3)
    c.text(COLUMN_L, y, label, label_size, True)
    c.text(COLUMN_R - 5, y, value, size, True, fill=255 if level == "critical" else 0, anchor="rs")
    words = ["NO DATA"] if gb is None else ([level.upper()] if level else []) + (
        [f"STALE {row['stale']}"] if row.get("stale") else [])
    if words:
        line, size = "  ".join(words), 18
        while size > 14 and tlen(line, size, True) > width:
            size -= 1
        c.text(COLUMN_R, y + 24, line, size, True, anchor="rs")


def draw_header(c: Canvas, data, battery, now: datetime, cloud_disk: dict | None = None,
                mac_disk: dict | None = None):
    """The disk rows are disks.py's; a source that is not given has no row."""
    cells = list((data or {}).get("cells") or [])
    for x0, cell in zip(CELL_X, cells):
        c.text(x0, 49, fit(cell.get("name", ""), 24, True, 160), 24, True)
        c.text(x0 - 2, 110, fit(cell.get("percent", ""), 60, True, 166), 60, True)
        c.text(x0, 145, fit(cell.get("countdown", ""), 24, False, 160), 24)
        _icon_reset(c.d, x0, 158)
        c.text(x0 + 28, 177, fit(cell.get("reset", ""), 24, False, 140), 24)
        label, _ = updated_label(cell.get("sampled_at"), now)
        if label:  # right edge of the chart, on the reset row
            c.text(x0 + CELL_WIDTH, 177, label, 24, True, anchor="rs")
        _chart(c, cell, x0)
    for x in (416, 796, 1167):
        c.vline(x, 30, 178)
    if battery is not None:
        c.rect(1301, 32, 56, 26, fill=255, outline=0, width=3)
        c.rect(1359, 39, 5, 12, fill=0)
        fill = round(BATTERY_FILL_MAX * max(0, min(100, battery)) / 100)
        if fill:
            c.rect(1306, 37, fill, 16, fill=0)
    for (label, y), row in zip(DISK_ROWS, (cloud_disk, mac_disk)):
        if row is not None:
            _draw_disk(c, label, y, row)


def place_label(place: str, width: float) -> str:
    """Region and country shortcode, already like `Americas / US`, cut only if the row is narrower."""
    text = str(place or "")
    if not text or width <= 24:
        return ""
    return text if tlen(text, 24) <= width else fit(text, 24, False, width)


def draw_name_place_seats(c: Canvas, nx, baseline, width, name, place, seats):
    """Name, then region/country, then the seat count. `width` ends before the next element.

    The seat count is never shortened. Name and place share what remains: both stay whole when
    they fit, otherwise the name keeps about half and the place takes the rest, each with an ellipsis.
    """
    seats = str(seats or "")
    place = str(place or "")
    seat_w = tlen(seats, 24, True) + 10 if seats else 0
    budget = max(0.0, width - seat_w)
    name_w = tlen(str(name), 30, True)
    place_w = tlen(place, 24) + 10 if place else 0
    if place and name_w + place_w > budget and budget > 40:
        name_keep = min(name_w, max(100.0, budget * 0.5))
        place_keep = budget - name_keep
    else:
        name_keep, place_keep = budget, max(0.0, budget - name_w)
    shown = fit(str(name), 30, True, name_keep)
    place_text = place_label(place, place_keep - 10) if place and place_keep > 24 else ""
    c.text(nx, baseline, shown, 30, True)
    x = nx + tlen(shown, 30, True)
    if place_text:
        c.text(x + 10, baseline, place_text, 24)
        x += tlen(place_text, 24) + 10
    if seats:
        c.text(x + 10, baseline, seats, 24, True)


def draw_customers(c: Canvas, data, top):
    rows = list((data or {}).get("rows") or [])[:5]
    x, right = L, DIV - 24
    for i, row in enumerate(rows):
        b = top + 54 + i * 90
        c.badge(x, b, row.get("product", ""))
        nx = x + BADGE + 14
        status = fit(row.get("status", ""), 24, False, 230)
        sw = tlen(status, 24)
        draw_name_place_seats(c, nx, b, right - sw - 24 - nx, row.get("name", ""),
                              row.get("place", ""), row.get("seats") or "")
        c.text(right, b, status, 24, anchor="rs")
        c.text(x, b + 38, fit(row.get("note", ""), 24, False, right - x), 24)
    c.vline(DIV, top + 22, top + 476 - 22)



def checked_text(data):
    try:
        when = datetime.fromisoformat((data or {}).get("checked_at"))
        if when.tzinfo is not None:
            when = when.astimezone()
        return f"Checked {when:%d %b %H:%M}"
    except (TypeError, ValueError):
        return "Checked —"


def draw_credits(c: Canvas, data, top, stale=False):
    """Compact AWS card above the Fullscreen follow-up list."""
    data = data or {}
    width = R - COL2
    c.text(COL2, top + 44, "AWS ACTIVATE / CREDITS", 24, True)
    status = data.get("status") or "UNAVAILABLE"
    c.text(COL2, top + 81, fit(status, 36, True, 285), 36, True)
    if data.get("requested_amount"):
        c.text(R, top + 81, fit("REQUESTED " + data["requested_amount"], 24, False, 310), 24, anchor="rs")
    if status == "PENDING":
        c.text(COL2, top + 113, "7–10 business days · No action required", 24)
    c.text(COL2, top + 139, checked_text(data) + (" · CACHE STALE" if stale else ""), 20, fill=GRAY)
    c.hline(COL2, R, top + 154)


def draw_fullscreen(c: Canvas, data, top, stale=False):
    data = data or {}
    width = R - COL2
    if not data:
        c.text(COL2, top + 188, "FULLSCREEN · UNAVAILABLE", 24, True)
        return
    title = f"{data.get('site', '')} / FULLSCREEN"
    counts = f"{data.get('active', 0)} active · {data.get('expired', 0)} expired"
    c.text(COL2, top + 188, fit(title, 24, True, 330), 24, True)
    c.text(R, top + 188, counts, 24, anchor="rs")
    rows = list(data.get("rows") or [])
    if not rows:
        c.text(COL2, top + 224, "No requests recorded", 24)
    for i, row in enumerate(rows[-4:]):
        baseline = top + 224 + i * 50
        left = f"{row.get('requested', '—')} {row.get('space', '')} {row.get('id', '')}"
        grant = row.get('grant', 'UNKNOWN')
        right = (f"TEMP to {row.get('expires', '—')}" if grant == 'ACTIVE' else
                 f"TEMP EXPIRED {row.get('expires', '—')}" if grant == 'EXPIRED' else f"TEMP {grant}")
        c.text(COL2, baseline, fit(left, 24, False, width - tlen(right, 24, True) - 12), 24)
        c.text(R, baseline, right, 24, True, anchor="rs")
        reply = row.get("mail", "Reply not recorded")
        if row.get("mail_at"):
            reply += " · " + row["mail_at"]
        c.text(COL2, baseline + 25, fit(reply, 24, False, width), 24, "BOUNCED" in reply or "FAILED" in reply)
    recorded = data.get("outcomes_recorded", 0)
    footer = f"Follow-up outcomes: {recorded} recorded" if recorded else "Follow-up outcome not recorded"
    if len(rows) > 4:
        footer += f" · showing latest 4/{len(rows)}"
    c.text(COL2, top + 426, fit(footer, 20, False, width), 20, fill=GRAY)
    c.text(COL2, top + 450, checked_text(data) + (" · CACHE STALE" if stale else ""), 20, fill=GRAY)


FUNNEL_FIRST, FUNNEL_PITCH = 92, 52  # five funnel steps: bar rows 52 px apart (was 64)
CONFIRMED_FRESH = timedelta(minutes=65)  # the hourly refresh plus the time of one pass
SITE_ROWS = 5  # latest sites on the right (was 7)


def bound_label(count, space, size):
    value = f"≥{count}"
    if tlen(value, size, True) <= space:
        return value
    for divisor, suffix in ((10**12, "T"), (10**9, "B"), (10**6, "M"), (10**3, "k")):
        if count >= divisor:
            whole = count // divisor
            value = f"≥{whole}{suffix}"
            if tlen(value, size, True) <= space:
                return value
    digits = str(count)
    return f"≥{digits[0]}e{len(digits) - 1}"


def activity_bound(count, installed):
    rate = f"≥{100 * count // installed}%" if installed and count <= installed else "—"
    suffix = f" ({rate})"
    width = 140
    minimum_size = 18
    count_label = bound_label(count, width - tlen(suffix, minimum_size, True), minimum_size)
    value = count_label + suffix
    size = 24
    while size > minimum_size and tlen(value, size, True) > width:
        size -= 1
    return value, size


def confirmed_label(row: dict, now: datetime) -> str:
    """"B as of 13:00" (or "B as of 1 Dec") for a B that the last hourly refresh did not confirm, else ""."""
    try:
        at = datetime.fromisoformat(row["confirmed_at"])
    except (KeyError, TypeError, ValueError):
        return ""
    now = now.astimezone(at.tzinfo)
    if not row.get("kept") and now - at <= CONFIRMED_FRESH:
        return ""
    return f"B as of {at:%H:%M}" if at.date() == now.date() else f"B as of {at.day} {at:%b}"


def draw_sites(c: Canvas, data, top, now: datetime | None = None):
    drawn_at = now or datetime.now()
    data = data or {}
    lb = top + 46
    current, previous = data.get("window_labels", ("THIS WEEK", "WEEK BEFORE"))
    c.rect(L, lb - 15, 32, 14)
    c.text(L + 42, lb, current, 24)
    lx = L + 66 + tlen(current, 24)
    c.rect(lx, lb - 8, 32, 5, fill=0x77)
    c.text(lx + 42, lb, previous, 24)
    funnel = data.get("funnel") or {}
    now, before = list(funnel.get("now") or []), list(funnel.get("before") or [])
    steps = ["1 Installed", "2 Opened", "3 Created", "4 Active 3d+", "5 Commercial"]
    status = data.get("funnel_status") or {}
    now_status, before_status = status.get("now", []), status.get("before", [])
    x0 = 230
    peak = max([1] + [v for v in now + before if v is not None])
    unit = 270 / peak
    for j, label in enumerate(steps):
        b = top + FUNNEL_FIRST + j * FUNNEL_PITCH
        n = now[j] if j < len(now) else None
        p = before[j] if j < len(before) else None
        current_state = now_status[j] if j < len(now_status) else None
        previous_state = before_status[j] if j < len(before_status) else None
        c.text(L, b, label, 24)
        if p:
            width = max(1, p * unit)
            c.rect(x0, b + 1, width, 5, fill=0x77)
            if previous_state == "lower_bound":
                previous_x = x0 + width + 5
                c.text(previous_x, b + 7, bound_label(p, 544 - previous_x, 13), 13, True, fill=0x66)
        elif previous_state in ("not_observed", "unknown"):
            c.text(x0, b + 7, "Not seen" if previous_state == "not_observed" else "—", 13, False, fill=0x66)
        if n:
            c.rect(x0, b - 19, max(1, n * unit), 16)
        if current_state == "lower_bound":
            value, size = activity_bound(n, now[0])
            c.text(550, b, value, size, True)
        elif current_state == "not_observed":
            c.text(550, b, "Not seen", 24, fill=GRAY)
        elif n is None:
            c.text(550, b, "—", 24, fill=GRAY)
        else:
            value = f"{n} ({round(100 * n / now[0])}%)" if j and n and now[0] else str(n)
            c.text(550, b, fit(value, 24, bool(n), 140), 24, bool(n), fill=0 if n else GRAY)
    box, gap = 24, 8
    bx0 = R - 5 * box - 4 * gap
    rows = list(data.get("rows") or [])[:SITE_ROWS]
    since = data.get("tracked_since")  # install ledger younger than 60 days: the list starts at its baseline
    c.text(COL2, top + 32, f"{f'SINCE {since}' if since else '60 DAYS'} / {len(rows)} LATEST SITES", 20, True)
    for j in range(5):
        c.text(bx0 + j * 32 + 12, top + 32, str(j + 1), 20, True, anchor="ms")
    for i, row in enumerate(rows):
        b = top + 68 + i * 52
        c.badge(COL2, b, row.get("product", ""))
        nx = COL2 + BADGE + 14
        c.text(nx, b, fit(row.get("name", ""), 24, True, bx0 - 24 - nx), 24, True)
        seats = f"{row['seats']} seats" if row.get("seats") else "seats —"
        detail = " · ".join(v for v in (row.get("place"), seats) if v)
        age = confirmed_label(row, drawn_at)
        if age:  # shorten the place, never the age
            age = " · " + age
        c.text(nx, b + 24, fit(detail, 20, False, bx0 - 24 - nx - tlen(age, 20)) + age, 20)
        reached = list(row.get("steps") or [])
        for j in range(5):
            x = bx0 + j * (box + gap)
            if j < len(reached) and reached[j]:
                c.rect(x, b - 22, box, box)
            elif j < len(reached) and reached[j] is None:  # unknown: outline with a dash
                c.rect(x, b - 22, box, box, fill=255, outline=0, width=1)
                c.rect(x + 6, b - 11, box - 12, 3)
            else:
                c.rect(x, b - 22, box, box, fill=255, outline=0, width=1)
    c.vline(DIV, top + 22, top + SECTIONS["sites"][2] - 22)


def _dashed(c: Canvas, x0, x1, y):
    for x in range(x0, x1, 14):
        c.rect(x, y, min(8, x1 - x), 2, fill=GRAY)


def draw_revenue(c: Canvas, data, top):
    data = data or {}
    third = (R - L) // 3
    for x, key, label in ((L, "d30", "LAST 30 DAYS"), (L + third, "d90", "LAST 90 DAYS"),
                          (L + 2 * third, "ytd", "YEAR TO DATE")):
        value = str(data.get(key, "—"))
        size = 44
        while size > 24 and tlen(value, size, True) + tlen(label, 24) + 28 > third:
            size -= 2
        c.text(x, top + 60, value, size, True)
        c.text(x + tlen(value, size, True) + 14, top + 60, label, 24, fill=GRAY)
    c.hline(L, R, top + 86)
    rows = list(data.get("rows") or [])[:10]
    for col in range(2):
        x = L if col == 0 else COL2
        right = DIV - 24 if col == 0 else R
        for i, row in enumerate(rows[col * 5:col * 5 + 5]):
            b = top + 126 + i * 64
            c.badge(x, b, row.get("product", ""))
            nx = x + BADGE + 14
            amount = str(row.get("amount", ""))
            c.text(right, b, amount, 30, True, anchor="rs")
            c.text(nx, b, fit(row.get("name", ""), 28, True, right - nx - tlen(amount, 30, True) - 20), 28, True)
            detail = " · ".join(str(row[k]) for k in ("date", "type", "seats") if row.get(k))
            c.text(nx, b + 29, fit(detail, 22, False, right - nx), 22, fill=GRAY)
    c.vline(DIV, top + 104, top + 436 - 22)


def draw_cloud(c: Canvas, data, top):
    data = data or {}
    draw_cloud_summary(c, data, top)
    draw_cloud_table(c, data, top)


def draw_cloud_summary(c: Canvas, data, top):
    """TODAY / YESTERDAY / month / credit and the 14-day USD bars: the top 140 px of a cloud section."""
    data = data or {}
    stats = [("TODAY", data.get("today", "—")), ("YESTERDAY", data.get("yesterday", "—")),
             (data.get("month_label", "MONTH"), data.get("month", "—")),
             (data.get("credit_label", "CREDIT LEFT"), data.get("credit", "—"))]
    for (label, value), x in zip(stats, (L, 250, 440, 630)):
        c.text(x, top + 40, label, 24, fill=GRAY)
        c.text(x, top + 92, value, 44, True)
        if x == 630 and data.get("credit_total"):
            c.text(x + tlen(str(value), 44, True) + 10, top + 92, f"of {data['credit_total']}", 20, fill=GRAY)
    daily = list(data.get("daily") or [])[-14:]
    base = top + 92
    cx0 = 900
    if daily:
        c.text(cx0, top + 22, "USD / DAY", 20, fill=GRAY)
        cw = (R - cx0) / 14
        peak = max([0.01] + [float(d["cost"]) for d in daily if d.get("cost") is not None])
        for i, d in enumerate(daily):
            if d.get("cost") is None:
                continue
            h = max(0, float(d["cost"]) * 64 / peak)
            if h:
                h = max(1, round(h))
                c.rect(cx0 + i * cw + 3, base - h, cw - 6, h)
            if i % 2:
                c.text(cx0 + i * cw + cw / 2, base + 30, d.get("day", ""), 20, fill=GRAY, anchor="ms")
        c.hline(cx0, R, base + 1)
    else:
        c.text(cx0, top + 46, data.get("billing_status", "COST DATA UNAVAILABLE"), 20, fill=GRAY)
        if data.get("billing_detail"):
            c.text(cx0, top + 78, fit(data["billing_detail"], 20, False, R - cx0), 20)


def draw_cloud_table(c: Canvas, data, top):
    servers = list(data.get("servers") or [])[:MAX_SERVER_ROWS]
    hb = top + 164
    if len(servers) <= 5:  # one full-width table
        tables = [(L, R, [("SERVER", L + 12, "ls"), ("MACHINE", 520, "ls"), ("DISK", 760, "ls"),
                          ("STATUS", 950, "ls"), ("USD/H", R - 12, "rs")],
                   [520 - 16 - (L + 12), 760 - 16 - 520, 950 - 16 - 760, 1244 - 950, 90],
                   ["name", "machine", "disk", "status", "rate"], servers)]
    else:  # two half-width tables, filled left column first; MACHINE and DISK give way
        half = -(-len(servers) // 2)
        tables = [(x0, x1, [("SERVER", x0 + 12, "ls"), ("STATUS", x0 + 332, "ls"), ("USD/H", x1 - 12, "rs")],
                   [312, x1 - 12 - 92 - (x0 + 332), 84], ["name", "status", "rate"], rows)
                  for x0, x1, rows in ((L, DIV - 12, servers[:half]), (DIV + 12, R, servers[half:]))]
    for x0, x1, cols, widths, keys, rows in tables:
        for label, x, a in cols:
            c.text(x, hb, label, 24, True, anchor=a)
        c.hline(x0, x1, hb + 12)
        for i, s in enumerate(rows):
            b = hb + 46 + i * 36
            up = bool(s.get("up"))
            if up:
                c.rect(x0, b - 26, x1 - x0, 34)
            for (label, x, a), key, w in zip(cols, keys, widths):
                c.text(x, b, fit(s.get(key, ""), 24, up, w), 24, up, 255 if up else 0, a)
    c.text(L + 12, top + 384, fit(data.get("footer", "Source unavailable"), 20, False, R - L - 12), 20, fill=GRAY)


# ---- SIGNALS row (4 Dec 2026: freed by the GCP server table and the shorter NEW CUSTOMERS) ----------------------------------------------------------------
# name -> (x, y, w, h). The left cell is half the row; the right half is two stacked cells. A third right
# cell can be added by splitting the right half again and adding a drawer to SIGNAL_DRAWERS.
_ST, _SH = SECTIONS["signals"][1], SECTIONS["signals"][2]
_RIGHT_TOP_H = _SH // 2
SIGNAL_CELLS = {
    "waiting": (L, _ST, DIV - L, _SH),
    "figmamcp": (DIV, _ST, R - DIV, _RIGHT_TOP_H),
    "diagramly": (DIV, _ST + _RIGHT_TOP_H, R - DIV, _SH - _RIGHT_TOP_H),
}
WAIT_HEAD_Y, WAIT_COUNT_Y = 36, 99
WAIT_ROWS, WAIT_FIRST, WAIT_PITCH = 3, 134, 72
ASK_SIZE = 20
WAIT_TITLE = "需要你介入的客户"
SOURCE_NAMES = (("jira", "tickets"), ("email", "email"), ("queue", "decisions"))


def oldest_text(oldest) -> str:
    return "nothing waiting" if oldest is None else f"oldest {oldest}d"


def source_summary(by_source: dict) -> str:
    """'tickets 2 · email 1 · decisions 1': known sources in a fixed order, the rest as 'other'."""
    by_source = dict(by_source or {})
    parts = [f"{label} {by_source.pop(key)}" for key, label in SOURCE_NAMES if by_source.get(key)]
    other = sum(v for v in by_source.values() if v)
    if other:
        parts.append(f"other {other}")
    return " · ".join(parts)


def waiting_marker_at(i: int) -> tuple[int, int]:
    """A pixel inside the triangle of row i."""
    return L + 5, _ST + WAIT_FIRST + i * WAIT_PITCH - 11


def signal_chart_box(top, left=COL2, right=R, height=_RIGHT_TOP_H) -> tuple[int, int, int, int]:
    """x0, x1, y_top, y_bottom of the daily chart in a right-hand cell starting at `top`."""
    return left, right - 56, top + 56, top + height - (_RIGHT_TOP_H - 134)


def _cell_heading(c: Canvas, x, y, label, data, stale, right=R) -> bool:
    """Bold heading; returns False when the cell has no data. SAMPLE goes in the cell's top-right corner."""
    if data is None:
        c.text(x, y, f"{label} UNAVAILABLE", 24, True)
        return False
    c.text(x, y, f"{label} STALE" if stale else label, 24, True)
    if data.get("sample"):
        c.text(right, y, "SAMPLE", 20, True, anchor="rs")
    return True


def _stamp(value) -> str:
    try:
        when = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return f"{when.astimezone() if when.tzinfo else when:%d %b %H:%M}"
    except (TypeError, ValueError):
        return "—"


def draw_waiting(c: Canvas, data, top, stale=False, now: datetime | None = None):
    right = DIV - 24
    head = top + WAIT_HEAD_Y
    c.text(L, head, WAIT_TITLE, 24, True)
    if data is None or data.get("unavailable") or data.get("schema_version") != 2:
        c.text(L, top + WAIT_COUNT_Y, "读取失败", 22, fill=GRAY)
        return
    if stale or data.get("evidence_expired") or (now is not None and inbox_stale(data.get("generated_at"), now)):
        c.text(L, top + WAIT_COUNT_Y, "资料已过期", 22, fill=GRAY)
        return
    c.text(right, head, f"as of {_stamp(data.get('generated_at'))}", 20, fill=GRAY, anchor="rs")
    if data.get("read_errors"):
        c.text(L, top + 67, "部分来源读取失败", 20, fill=GRAY)
    elif data.get("errors"):
        c.text(L, top + 67, "部分资料未核实", 20, fill=GRAY)
    rows = data.get("rows") or []
    if not rows:
        return
    count = data.get("count") or len(rows)
    c.text(L - 2, top + WAIT_COUNT_Y, str(count), 34, True)
    if len(rows) > WAIT_ROWS:
        c.text(right, top + WAIT_COUNT_Y, f"+{len(rows) - WAIT_ROWS} more", 20, True, fill=GRAY, anchor="rs")
    for i, row in enumerate(rows[:WAIT_ROWS]):
        b = top + WAIT_FIRST + i * WAIT_PITCH
        if row.get("marked"):
            c.d.polygon([(L, b - 20), (L, b - 2), (L + 16, b - 11)], fill=0)
        days = f"{row.get('days', 0)}d" if row.get("kind") == "reply" else ""
        c.text(right, b, days, 24, True, anchor="rs")
        nx = L + 28
        c.text(nx, b, fit(row.get("customer", ""), 24, True, right - tlen(days, 24, True) - 20 - nx), 24, True)
        c.text(nx, b + 22, fit(row.get("what", ""), ASK_SIZE, False, right - nx), ASK_SIZE)
        c.text(nx, b + 44, fit(f"今天  {row.get('ask', '')}", ASK_SIZE, False, right - nx), ASK_SIZE)



def _daily_heading(c: Canvas, top, label, subtitle, data, stale, left=COL2, right=R) -> bool:
    if not _cell_heading(c, left, top + 34, label, data, stale, right):
        return False
    x = left + tlen(f"{label} STALE" if stale else label, 24, True) + 14
    room = right - x - (tlen("SAMPLE", 20, True) + 12 if data.get("sample") else 0)
    c.text(x, top + 34, fit(subtitle, 20, False, room), 20, fill=GRAY)
    return True


def _daily_axis(c: Canvas, points, bounds, note=""):
    x0, x1, _, yb = bounds
    c.hline(x0, x1, yb + 2)
    last = points[-1]
    c.text(x0, yb + 26, points[0].get("day", ""), 20, fill=GRAY)
    c.text(x1, yb + 26, "today" if last.get("partial") else last.get("day", ""), 20, fill=GRAY, anchor="rs")
    if note:
        c.text((x0 + x1) / 2, yb + 26, note, 18, fill=GRAY, anchor="ms")


def draw_figmamcp(c: Canvas, data, top, stale=False, height=_RIGHT_TOP_H):
    if not _daily_heading(c, top, "FIGMAMCP", "installs with tool calls / day", data, stale):
        return
    points = list(data.get("daily") or [])[-14:]
    if not points:
        c.text(COL2, top + 100, "no data yet", 24, fill=GRAY)
        return
    bounds = signal_chart_box(top, height=height)
    x0, x1, yt, yb = bounds
    values = [p.get("active") or 0 for p in points]
    peak = max([1] + values)
    for gx in range(x0, x1, 8):
        c.d.point((gx, yt), fill=170)
    xy = [(x0 + i * (x1 - x0) / max(len(points) - 1, 1), yb - v * (yb - yt) / peak) for i, v in enumerate(values)]
    if len(xy) > 1:
        c.d.line(xy, fill=0, width=4, joint="curve")
    for px, py in xy:
        c.d.ellipse((px - 3, py - 3, px + 3, py + 3), fill=0)
    c.text(x1 + 10, xy[-1][1] + 9, str(values[-1]), 24, True)
    _daily_axis(c, points, bounds, "incl. internal" if data.get("internal_7d") else "")


def draw_diagramly(c: Canvas, data, top, stale=False, left=COL2, right=R, height=_RIGHT_TOP_H):
    if not _daily_heading(c, top, "DIAGRAMLY", "signed-in users who generated a diagram / day", data, stale, left, right):
        return
    points = list(data.get("daily") or [])[-15:]
    if not points:
        c.text(left, top + 100, "no data yet", 24, fill=GRAY)
        return
    bounds = signal_chart_box(top, left, right, height)
    x0, x1, yt, yb = bounds
    values = [p.get("users") or 0 for p in points]
    peak = max([1] + values)
    for gx in range(x0, x1, 8):
        c.d.point((gx, yt), fill=170)
    cw = (x1 - x0) / len(points)
    for i, (p, v) in enumerate(zip(points, values)):
        h = round(v * (yb - yt) / peak)
        if not h:
            continue
        if p.get("partial"):
            c.rect(x0 + i * cw + 4, yb - h, cw - 8, h, fill=255, outline=0, width=2)
        else:
            c.rect(x0 + i * cw + 4, yb - h, cw - 8, h)
    c.text(x1 + 10, yb - round(values[-1] * (yb - yt) / peak) + 9, str(values[-1]), 24, True)
    _daily_axis(c, points, bounds, "incl. internal" if data.get("includes_internal") else "")


def draw_signals(c: Canvas, sections: dict, top, stale=frozenset(), now: datetime | None = None):
    waiting = sections.get("waiting")
    empty = (waiting is not None and waiting.get("schema_version") == 2 and not waiting.get("count") and not waiting.get("errors")
             and not waiting.get("unavailable") and "waiting" not in stale
             and now is not None and not inbox_stale(waiting.get("generated_at"), now))
    figma, diagramly = sections.get("figmamcp"), sections.get("diagramly")
    c.vline(DIV, top + 22, top + _SH - 22)
    if empty:
        draw_diagramly(c, diagramly, top, "diagramly" in stale, L, DIV - 24, _SH)
        draw_figmamcp(c, figma, top, "figmamcp" in stale, _SH)
        return
    draw_waiting(c, waiting, top, "waiting" in stale, now)
    draw_figmamcp(c, figma, top, "figmamcp" in stale)
    _, split, _, _ = SIGNAL_CELLS["diagramly"]
    draw_diagramly(c, diagramly, split, "diagramly" in stale)
    c.hline(COL2 - 4, R, split)


# ---- bottom row (4 Dec 2026): GCP cost summary on the left half, Mixpanel event burn-down on the right half ----------
def draw_gcp_compact(c: Canvas, data, top):
    """GCP TODAY / YESTERDAY / month / credit as a 2x2 grid and the 14-day USD bars, inside the left half."""
    data = data or {}
    stats = [("TODAY", data.get("today", "—"), L, 0), ("YESTERDAY", data.get("yesterday", "—"), L + 150, 0),
             (data.get("month_label", "MONTH"), data.get("month", "—"), L, 1),
             (data.get("credit_label", "CREDIT LEFT"), data.get("credit", "—"), L + 150, 1)]
    for label, value, x, row in stats:
        y = top + 26 + row * 64
        c.text(x, y, label, 18, fill=GRAY)
        c.text(x, y + 32, value, 32, True)
        if row and x > L and data.get("credit_total"):
            c.text(x + tlen(str(value), 32, True) + 8, y + 32, f"of {data['credit_total']}", 18, fill=GRAY)
    cx0, cx1 = 420, DIV - 16
    daily = list(data.get("daily") or [])[-14:]
    base = top + 100
    if daily:
        c.text(cx0, top + 20, "USD / DAY", 18, fill=GRAY)
        cw = (cx1 - cx0) / 14
        peak = max([0.01] + [float(d["cost"]) for d in daily if d.get("cost") is not None])
        for i, d in enumerate(daily):
            if d.get("cost") is None:
                continue
            h = max(0, float(d["cost"]) * 66 / peak)
            if h:
                h = max(1, round(h))
                c.rect(cx0 + i * cw + 2, base - h, cw - 4, h)
            if i % 2:
                c.text(cx0 + i * cw + cw / 2, base + 26, d.get("day", ""), 18, fill=GRAY, anchor="ms")
        c.hline(cx0, cx1, base + 1)
    else:
        c.text(cx0, top + 46, fit(data.get("billing_status", "COST DATA UNAVAILABLE"), 18, False, cx1 - cx0), 18,
               fill=GRAY)
        if data.get("billing_detail"):
            c.text(cx0, top + 74, fit(data["billing_detail"], 18, False, cx1 - cx0), 18)


MP_HEADROOM = 1.08  # y-scale top = max(quota, projected month end, used) plus 8%


def mixpanel_chart_box(top) -> tuple[int, int, int, int]:
    """x0, x1, y_top, y_bottom of the burn-down chart in the bottom row's right half."""
    return 990, 1196, top + 12, top + 112


def mixpanel_peak(data) -> float:
    quota = data.get("quota") or 1_000_000
    return max(quota, data.get("used") or 0, data.get("projected_month_end") or 0) * MP_HEADROOM


def _elapsed_days(data) -> float:
    now = datetime.fromisoformat(data["updated_at"])
    start = datetime.strptime(data["month"], "%Y-%m").replace(tzinfo=now.tzinfo)
    return (now - start).total_seconds() / 86400


def mixpanel_y(value, peak, yt, yb) -> int:
    return round(yb - min(max(value, 0), peak) * (yb - yt) / peak)


def _short(n) -> str:
    n = abs(n)
    if n >= 1_000_000:
        return f"{n / 1_000_000:.2f}".rstrip("0").rstrip(".") + "M"
    if n >= 1000:
        return f"{n / 1000:.0f}K"
    return f"{n:.0f}"


def _dash(c: Canvas, a, b, on, off, width, fill=0):
    (xa, ya), (xb, yb) = a, b
    length = ((xb - xa) ** 2 + (yb - ya) ** 2) ** 0.5
    if not length:
        return
    step = 0.0
    while step < length:
        end = min(step + on, length)
        c.d.line((xa + (xb - xa) * step / length, ya + (yb - ya) * step / length,
                  xa + (xb - xa) * end / length, ya + (yb - ya) * end / length), fill=fill, width=width)
        step += on + off


def draw_mixpanel(c: Canvas, data, top, stale=False):
    """This month's Mixpanel events against the quota: ideal diagonal, 800K/900K/1M lines, actual, dashed projection."""
    x = COL2
    c.text(x, top + 22, "MIXPANEL EVENTS STALE" if stale else "MIXPANEL EVENTS", 20, True)
    data = data or {}
    try:
        month = datetime.strptime(data["month"], "%Y-%m")
        days, quota = int(data["days_in_month"]), int(data["quota"])
        used, projected = int(data["used"]), int(data["projected_month_end"])
        cumulative, now = data["cumulative"], datetime.fromisoformat(data["updated_at"])
    except (KeyError, TypeError, ValueError):
        c.text(x, top + 72, "no data yet", 24, fill=GRAY)
        return
    mon = f"{month:%b}"
    c.text(x, top + 42, "estimate (calibrated to billing)", 14, fill=GRAY)
    c.text(x, top + 78, _short(used), 36, True)
    c.text(x + tlen(_short(used), 36, True) + 8, top + 78, f"used of {_short(quota)}", 18, fill=GRAY)
    c.text(x, top + 104, _short(projected), 22, True)
    rate = (data.get("rate") or {}).get("per_day") or 0
    after = x + tlen(_short(projected), 22, True) + 8
    c.text(after, top + 104, fit(f"by {days} {mon} · {_short(rate)}/day", 18, False, 984 - after), 18, fill=GRAY)
    headroom = quota - projected
    c.text(x, top + 128, f"over by {_short(-headroom)}" if headroom < 0 else f"{_short(headroom)} headroom", 20,
           headroom < 0)

    x0, x1, yt, yb = mixpanel_chart_box(top)
    peak = mixpanel_peak(data)
    y = lambda v: mixpanel_y(v, peak, yt, yb)
    px = lambda day: x0 + min(max(day, 0), days) * (x1 - x0) / days
    for level in (800_000, 900_000):
        _dash(c, (x0, y(level)), (x1, y(level)), 4, 4, 2, GRAY)
    c.hline(x0, x1, y(quota))
    c.hline(x0, x1, yb + 2)
    _dash(c, (x0, yb), (x1, y(quota)), 6, 6, 3)  # even use: 0 on day 1 to the quota at month end
    elapsed = _elapsed_days(data)
    points = [(px(0), y(0))] + [(px(i + 1), y(p["events"])) for i, p in enumerate(cumulative[:-1])]
    points.append((px(elapsed), y(used)))
    c.d.line(points, fill=0, width=4, joint="curve")
    _dash(c, points[-1], (px(days), y(projected)), 10, 6, 4)
    cut = data.get("change_point")
    if cut:  # where the rate basis starts: a small tick under the axis and a label
        when = datetime.fromisoformat(cut)
        day = (when - datetime.strptime(data["month"], "%Y-%m").replace(tzinfo=when.tzinfo)).total_seconds() / 86400
        if 0 <= day <= days:
            xc = round(px(day))
            c.vline(xc, yb - 6, yb + 10)
            c.text(xc + 5, top + 134, f"cut {when.day} {when:%b}", 16, fill=GRAY)
    if not cut:  # with a change point, its label takes the axis start
        c.text(x0, top + 134, f"1 {mon}", 16, fill=GRAY)
    c.text(x1, top + 134, f"{days} {mon}", 16, fill=GRAY, anchor="rs")
    crossings = data.get("crossings") or {}
    c.text(x1 + 20, top + 26, "CROSSES", 16, fill=GRAY)
    for i, level in enumerate((quota, 900_000, 800_000)):
        cross = crossings.get(str(level))
        when = "—"
        if cross:
            when = f"{datetime.fromisoformat(cross['date']):%d %b}".lstrip("0")
        row = top + 56 + i * 30
        c.text(x1 + 20, row, _short(level), 18, True)
        c.text(R, row, when, 18, bool(cross and cross.get("kind") == "actual"), anchor="rs")


def draw_bottom(c: Canvas, sections: dict, top, stale=frozenset()):
    draw_gcp_compact(c, sections.get("gcp"), top)
    draw_mixpanel(c, sections.get("mixpanel"), top, "mixpanel" in stale)
    c.vline(DIV, top + 18, top + SECTIONS["gcp"][2] - 18)



DRAWERS = {"revenue": draw_revenue, "aws": draw_cloud}


def render_page(sections: dict, battery: int | None, now: datetime, stale: set[str], *,
                cloud_disk: dict | None = None, mac_disk: dict | None = None) -> bytes:
    c = Canvas()
    for name, (label, top, height) in SECTIONS.items():
        section_stale = name in stale
        c.tab(top, height, f"{label} STALE" if section_stale else label)
        if name == "tokens":
            draw_header(c, sections.get("tokens"), battery, now, cloud_disk, mac_disk)
        elif name == "signals":
            draw_signals(c, sections, top, stale, now)
        elif name == "gcp":
            draw_bottom(c, sections, top, stale)
        elif name == "sites":
            draw_sites(c, sections.get(name), top, now)
        else:
            DRAWERS[name](c, sections.get(name), top)
    for _, top, height in SECTIONS.values():
        c.rect(0, top + height - 2, WIDTH, 2)
    out = io.BytesIO()
    c.image.save(out, format="PNG", optimize=True)
    return out.getvalue()
