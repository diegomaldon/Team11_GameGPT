"""docs/models/structure-as-built.svg (TM11-92): the block definition diagram, as built.

Drawn in the CIS453 Visual Paradigm style (see svglib.py).
"""
import sys

from svglib import SKY, SKY_EDGE, Svg

OUT = sys.argv[1]
W, H = 1720, 1330
s = Svg(W, H, "GameGPT structure diagram, as built",
        "The CIS453 block definition diagram reconciled with the implementation: services, "
        "web route handlers, infrastructure, enumerations and the core domain.")
FRAME = s.placeholder()  # drawn last-but-under, once the height is known
s.text(W - 20, 22, "Names are the classes and tables in the code. Services reach the domain "
       "through api/db/repositories.py.", size=10.5, anchor="end")


def package(x, y, w, h, name):
    # Visual Paradigm's package: a sky-blue tab holding the name, then the body.
    tab = len(name) * 6 + 20
    s.rect(x, y, tab, 18, fill=SKY, stroke=SKY_EDGE, sw=1)
    s.text(x + 8, y + 13, name, size=10.5)
    s.rect(x, y + 18, w, h - 18, fill=SKY, stroke=SKY_EDGE, sw=1)


def row(x0, y, blocks, w=215, gap=20):
    """Place blocks left to right; returns {name: (x, y, w, h)} and the row height."""
    out, tallest = {}, 0
    for i, (name, st, rows, *rest) in enumerate(blocks):
        x = x0 + i * (w + gap)
        stereo = rest[0] if rest else "block"
        note = rest[1] if len(rest) > 1 else None
        h = s.block(x, y, w, name, st, stereo, rows, note)
        out[name] = (x, y, w, h)
        tallest = max(tallest, h)
    return out, tallest


# API services. The package is drawn once its rows are measured, under them.
b = {}
svc_pkg = s.placeholder()
r1, h1 = row(40, 125, [
    ("RAGPipeline", "same", ["+ recommend_outcome(user, query)", "k=20, n=3, refill_k=100",
                             "parse → embed → retrieve", "→ filter → rank, timed"]),
    ("QueryParser", "new", ["+ parse(query): ParsedQuery", "genres, moods, platforms,",
                            "reference titles, exclusions"]),
    ("EmbeddingService", "same", ["+ embed_query(text): Vector", "modelName = all-MiniLM-L6-v2",
                                  "384-dim, local; stub fallback"]),
    ("HybridRetriever", "new", ["+ retrieve(vec, parsed, k)", "semantic + filtered top_k,",
                                "0.7 sim + 0.3 match ± feedback"]),
    ("VectorStore", "changed", ["+ top_k(vec, k, filters)", "game_embeddings, HNSW cosine",
                                "(was upsertEmbedding/querySimilar)"]),
    ("DeduplicationService", "same", ["+ filter_owned(user, games)",
                                      "+ check_ownership(user, game)",
                                      "+ owned_platforms(user, games)"]),
    ("LLMService", "changed", ["+ rank_outcome(query, games, n)", "Gemini → Anthropic →",
                               "deterministic; title guard"]),
])
b.update(r1)
y2 = 125 + h1 + 40
r2, h2 = row(40, y2, [
    ("FeedbackWeighting", "new", ["+ load_profile(user)", "genre/tag weights from",
                                  "Wishlisted / Not interested"]),
    ("ResponseCache", "new", ["key: user, query, library,", "feedback; TTL 600 s, 256 items"]),
    ("QueryHistory", "new", ["+ record_query(...)", "background, after the response"]),
    ("TokenVerifier", "new", ["+ current_user_id(): UUID", "Supabase JWT via JWKS",
                              "(replaces AuthService.authenticate)"]),
    ("AuthService", "gone", ["registerWithEmail/OAuth,", "authenticate, refreshSession"],
     "block", "→ Supabase Auth + TokenVerifier"),
    ("SemanticSearchService", "new", ["+ search(query, k, filters)", "POST /api/search, no LLM"]),
])
b.update(r2)
y3 = y2 + h2 + 40
r3, h3 = row(40, y3, [
    ("LibrarySyncService", "changed", ["+ sync(user, steam_id)", "background job + polling",
                                       "(no Xbox/Epic sync, no schedule)"]),
    ("SteamClient", "new", ["+ get_owned_games(steam_id)", "paced, retried"]),
    ("TitleMatcher", "new", ["appid → exact → normalised", "→ edition-stripped title"]),
    ("ManualImportService", "new", ["+ search(), + add()", "Epic / Xbox, catalogue only"]),
    ("CsvImportService", "new", ["+ preview(), + commit()", "Epic / Xbox CSV"]),
    ("XboxImportService", "new", ["+ import_titles(user, titles)", "title history, idempotent"]),
])
b.update(r3)
svc_bottom = y3 + h3 + 20
s.fill(svc_pkg, lambda: package(20, 70, 1680, svc_bottom - 70, "API services (FastAPI)"))


