"""Tiny SVG helpers for the TM11-92 as-built model diagrams (no dependencies).

Drawn in the style of the team's Visual Paradigm (CIS453) model, so the as-built
diagrams sit next to the originals in docs/models/cis453/ without looking out of place:
sky-blue system boundaries and packages, pale-blue SysML blocks with a heavy border and
"operations" / "values" compartments, unfilled use case ellipses, and a frame with a
diagram-kind tab ("uc", "bdd", "sd") in the top-left corner.

What changed since CIS453 is shown the UML way, as a stereotype on the element
(«new», «changed», «partial», «replaced»), never by colour.

Used by use_case.py, structure.py and sequence.py in this folder. Each writes one SVG:

    python scripts/models/use_case.py docs/models/use-case-as-built.svg
    python scripts/models/structure.py docs/models/structure-as-built.svg
    python scripts/models/sequence.py docs/models/recommend-sequence.svg
"""
from html import escape

FONT = "Arial, Helvetica, sans-serif"

# Visual Paradigm's default palette, sampled from the CIS453 exports.
SKY = "#7acff5"         # system boundary, package body and tab
SKY_EDGE = "#3d687b"    # boundary and package outline, use case outline
BLOCK = "#c5e1f0"       # block fill
INK = "#000000"
SOFT = "#2f3e46"        # secondary text (sub-labels, notes)
NOTE = "#ffffff"        # note fill

# Status is a stereotype keyword, as Visual Paradigm shows it.
STATUS_KEYWORD = {
    "same": None,          # as designed in CIS453
    "changed": "changed",  # built, but changed or re-scoped
    "new": "new",          # added during the build
    "partial": "partial",  # only partly built
    "gone": "replaced",    # in CIS453, not built as one element / replaced
}
STATUS_LABEL = {
    "same": "no keyword: as designed in CIS453",
    "changed": "«changed»: built, but changed or re-scoped",
    "new": "«new»: added during the build",
    "partial": "«partial»: only partly built",
    "gone": "«replaced»: in CIS453, not built as one element",
}


def text_w(s, size=11):
    return len(s) * size * 0.55


