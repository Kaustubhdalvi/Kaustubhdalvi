"""Render the two standalone, profile-embeddable faces of an issued bowl stamp."""

import base64
from html import escape
import re


EDITIONS = {
    "first-biscuit": "First Biscuit",
    "bowl-for-two": "A Bowl for Two",
    "last-light": "Last Light",
}
ISSUER = "@Kaustubhdalvi"
GOLDEN_TITLE = "Cocoa’s Golden Bowl"
# The stock and ink echo each miniature's engraving.
PALETTES = {
    "first-biscuit": ("#f6ead3", "#5d3826", "#9d6942"),
    "bowl-for-two": ("#eaf0e2", "#204c49", "#54817b"),
    "last-light": ("#f0eadf", "#343249", "#776275"),
    "golden-bowl": ("#1b2a38", "#f7e3ac", "#d2b36e"),
}
NOTES = {
    "first-biscuit": ("For the first biscuit of the day", "and the friend who brought it."),
    "bowl-for-two": ("There’s room for two at the bowl.", "Thank you for making room."),
    "last-light": ("One last bowl by the cottage light.", "Thank you for stopping by."),
    "golden-bowl": ("There’s a light on by Cocoa’s door.", "Thank you for filling the bowl."),
}


def paper_outline():
    # Recessed semicircles around the sheet reveal the host profile background.
    sides = ((1, 0, 22), (0, 1, 33), (-1, 0, 22), (0, -1, 33))
    parts = ["M4 4"]
    for dx, dy, teeth in sides:
        for _ in range(teeth):
            parts.extend((f"l{4 * dx} {4 * dy}", f"a4 4 0 0 0 {8 * dx} {8 * dy}", f"l{4 * dx} {4 * dy}"))
    return " ".join(parts) + " Z"


def lettering(x, y, value, size, *, family="Georgia,serif", anchor="middle", style="", width=None):
    # Only exceptionally long enterprise handles get condensed. The viewer also
    # presents the full handle as a normal, wrapping profile link.
    fit = ""
    if width and len(value) * size * .62 > width:
        fit = f' textLength="{width}" lengthAdjust="spacingAndGlyphs"'
    return (f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-family="{family}" '
            f'font-size="{size}" {style}{fit}>{escape(value)}</text>')


def label(x, y, value, size=10):
    return lettering(x, y, value, size, family="Arial,sans-serif",
                     style='font-weight="bold" letter-spacing="2"')


def handle(y, value):
    return lettering(180, y, value, 16, family="monospace", width=278)


def render_stamp(edition, holder, serial, jpeg):
    """Return front and reverse SVG bytes derived from one confirmed public award."""
    title = EDITIONS[edition]
    if not re.fullmatch(r"YARD-STAMP-[1-9][0-9]{0,15}", serial):
        raise ValueError("Invalid stamp serial.")
    return _render_faces(edition, title, holder, serial, jpeg)


def render_golden_stamp(holder, serial, jpeg):
    """Personalize the members’ edition with its holder's permanent account serial."""
    match = re.fullmatch(r"YARD-GOLD-([1-9][0-9]{0,15})", serial)
    if not match or int(match[1]) > 2**53 - 1:
        raise ValueError("Invalid Golden Bowl serial.")
    return _render_faces("golden-bowl", GOLDEN_TITLE, holder, serial, jpeg)


def _render_faces(edition, title, holder, serial, jpeg):
    stock, ink, tint = PALETTES[edition]
    if not re.fullmatch(r"@[A-Za-z0-9][A-Za-z0-9_-]{0,99}", holder):
        raise ValueError("Invalid stamp collector.")
    if not jpeg.startswith(b"\xff\xd8\xff"):
        raise ValueError("The stamp illustration must be a JPEG.")
    image = base64.b64encode(jpeg).decode("ascii")
    imprint = (f'<path d="M31 489H329" fill="none" stroke="{tint}" stroke-width=".9"/>'
               + lettering(180, 507, serial, 12, family="monospace",
                           style='letter-spacing="1.2"', width=280))

    def face(which, content):
        description = escape(f"{title}, {which}. Collected by {holder}. From {ISSUER}. {serial}.")
        return (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
                f'width="360" height="536" viewBox="0 0 360 536" role="img" aria-labelledby="title">'
                f'<title id="title">{description}</title>'
                f'<path d="{paper_outline()}" fill="{stock}" stroke="{tint}" stroke-width="1"/>'
                f'<rect x="18" y="18" width="324" height="500" fill="none" stroke="{ink}" stroke-width="1.4"/>'
                f'<rect x="21" y="21" width="318" height="494" fill="none" stroke="{tint}" stroke-width=".5"/>'
                f'<g fill="{ink}">{content}{imprint}</g></svg>\n').encode("utf-8")

    members = edition == "golden-bowl"
    imprint_label = "YARD POST · MEMBERS’ EDITION" if members else "THE WELCOMING COMMITTEE"
    front = (label(180, 42, imprint_label)
             + f'<image x="41" y="52" width="278" height="347.5" preserveAspectRatio="xMidYMid slice" '
               f'xlink:href="data:image/jpeg;base64,{image}"/>'
             + f'<rect x="41" y="52" width="278" height="347.5" fill="none" stroke="{ink}" stroke-width="1.5"/>'
             + lettering(180, 431, title, 31) + handle(455, holder)
             + lettering(180, 477, f"From {ISSUER}", 14, style='font-style="italic"'))
    mark = (f'<g transform="translate(180 135)" fill="none" stroke="{tint}">'
            '<circle r="51" stroke-width="2"/><circle r="46" stroke-dasharray="1 4"/>'
            '<path d="M-23-1h46l-6 14h-34zM-27 16h54" stroke-width="2.2" stroke-linejoin="round"/>'
            '<path d="m0-24 2 6 7 1-5 4 1 7-5-4-6 4 2-7-5-4 7-1z" stroke-width="1.4"/></g>')
    note1, note2 = NOTES[edition]
    if members:
        maker_mark = (f'<path d="M230 416H306" stroke="{tint}" stroke-width=".8"/>'
                      + lettering(306, 433, "FROM THE YARD", 9, family="Arial,sans-serif", anchor="end",
                                  style=f'fill="{tint}" letter-spacing="1.4"')
                      + lettering(306, 453, ISSUER, 14, anchor="end",
                                  style=f'fill="{tint}" font-style="italic"'))
    else:
        maker_mark = label(180, 420, "FROM THE YARD") + handle(448, ISSUER)
    back = (label(180, 49, "THE WELCOMING COMMITTEE") + mark
            + lettering(180, 234, title, 32)
            + lettering(180, 265, note1, 17, style='font-style="italic"')
            + lettering(180, 288, note2, 17, style='font-style="italic"')
            + f'<path d="M96 312H264" stroke="{tint}" stroke-width="1"/>'
            + label(180, 348, "ISSUED TO MEMBER" if members else "COLLECTED BY") + handle(376, holder)
            + maker_mark)
    return face("front", front), face("reverse", back)
