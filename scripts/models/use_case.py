"""docs/models/use-case-as-built.svg (TM11-92), in the CIS453 Visual Paradigm style."""
import sys

from svglib import SKY, SKY_EDGE, Svg

OUT = sys.argv[1]
W, H = 1560, 1140
s = Svg(W, H, "GameGPT use case diagram, as built",
        "The CIS453 use cases reconciled with the implementation. A stereotype marks a use "
        "case that was changed or re-scoped, added, or only partly built.")
s.frame("uc [Use Case Diagram] GameGPT, as built (TM11-92)")

BX, BY, BW, BH = 250, 50, 930, 1070
s.rect(BX, BY, BW, BH, fill=SKY, stroke=SKY_EDGE, sw=1.2)
s.text(BX + BW / 2, BY + 16, "Game Discovery Platform", size=11, anchor="middle")

C1, C2, RX, RY = 470, 900, 150, 24
col1 = [
    ("create", "Create Account", 100, "same", "REQ001"),
    ("google", "Sign in with Google", 165, "same", "REQ002"),
    ("privacy", "Review Privacy Policy", 230, "partial", "REQ041"),
    ("delete", "Delete Account & Data", 295, "same", "REQ005"),
    ("steam", "Link Steam Account", 365, "same", "REQ010"),
    ("refresh", "Refresh Linked Libraries", 430, "same", "REQ006"),
    ("xbox", "Link Xbox Account", 505, "changed", "REQ014"),
    ("manual", "Add Games Manually or by CSV", 580, "changed", "REQ004"),
    ("disconnect", "Disconnect Platform Account", 655, "same", "REQ003"),
    ("search", "Search Games by Natural Language", 735, "same", "REQ011"),
    ("past", "View Past Recommendations", 815, "same", "REQ037"),
    ("feedback", "Provide Feedback on Recommendation", 895, "same", "REQ016"),
]
col2 = [
    ("login", "Secure Login", 130, "changed", "Supabase Auth + verified JWT"),
    ("xboximport", "Import Xbox Title History", 470, "new", "played titles, re-sign-in"),
    ("recs", "Receive Personalized\nRecommendations", 735, "same", "REQ015"),
    ("detail", "View Game Details", 825, "same", "REQ009, REQ008"),
    ("buy", "Access Purchase Links", 910, "changed", "REQ012"),
    ("rerun", "Filter & Re-run Past Searches", 990, "new", "TM11-85, TM11-87"),
]
for key, label, y, st, note in col1:
    s.ellipse(C1, y, RX, RY, label, st, note)
for key, label, y, st, note in col2:
    s.ellipse(C2, y, RX, RY + (6 if "\n" in label else 0), label, st, note)

# User and its associations: one bus, a branch to every user-facing use case.
s.actor(90, 430, "User")
bus = 190
ys = [y for _, _, y, _, _ in col1]
s.line([(bus, ys[0]), (bus, ys[-1])])
s.line([(104, 446), (bus, 446)])
for y in ys:
    s.line([(bus, y), (C1 - RX, y)])


def dep(a, b, kind, label_at=None, via=None):
    pts = [a] + (via or []) + [b]
    s.line(pts, dash="5 4", end="arrow")
    lx, ly = label_at or ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    s.label_bg(lx, ly, f"<<{kind}>>")


R = C1 + RX
L2 = C2 - RX
dep((R, 100), (L2 + 8, 122), "Include")
dep((R, 165), (L2 + 8, 138), "Include")
dep((R, 369), (R, 426), "Include", label_at=(R + 55, 398), via=[(R + 40, 369), (R + 40, 426)])
dep((R - 4, 436), (L2 + 4, 462), "Include", label_at=(690, 442))
dep((L2 + 4, 480), (R - 2, 501), "Extend", label_at=(690, 492))
dep((R - 6, 735), (L2, 735), "Include")
dep((C2, 801), (C2, 765), "Extend", label_at=(C2 + 50, 783))
dep((C2, 849), (C2, 886), "Include", label_at=(C2 + 52, 868))
dep((L2 + 6, 831), (R - 6, 818), "Extend", label_at=(672, 820))
dep((R - 10, 885), (L2 + 22, 756), "Extend", label_at=(731, 787))
dep((L2 + 22, 974), (R - 30, 833), "Extend", label_at=(705, 925))

# External actors on the right, each with its own routed association lines.
right = [
    ("Supabase", "Auth + Postgres", 90, 1238, [(C2 + RX, 130), (R, 295)]),
    ("Steam", "OpenID + Web API", 310, 1222, [(R, 365), (R, 430)]),
    ("Microsoft / Xbox Live", "OAuth, XSTS, titlehub", 525, 1206,
     [(R, 505), (C2 + RX, 470)]),
    ("Gemini / Anthropic", "LLM ranking", 715, 1190, [(C2 + RX, 735)]),
]
for name, sub, ay, xb, targets in right:
    s.actor(1330, ay, name, sub)
    s.line([(1316, ay + 16), (xb, ay + 16)])
    lo = min([ay + 16] + [t[1] for t in targets])
    hi = max([ay + 16] + [t[1] for t in targets])
    s.line([(xb, lo), (xb, hi)])
    for tx, ty in targets:
        s.line([(xb, ty), (tx, ty)])


def attached_note(x, y, w, lines, to):
    h = s.note(x, y, w, lines)
    s.line([(x, y + h / 2), to], dash="3 3")


# Why the changed and partial use cases differ from CIS453 (details in docs/MODELS.md).
attached_note(690, 205, 300, ["REQ041: the privacy policy exists only as the",
                               "static privacy.html prototype, not at sign-up"], (R, 230))
attached_note(700, 535, 300, ["REQ014 re-scoped: links by Microsoft sign-in,",
                               "imports the title history on request (ADR 0001)"], (R, 512))
attached_note(700, 600, 300, ["REQ004 re-scoped (was Import Epic Games Library):",
                               "add catalogue games by hand or CSV, Epic and Xbox"], (R, 587))

# Quality use cases from CIS453, now tracked as requirements.
s.note(270, 950, 440, [
    "Receive Results in <10s (REQ040): partly, p95 3.3 s at 5 users",
    "Access Platform via Web Browser (REQ039): met, Vercel + Render",
    "Persist Preferences Across Sessions (REQ038): met",
    "Secure Data Handling (REQ041): met, RLS + verified JWTs",
    "No Third-Party Data Sharing (REQ041): met, TM11-91 review",
    "Use Intuitive Interface: met, TM11-99 accessibility pass",
], title="Quality use cases from CIS453 (now tracked as requirements)")

s.legend(1240, 940, ["same", "changed", "new", "partial"])
s.save(OUT)
print("wrote", OUT)