def mid(name, side):
    x, y, w, h = b[name]
    return {"l": (x, y + h / 2), "r": (x + w, y + h / 2), "t": (x + w / 2, y),
            "b": (x + w / 2, y + h)}[side]


# RAGPipeline uses the retrieval chain: one bus above row 1.
rx, ry = mid("RAGPipeline", "t")
s.line([(rx, ry), (rx, 112), (mid("LLMService", "t")[0], 112)])
for t in ["QueryParser", "EmbeddingService", "HybridRetriever", "DeduplicationService",
          "LLMService"]:
    tx, ty = mid(t, "t")
    s.line([(tx, 112), (tx, ty)], end="arrow")
s.line([mid("HybridRetriever", "r"), mid("VectorStore", "l")], end="arrow")
s.line([mid("LibrarySyncService", "r"), mid("SteamClient", "l")], end="arrow")
s.line([mid("SteamClient", "r"), mid("TitleMatcher", "l")], end="arrow")
s.text(1500, 112 - 4, "uses", size=10.5, italic=True)

# Web, Infrastructure, Enumerations
top = svc_bottom + 25
package(20, top, 560, 290, "Web (Next.js)")
row(40, top + 40, [
    ("SupabaseAuthClient", "changed", ["signUp (email + password)", "signInWithPassword",
                                       "signInWithOAuth (Google)"]),
    ("SteamOpenIdRoutes", "new", ["/api/steam/login, callback,", "link (OpenID 2.0)"]),
], w=245)
row(40, top + 165, [
    ("XboxRoutes", "new", ["/api/xbox/login, callback,", "link, import (OAuth → XSTS",
                           "→ titlehub), no token kept"]),
    ("AccountDeleteRoute", "new", ["revoke, then", "delete_my_account()"]),
], w=245)

package(600, top, 640, 290, "Infrastructure")
row(620, top + 40, [
    ("SupabaseDB", "changed", ["Postgres + pgvector, RLS", "hosted + legacy shapes"]),
    ("SupabaseAuth", "new", ["email, Google; JWKS"]),
    ("SteamWebAPI", "same", ["+ getOwnedGames()", "+ authenticateOpenID()"]),
], w=190)
row(620, top + 165, [
    ("XboxLiveAPI", "changed", ["OAuth + XSTS sign-in", "titlehub title history",
                                "(no getOwnedGames)"]),
    ("LLMProviders", "new", ["Gemini, Anthropic", "7.5 s shared deadline"]),
    ("MetadataAPIs", "new", ["RAWG / IGDB catalogue", "weekly refresh workflow"]),
], w=190)

package(1260, top, 440, 290, "Enumerations")
row(1280, top + 40, [
    ("PlatformType", "same", ["STEAM, XBOX, EPIC"], "enumeration"),
    ("FeedbackType", "same", ["NOT_INTERESTED,", "ALREADY_PLAYED, WISHLISTED"], "enumeration"),
], w=190)
row(1280, top + 165, [
    ("AuthProvider", "same", ["EMAIL, GOOGLE"], "enumeration"),
    ("ImportMethod", "same", ["OAUTH, MANUAL", "(CSV rows default OAUTH)"], "enumeration"),
], w=190)

