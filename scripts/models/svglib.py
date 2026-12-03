"""Tiny SVG helpers for the TM11-92 as-built model diagrams (no dependencies).

Used by use_case.py, structure.py and sequence.py in this folder. Each writes one SVG:

    python scripts/models/use_case.py docs/models/use-case-as-built.svg
    python scripts/models/structure.py docs/models/structure-as-built.svg
    python scripts/models/sequence.py docs/models/recommend-sequence.svg
"""
from html import escape

FONT = "Arial, Helvetica, sans-serif"

# Status palette: fill, stroke, dash. Same meaning in every diagram.
STATUS = {
    "same":    ("#dbeefb", "#2b6cb0", None),        # as designed in CIS453
    "changed": ("#fdebc8", "#b7791f", None),        # built, but changed or re-scoped
    "new":     ("#d8f2dc", "#2f855a", None),        # not in the CIS453 model
    "partial": ("#eef0f3", "#4a5568", "6 4"),       # only partly built
    "gone":    ("#f4f4f4", "#9aa0a6", "3 3"),       # in CIS453, not built / replaced
}
STATUS_LABEL = {
    "same": "As designed (CIS453)",
    "changed": "Built, changed or re-scoped",
    "new": "Added during the build",
    "partial": "Partly built",
    "gone": "Not built / replaced",
}


def text_w(s, size=12):
    return len(s) * size * 0.56


class Svg:
    def __init__(self, w, h, title, desc):
        # The size can still change (set .h) until save(), which writes the header.
        self.w, self.h = w, h
        self.title, self.desc = title, desc
        self.parts = [
            "<defs>"
            '<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" '
            'markerHeight="9" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10" '
            'fill="none" stroke="#1a202c" stroke-width="1.4"/></marker>'
            '<marker id="solid" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" '
            'markerHeight="9" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 Z" '
            'fill="#1a202c"/></marker>'
            '<marker id="diamond" viewBox="0 0 14 10" refX="0" refY="5" markerWidth="13" '
            'markerHeight="10" orient="auto"><path d="M0,5 L7,0 L14,5 L7,10 Z" '
            'fill="#1a202c"/></marker>'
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

    def text(self, x, y, s, size=12, anchor="start", weight="normal", fill="#1a202c",
             italic=False):
        style = ' font-style="italic"' if italic else ""
        self.add(f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" text-anchor="{anchor}" '
                 f'font-weight="{weight}" fill="{fill}"{style}>{escape(s)}</text>')

    def rect(self, x, y, w, h, fill="#fff", stroke="#1a202c", sw=1.2, rx=0, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" '
                 f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    def line(self, pts, dash=None, end=None, start=None, sw=1.2, color="#1a202c"):
        d = " ".join(f"{'M' if i == 0 else 'L'}{x:.1f},{y:.1f}" for i, (x, y) in enumerate(pts))
        attrs = f' stroke-dasharray="{dash}"' if dash else ""
        if end:
            attrs += f' marker-end="url(#{end})"'
        if start:
            attrs += f' marker-start="url(#{start})"'
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}"{attrs}/>')

    def label_bg(self, x, y, s, size=11, italic=False):
        w = text_w(s, size) + 8
        self.rect(x - w / 2, y - size + 1, w, size + 5, fill="#ffffff", stroke="none", sw=0)
        self.text(x, y + 2, s, size=size, anchor="middle", italic=italic, fill="#2d3748")

    def actor(self, x, y, name, sub=None):
        c = "#1a202c"
        self.add(f'<circle cx="{x}" cy="{y}" r="9" fill="#dbeefb" stroke="{c}" '
                 'stroke-width="1.4"/>')
        self.line([(x, y + 9), (x, y + 34)], sw=1.4)
        self.line([(x - 16, y + 18), (x + 16, y + 18)], sw=1.4)
        self.line([(x, y + 34), (x - 13, y + 52)], sw=1.4)
        self.line([(x, y + 34), (x + 13, y + 52)], sw=1.4)
        self.text(x, y + 68, name, size=12, anchor="middle", weight="bold")
        if sub:
            self.text(x, y + 82, sub, size=10.5, anchor="middle", fill="#4a5568")

    def ellipse(self, cx, cy, rx, ry, label, status="same", note=None):
        fill, stroke, dash = STATUS[status]
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx}" ry="{ry}" fill="{fill}" '
                 f'stroke="{stroke}" stroke-width="1.5"{d}/>')
        lines = label.split("\n")
        y0 = cy - (len(lines) - 1) * 7 + 4 - (6 if note else 0)
        for i, ln in enumerate(lines):
            self.text(cx, y0 + i * 14, ln, size=12, anchor="middle")
        if note:
            self.text(cx, y0 + len(lines) * 14, note, size=10, anchor="middle", fill="#4a5568",
                      italic=True)

    def block(self, x, y, w, name, status="same", stereo="block", rows=(), note=None):
        """A SysML block: stereotype, name, then compartment rows. Returns its height."""
        fill, stroke, dash = STATUS[status]
        h = 38 + 14 * len(rows) + (16 if note else 0) + (6 if rows else 0)
        self.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.5, dash=dash)
        self.text(x + w / 2, y + 14, f"«{stereo}»", size=10, anchor="middle", fill="#4a5568")
        self.text(x + w / 2, y + 29, name, size=12.5, anchor="middle", weight="bold")
        yy = y + 38
        if rows:
            self.line([(x, yy), (x + w, yy)], sw=0.8, color=stroke)
            for i, r in enumerate(rows):
                self.text(x + 7, yy + 14 + i * 14, r, size=10.5, fill="#1a202c")
        if note:
            self.text(x + 7, y + h - 6, note, size=10, fill="#4a5568", italic=True)
        return h

    def legend(self, x, y, keys, title="Key"):
        self.rect(x, y, 230, 26 + 20 * len(keys), fill="#ffffff", stroke="#a0aec0")
        self.text(x + 10, y + 17, title, size=11.5, weight="bold")
        for i, k in enumerate(keys):
            fill, stroke, dash = STATUS[k]
            self.rect(x + 10, y + 27 + i * 20, 26, 13, fill=fill, stroke=stroke, sw=1.4, dash=dash)
            self.text(x + 44, y + 38 + i * 20, STATUS_LABEL[k], size=11)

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
