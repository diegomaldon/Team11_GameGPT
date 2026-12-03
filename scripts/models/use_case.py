"""docs/models/use-case-as-built.svg (TM11-92)."""
import sys

from svglib import Svg

OUT = sys.argv[1]
W, H = 1560, 1160
s = Svg(W, H, "GameGPT use case diagram, as built",
        "The CIS453 use cases reconciled with the implementation. Colour marks whether each "
        "use case was built as designed, changed or re-scoped, added, or only partly built.")

s.text(20, 30, "GameGPT use case diagram, as built (TM11-92, Dec 2026)", size=17, weight="bold")
s.text(20, 50, "Reconciled from the CIS453 Visual Paradigm model against main. "
       "Quality use cases from the original are listed in the note at the bottom.",
       size=12, fill="#4a5568")

BX, BY, BW, BH = 250, 70, 930, 1060
s.rect(BX, BY, BW, BH, fill="#f7fbff", stroke="#2b6cb0", sw=1.6)
s.text(BX + BW / 2, BY + 20, "GameGPT (Game Discovery Platform)", size=13, anchor="middle",
       weight="bold")

C1, C2, RX, RY = 470, 900, 150, 26
col1 = [
    ("create", "Create Account", 120, "same", "REQ001"),
    ("google", "Sign in with Google", 185, "same", "REQ002"),
    ("privacy", "Review Privacy Policy", 250, "partial", "REQ041: static prototype only"),
    ("delete", "Delete Account & Data", 315, "same", "REQ005"),
    ("steam", "Link Steam Account", 385, "same", "REQ010"),
    ("refresh", "Refresh Linked Libraries", 450, "same", "REQ006"),
    ("xbox", "Link Xbox Account", 525, "changed", "REQ014 re-scoped"),
    ("manual", "Add Games Manually or by CSV", 600, "changed",
     "REQ004 re-scoped (was Import Epic Library)"),
    ("disconnect", "Disconnect Platform Account", 675, "same", "REQ003"),
    ("search", "Search Games by Natural Language", 755, "same", "REQ011"),
    ("past", "View Past Recommendations", 835, "same", "REQ037"),
    ("feedback", "Provide Feedback on Recommendation", 915, "same", "REQ016"),
]
col2 = [
    ("login", "Secure Login", 150, "changed", "Supabase Auth + verified JWT"),
    ("xboximport", "Import Xbox Title History", 490, "new", "played titles, re-sign-in"),
    ("recs", "Receive Personalized\nRecommendations", 755, "same", "REQ015: 3 ranked picks"),
    ("detail", "View Game Details", 845, "same", "REQ009, REQ008"),
    ("buy", "Access Purchase Links", 930, "changed", "REQ012: in the detail panel"),
    ("rerun", "Filter & Re-run Past Searches", 1010, "new", "TM11-85, TM11-87"),
]
pos = {}
for key, label, y, st, note in col1:
    s.ellipse(C1, y, RX, RY, label, st, note)
    pos[key] = (C1, y)
for key, label, y, st, note in col2:
    s.ellipse(C2, y, RX, RY + (6 if "\n" in label else 0), label, st, note)
    pos[key] = (C2, y)

# User and its associations: one bus, a branch to every user-facing use case.
s.actor(90, 450, "User", "player")
bus = 190
ys = [y for _, _, y, _, _ in col1]
s.line([(bus, ys[0]), (bus, ys[-1])])
s.line([(106, 468), (bus, 468)])
for y in ys:
    s.line([(bus, y), (C1 - RX, y)])


def dep(a, b, kind, label_at=None, via=None):
    pts = [a] + (via or []) + [b]
    s.line(pts, dash="6 4", end="arrow")
    lx, ly = label_at or ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    s.label_bg(lx, ly, f"«{kind}»", italic=True)


R = C1 + RX
L2 = C2 - RX
dep((R, 120), (L2 + 8, 142), "include")
dep((R, 185), (L2 + 8, 158), "include")
dep((R, 389), (R, 446), "include", label_at=(R + 55, 418), via=[(R + 40, 389), (R + 40, 446)])
dep((R - 4, 456), (L2 + 4, 482), "include", label_at=(690, 462))
dep((L2 + 4, 500), (R - 2, 521), "extend", label_at=(690, 512))
dep((R - 6, 755), (L2, 755), "include")
dep((C2, 817), (C2, 783), "extend", label_at=(C2 + 52, 801))
dep((C2, 871), (C2, 902), "include", label_at=(C2 + 55, 888))
dep((L2 + 6, 851), (R - 6, 838), "extend", label_at=(672, 840))
dep((R - 10, 905), (L2 + 22, 774), "extend", label_at=(731, 807))
dep((L2 + 22, 994), (R - 30, 853), "extend", label_at=(705, 945))

# External actors on the right, each with its own routed association lines.
right = [
    ("Supabase", "Auth + Postgres", 110, 1238, [(C2 + RX, 150), (R, 315)]),
    ("Steam", "OpenID + Web API", 330, 1222, [(R, 385), (R, 450)]),
    ("Microsoft / Xbox Live", "OAuth, XSTS, titlehub", 545, 1206, [(R, 525), (C2 + RX, 490)]),
    ("Gemini / Anthropic", "LLM ranking", 735, 1190, [(C2 + RX, 755)]),
]
for name, sub, ay, xb, targets in right:
    s.actor(1330, ay, name, sub)
    s.line([(1314, ay + 18), (xb, ay + 18)])
    lo = min([ay + 18] + [t[1] for t in targets])
    hi = max([ay + 18] + [t[1] for t in targets])
    s.line([(xb, lo), (xb, hi)])
    for tx, ty in targets:
        s.line([(xb, ty), (tx, ty)])

# Quality use cases from CIS453, now tracked as requirements.
qx, qy = 270, 965
s.rect(qx, qy, 420, 150, fill="#fffdf2", stroke="#a0aec0")
s.text(qx + 10, qy + 18, "Quality use cases from CIS453 (tracked as requirements)", size=11.5,
       weight="bold")
q = [
    "Receive Results in <10s (REQ040): partly, p95 3.3 s at 5 users",
    "Access Platform via Web Browser (REQ039): met, web on Vercel, API on Render",
    "Persist Preferences Across Sessions (REQ038): met",
    "Secure Data Handling (REQ041): met, RLS + verified JWTs",
    "No Third-Party Data Sharing (REQ041): met, TM11-91 review",
    "Use Intuitive Interface: met, TM11-99 accessibility pass",
]
for i, t in enumerate(q):
    s.text(qx + 12, qy + 40 + i * 18, "• " + t, size=11)

s.legend(1290, 905, ["same", "changed", "new", "partial"])
s.save(OUT)
print("wrote", OUT)