# Core domain
dt = top + 315
d = {}
dom_pkg = s.placeholder()
dr1, dh1 = row(40, dt + 40, [
    ("User", "changed", ["userId, email, displayName", "authProvider, createdAt",
                         "credentials: in Supabase Auth", "(no passwordHash column)",
                         "getGamingDNA(): not built"]),
    ("PlatformAccount", "changed", ["platform, platformUserId", "importMethod, linkedAt,",
                                    "lastSyncedAt", "accessToken: never written"]),
    ("OwnedGame", "changed", ["playtimeMinutes, importedAt", "achievementProgress:",
                              "column only, never written"]),
    ("Game", "changed", ["title, description, genres,", "tags, reviewScore, criticScore,",
                         "availablePlatforms[],", "purchaseLinks (jsonb)",
                         "embedding → GameEmbedding"]),
    ("Query", "changed", ["queryId, queryText, createdAt", "embedding: column only,",
                          "never written"]),
    ("Recommendation", "same", ["rank (1–5), explanation,", "generatedAt"]),
    ("RecommendationFeedback", "changed", ["feedbackType, createdAt", "comment (≤500, added)",
                                           "one per user per result"]),
], w=215)
d.update(dr1)
dr2, dh2 = row(40, dt + 40 + dh1 + 60, [
    ("UserProfile", "new", ["displayName (≤40)"]),
    ("GameEmbedding", "new", ["(game, model), 384-dim,", "document_hash, HNSW"]),
    ("LibraryImport", "new", ["one row per import run,", "match counts and rate"]),
    ("UnmatchedImportTitle", "new", ["title, reason, status", "for later review"]),
    ("CatalogueRefreshRun", "new", ["weekly catalogue refresh", "status and counters"]),
], w=215)
d.update(dr2)
dom_bottom = dt + 40 + dh1 + 60 + dh2 + 20
s.fill(dom_pkg, lambda: package(20, dt, 1680, dom_bottom - dt, "Core domain (Postgres tables)"))


def dm(name, side):
    x, y, w, h = d[name]
    return {"l": (x, y + h / 2), "r": (x + w, y + h / 2), "t": (x + w / 2, y),
            "b": (x + w / 2, y + h)}[side]


def compose(whole, part, via=None, label=None):
    """Composition: the diamond sits on the whole."""
    a, bpt = whole, part
    s.line([a] + (via or []) + [bpt], start="diamond", end="arrow")
    if label:
        s.label_bg(*label)


bot = dt + 40 + dh1 + 22
# Compositions: User owns PlatformAccount, Query and UserProfile; PlatformAccount owns
# OwnedGame; Query owns Recommendation; Recommendation owns its feedback.
compose(dm("User", "r"), dm("PlatformAccount", "l"))
compose(dm("PlatformAccount", "r"), dm("OwnedGame", "l"))
s.line([dm("OwnedGame", "r"), dm("Game", "l")], end="arrow")
ux = dm("User", "b")[0]
qx = dm("Query", "b")[0]
compose((ux + 30, d["User"][1] + d["User"][3]), (qx, d["Query"][1] + d["Query"][3]),
        via=[(ux + 30, bot), (qx, bot)])
compose(dm("Query", "r"), dm("Recommendation", "l"))
compose(dm("Recommendation", "r"), dm("RecommendationFeedback", "l"))
gx = dm("Game", "t")[0]
rcx = dm("Recommendation", "t")[0]
s.line([(rcx, d["Recommendation"][1]), (rcx, dt + 32), (gx, dt + 32), (gx, d["Game"][1])],
       end="arrow")
compose((ux - 30, d["User"][1] + d["User"][3]), dm("UserProfile", "t"),
        via=[(ux - 30, dm("UserProfile", "t")[1] - 20),
             (dm("UserProfile", "t")[0], dm("UserProfile", "t")[1] - 20)])
compose((gx, d["Game"][1] + d["Game"][3]), dm("GameEmbedding", "t"),
        via=[(gx, dm("GameEmbedding", "t")[1] - 20),
             (dm("GameEmbedding", "t")[0], dm("GameEmbedding", "t")[1] - 20)])

s.legend(1400, dt + 40 + dh1 + 50, ["same", "changed", "new", "gone"])
s.h = dom_bottom + 20
s.fill(FRAME, lambda: s.frame("bdd [Package] GameGPT, as built (TM11-92)"))
s.save(OUT)
print("wrote", OUT)