class Svg:
    def __init__(self, w, h, title, desc):
        # The size can still change (set .h) until save(), which writes the header.
        self.w, self.h = w, h
        self.title, self.desc = title, desc
        self.parts = [
            "<defs>"
            '<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" '
            'markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10" '
            f'fill="none" stroke="{INK}" stroke-width="1.2"/></marker>'
            '<marker id="solid" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" '
            'markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 Z" '
            f'fill="{INK}"/></marker>'
            '<marker id="diamond" viewBox="0 0 14 10" refX="0" refY="5" markerWidth="12" '
            'markerHeight="9" orient="auto"><path d="M0,5 L7,0 L14,5 L7,10 Z" '
            f'fill="{INK}"/></marker>'
            "</defs>",
        ]

    def add(self, s):
        self.parts.append(s)

    def placeholder(self):
        """Reserve a spot to draw into later, e.g. a package sized by its contents."""
        self.parts.append("")
        return len(self.parts) - 1

    def fill(self, index, draw):
        """Run `draw()` and put what it adds at the reserved spot, under later shapes."""
        start = len(self.parts)
        draw()
        self.parts[index] = "\n".join(self.parts[start:])
        del self.parts[start:]

    def text(self, x, y, s, size=11, anchor="start", weight="normal", fill=INK,
             italic=False):
        style = ' font-style="italic"' if italic else ""
        self.add(f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" text-anchor="{anchor}" '
                 f'font-weight="{weight}" fill="{fill}"{style}>{escape(s)}</text>')

    def rect(self, x, y, w, h, fill="#fff", stroke=INK, sw=1, rx=0, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" '
                 f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    def line(self, pts, dash=None, end=None, start=None, sw=1, color=INK):
        d = " ".join(f"{'M' if i == 0 else 'L'}{x:.1f},{y:.1f}" for i, (x, y) in enumerate(pts))
        attrs = f' stroke-dasharray="{dash}"' if dash else ""
        if end:
            attrs += f' marker-end="url(#{end})"'
        if start:
            attrs += f' marker-start="url(#{start})"'
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}"{attrs}/>')

    def label_bg(self, x, y, s, size=10.5, italic=False, bg=SKY):
        """A connector label on a patch of the background, so the line doesn't cross it."""
        w = text_w(s, size) + 6
        self.rect(x - w / 2, y - size + 1, w, size + 4, fill=bg, stroke="none", sw=0)
        self.text(x, y + 2, s, size=size, anchor="middle", italic=italic)

    def frame(self, label, x=6, y=6):
        """The diagram frame with its kind tab, e.g. "uc [Use Case Diagram] GameGPT"."""
        w = self.w - 12
        h = self.h - 12
        tw = text_w(label, 10.5) + 18
        self.rect(x, y, w, h, fill="none", stroke=INK, sw=1)
        self.add(f'<path d="M{x},{y} h{tw} v12 l-8,8 h-{tw - 8} Z" fill="#ffffff" '
                 f'stroke="{INK}" stroke-width="1"/>')
        self.text(x + 6, y + 14, label, size=10.5)

    def note(self, x, y, w, lines, size=10.5, title=None):
        """A UML note: a white sheet with a folded corner. Returns its height."""
        h = 12 + 14 * len(lines) + (16 if title else 0)
        f = 10
        self.add(f'<path d="M{x},{y} h{w - f} l{f},{f} v{h - f} h-{w} Z" fill="{NOTE}" '
                 f'stroke="{INK}" stroke-width="1"/>')
        self.add(f'<path d="M{x + w - f},{y} v{f} h{f}" fill="none" stroke="{INK}" '
                 'stroke-width="1"/>')
        yy = y + 16
        if title:
            self.text(x + 8, yy, title, size=size, weight="bold")
            yy += 16
        for ln in lines:
            self.text(x + 8, yy, ln, size=size)
            yy += 14
        return h

    def actor(self, x, y, name, sub=None):
        self.add(f'<circle cx="{x}" cy="{y}" r="8" fill="{SKY}" stroke="{INK}" '
                 'stroke-width="1"/>')
        self.line([(x, y + 8), (x, y + 32)])
        self.line([(x - 14, y + 16), (x + 14, y + 16)])
        self.line([(x, y + 32), (x - 12, y + 50)])
        self.line([(x, y + 32), (x + 12, y + 50)])
        self.text(x, y + 64, name, size=11, anchor="middle")
        if sub:
            self.text(x, y + 77, sub, size=10, anchor="middle", fill=SOFT)

    def ellipse(self, cx, cy, rx, ry, label, status="same", note=None):
        """A use case: unfilled ellipse, the status as a stereotype above the name.

        `note` (a requirement id or remark) is kept for the caller's records; Visual
        Paradigm doesn't print it inside the ellipse, so neither does this.
        """
        self.add(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx}" ry="{ry}" fill="none" '
                 f'stroke="{SKY_EDGE}" stroke-width="1.2"/>')
        kw = STATUS_KEYWORD[status]
        lines = label.split("\n")
        n = len(lines) + (1 if kw else 0)
        y0 = cy - (n - 1) * 7 + 4
        if kw:
            self.text(cx, y0, f"«{kw}»", size=10, anchor="middle")
            y0 += 14
        for i, ln in enumerate(lines):
            self.text(cx, y0 + i * 14, ln, size=11.5, anchor="middle")

    def block(self, x, y, w, name, status="same", stereo="block", rows=(), note=None):
        """A SysML block, as Visual Paradigm draws it. Returns its height.

        Rows starting with "+ " go in an "operations" compartment and the rest in
        "values" ("literals" for an enumeration). The status is added to the stereotype,
        e.g. «block, new».
        """
        kw = STATUS_KEYWORD[status]
        stereo_text = f"«{stereo}, {kw}»" if kw else f"«{stereo}»"
        ops = [r for r in rows if r.startswith("+ ")]
        vals = [r for r in rows if not r.startswith("+ ")]
        values_name = "literals" if stereo == "enumeration" else "values"
        comps = [(c, n) for c, n in (("operations", ops), (values_name, vals)) if n]
        h = 34 + sum(18 + 13 * len(n) + 4 for _, n in comps) + (16 if note else 0)
        self.rect(x, y, w, h, fill=BLOCK, stroke=INK, sw=2)
        self.text(x + w / 2, y + 13, stereo_text, size=10, anchor="middle")
        self.text(x + w / 2, y + 27, name, size=11.5, anchor="middle", weight="bold")
        yy = y + 34
        for title, items in comps:
            self.line([(x, yy), (x + w, yy)], sw=1)
            self.text(x + w / 2, yy + 13, title, size=9.5, anchor="middle", weight="bold",
                      italic=True)
            yy += 18
            for r in items:
                self.text(x + 6, yy + 10, r, size=10)
                yy += 13
            yy += 4
        if note:
            self.text(x + 6, y + h - 6, note, size=9.5, italic=True, fill=SOFT)
        return h

    def legend(self, x, y, keys, title="Keywords"):
        """A note explaining the status stereotypes. Returns its height."""
        return self.note(x, y, 290, [STATUS_LABEL[k] for k in keys], title=title)

    def save(self, path):
        w, h = self.w, self.h
        head = [
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" '
            f'height="{h}" font-family="{FONT}" role="img" aria-labelledby="t d">',
            f'<title id="t">{escape(self.title)}</title>',
            f'<desc id="d">{escape(self.desc)}</desc>',
        ]
        body = self.parts[:1] + [f'<rect width="{w}" height="{h}" fill="#ffffff"/>']
        body += self.parts[1:] + ["</svg>"]
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(head + body) + "\n")
