"""docs/models/recommend-sequence.svg (TM11-92): the recommendation flow as implemented.

Drawn in the CIS453 Visual Paradigm style (see svglib.py): ":Class" lifeline heads.
"""
import sys

from svglib import BLOCK, INK, Svg

OUT = sys.argv[1]

LIVES = [
    ("user", "User", None),
    ("web", "Discover page", "web/app/(app)/page.tsx"),
    ("api", "POST /api/recommend", "routers/recommend.py"),
    ("cache", "ResponseCache", None),
    ("dedup", "DeduplicationService", None),
    ("fw", "FeedbackWeighting", None),
    ("rag", "RAGPipeline", None),
    ("qp", "QueryParser", None),
    ("emb", "EmbeddingService", None),
    ("hr", "HybridRetriever", "+ VectorStore"),
    ("llm", "LLMService", "Gemini → Anthropic"),
    ("db", "Supabase Postgres", None),
]
GAP = 128
X0 = 80
x = {k: X0 + i * GAP for i, (k, _, _) in enumerate(LIVES)}
W = X0 + GAP * (len(LIVES) - 1) + 90
TOP = 90

steps = []  # filled below, then drawn


def msg(a, b, label, ret=False, note=None):
    steps.append(("msg", a, b, label, ret, note))


def selfmsg(a, label, left=False):
    steps.append(("self", a, None, label, left, None))


def frame(kind, cond, lives):
    steps.append(("open", kind, cond, lives))


def mid_frame(cond):
    steps.append(("else", cond))


def close():
    steps.append(("close",))


msg("user", "web", "types a description, presses Search")
msg("web", "api", "recommend(query): Bearer token, 15 s timeout")
selfmsg("api", "TokenVerifier: current_user_id() → 401 if bad")
frame("par", "both fail soft", ["api", "db"])
msg("api", "dedup", "library_fingerprint(user)")
msg("dedup", "db", "owned_games")
mid_frame("")
msg("api", "fw", "load_profile(user)")
msg("fw", "db", "recommendation_feedback")
close()
msg("api", "cache", "get(user, query, library + feedback fingerprints)")
frame("alt", "cache hit", ["api", "db"])
msg("cache", "api", "copy of the cached outcome", ret=True)
mid_frame("miss")
msg("api", "rag", "recommend_outcome(user, query, profile)")
msg("rag", "qp", "parse  [stage: parse]")
msg("qp", "rag", "genres, moods, platforms, titles", ret=True)
msg("rag", "emb", "embed_query  [stage: embed]")
msg("emb", "rag", "384-dim vector (MiniLM)", ret=True)
msg("rag", "hr", "retrieve(vector, parsed, k=20)  [stage: retrieve]")
msg("hr", "db", "semantic top 50 ∥ filtered top 50 (concurrent)")
selfmsg("hr", "merge, score, apply feedback")
msg("hr", "rag", "20 candidates", ret=True)
msg("rag", "dedup", "filter_owned(user, candidates)  [stage: filter]")
msg("dedup", "rag", "unowned candidates", ret=True)
frame("opt", "fewer than 3 left", ["rag", "hr", "dedup"])
msg("rag", "hr", "retrieve(k=100), filter only the new games")
close()
frame("alt", "none left", ["dedup", "llm"])
selfmsg("rag", "notice all_owned, LLM skipped")
mid_frame("candidates")
msg("rag", "llm", "rank_outcome(query, candidates, n=3)  [stage: rank]")
selfmsg("llm", "Gemini, then Anthropic (7.5 s shared), else deterministic", left=True)
selfmsg("llm", "title guard drops picks not in the candidates", left=True)
msg("llm", "rag", "3 ranked picks + reasons", ret=True)
close()
msg("rag", "api", "RecommendOutcome", ret=True)
msg("api", "cache", "put (not when ranking_degraded)")
close()
msg("api", "web", "200 RecommendResponse + Server-Timing", ret=True)
frame("async", "background task, after the response", ["api", "db"])
msg("api", "db", "record_query: queries + recommendations, one transaction")
close()
msg("web", "user", "3 cards: rank, title, reason, stores", ret=True)
msg("web", "api", "prefetch GET /api/games/{id}: owned_on, purchase_links")

ROW = 34
_n = {k: len([t for t in steps if t[0] == k]) for k in ("msg", "self", "open", "else", "close")}
H = int(TOP + 85 + ROW * (_n["msg"] + _n["self"] + _n["open"])
        + ROW * 0.6 * _n["else"] + 18 * _n["close"] + 30)
s = Svg(W, H, "Recommendation sequence, as built",
        "From typing a query on Discover to three ranked picks: auth, cache, parse, embed, "
        "hybrid retrieval, ownership filter with refill, LLM ranking with fallback, and the "
        "background history write.")
s.frame("sd [Interaction] Recommend, as implemented (TM11-92)")
s.text(W - 20, 22, "[stage: …] marks the Server-Timing stages. Purchase links and ownership "
       "badges come from the game detail call at the end.", size=10.5, anchor="end")

# Lifeline heads and lines
for k, name, sub in LIVES:
    cx = x[k]
    if k == "user":
        s.actor(cx, TOP - 18, "")
        s.text(cx, TOP + 50, name, size=11, anchor="middle")
    else:
        w = 116
        # Visual Paradigm lifeline head: ":Class" in a pale-blue box, heavy border.
        label = name if name[0] in "/P" or " " in name else f":{name}"
        s.rect(cx - w / 2, TOP, w, 44 if sub else 34, fill=BLOCK, stroke=INK, sw=1.5)
        s.text(cx, TOP + 20, label, size=11 if len(label) < 17 else 10, anchor="middle")
        if sub:
            s.text(cx, TOP + 36, sub, size=9.5, anchor="middle")
    s.line([(cx, TOP + 60), (cx, H - 30)], dash="5 4", color=INK)

y = TOP + 85
stack = []
frames = []
for st in steps:
    if st[0] == "open":
        _, kind, cond, lives = st
        xs = [x[l] for l in lives]
        stack.append({"kind": kind, "x0": min(xs) - 58, "x1": max(xs) + 58, "y0": y - 16,
                      "elses": [], "cond": cond})
        y += ROW
    elif st[0] == "else":
        stack[-1]["elses"].append((y - 16, st[1]))
        y += ROW * 0.6
    elif st[0] == "close":
        f = stack.pop()
        f["y1"] = y - 10
        frames.append(f)
        y += 18
    elif st[0] == "self":
        _, a, _, label, left, _ = st
        ax = x[a]
        s.line([(ax, y - 6), (ax + 28, y - 6), (ax + 28, y + 8), (ax + 2, y + 8)], end="solid")
        if left:
            s.label_bg(ax - 8 - len(label) * 3.1, y + 3, label, size=11, bg="#ffffff")
        else:
            s.text(ax + 34, y + 5, label, size=11)
        y += ROW
    else:
        _, a, b, label, ret, _ = st
        ax, bx = x[a], x[b]
        s.line([(ax, y), (bx, y)], dash="6 4" if ret else None, end="arrow" if ret else "solid")
        lx = (ax + bx) / 2
        s.label_bg(lx, y - 7, label, size=11, bg="#ffffff")
        y += ROW

for f in frames:
    s.rect(f["x0"], f["y0"], f["x1"] - f["x0"], f["y1"] - f["y0"], fill="none",
           stroke=INK, sw=1)
    tag = f["kind"]
    tw = len(tag) * 7 + 14
    s.add(f'<path d="M{f["x0"]},{f["y0"]} h{tw} v12 l-6,6 h-{tw - 6} Z" fill="#ffffff" '
          f'stroke="{INK}" stroke-width="1"/>')
    s.text(f["x0"] + 5, f["y0"] + 13, tag, size=10.5, weight="bold")
    if f["cond"]:
        s.text(f["x0"] + tw + 6, f["y0"] + 13, f"[{f['cond']}]", size=10.5,
               italic=True)
    for ey, cond in f["elses"]:
        s.line([(f["x0"], ey), (f["x1"], ey)], dash="5 4", color=INK, sw=1)
        if cond:
            s.text(f["x0"] + 6, ey + 13, f"[{cond}]", size=10.5, italic=True)

s.save(OUT)
print("wrote", OUT, W, H)
