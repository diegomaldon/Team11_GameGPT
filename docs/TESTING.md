# GameGPT — Testing

How the test suites run and what CI holds them to. Conventions for writing tests are
in [CODING_CONVENTIONS.md](CODING_CONVENTIONS.md#testing).

| Suite | Runs | CI job |
|-------|------|--------|
| Web unit and component tests | `cd web && npm test -- --run` (Vitest) | Unit tests |
| API unit tests, offline | `python -m pytest api/tests/<file>` | API tests (a torch-free subset) |
| API tests against Postgres | seeded `pgvector/pgvector:pg16` | Seeded DB tests |
| Catalogue ingest scripts | `cd scripts && python -m unittest` | API tests |
| Browser end to end | `cd web && npm run test:e2e` (Playwright) | not in CI |

## Coverage gate (TM11-98)

CI measures coverage on every PR and push to main, reports it, and fails the build on
two thresholds:

| Threshold | API | Web | Checked by |
|-----------|-----|-----|------------|
| **Overall floor** | 90% of lines in `api/` | lines 78%, statements 78%, branches 88%, functions 82% | API: the Coverage job. Web: the Unit tests job (`thresholds` in `web/vitest.config.ts`) |
| **New code** | 80% of the lines a PR adds or changes | 80% | the Coverage job, with `diff-cover` against the PR's base branch |

When the gate went in, main measured:
- API: 91.2% from the API tests job alone. The Seeded DB tests add the database code on top of that.
- Web: lines 79.8%, branches 90.0%, functions 84.0%.

The floors sit about 2 points under those numbers. That catches a real drop without
failing on noise. The new-code threshold is what moves coverage up over time: a PR can't
add untested code even where old code is untested.

**Changing a threshold:** raise a floor when coverage has grown past it. Never lower one
to get a PR through; add the tests instead. Any change goes in the PR description, for
the reviewers to agree.

### How it's measured
- **API:**
  - Every pytest step in the API tests and Seeded DB tests jobs appends to one coverage
    file per job. `PYTEST_ADDOPTS` passes `--cov --cov-append` and `.coveragerc` sets the
    source.
  - The Coverage job combines the two files, so the floor covers what both jobs run.
  - Its step summary has the per-file table, and `coverage.xml` feeds `diff-cover`.
- **Web:**
  - `vitest run --coverage` (V8) writes `web/coverage/lcov.info`, which is uploaded as the
    `coverage` artifact.
  - The Coverage job prefixes its paths with `web/` so they match git's diff, then runs
    `diff-cover`.
- **New code:** the per-file results appear in the Coverage job's summary. On a push to
  main there's no diff, so only the floors apply.

Locally:

```bash
# API: the whole suite, or any subset
python -m pytest api/tests --cov --cov-report=term
python -m diff_cover.diff_cover_tool coverage.xml --compare-branch=origin/main   # after: coverage xml

# Web
cd web && npx vitest run --coverage
```

### Exclusions
Only code that isn't unit-testable source is excluded. Untested logic stays in the
numbers as known debt, so the report shows where tests are missing. Each exclusion and
its reason:

| Excluded | Where | Why |
|----------|-------|-----|
| `api/tests/*` | `.coveragerc` | the tests themselves |
| `api/run.py` | `.coveragerc` | starts uvicorn; no logic |
| `if TYPE_CHECKING:`, `if __name__ == "__main__":`, `raise NotImplementedError`, `...` bodies | `.coveragerc` `exclude_also` | never run under test by design |
| `scripts/` | not in `source` | tested with `unittest` from `scripts/` in the API tests job, but not measured. Most of it is one-off ingest and eval tooling run by hand |
| `**/*.test.*`, `**/*.d.ts`, `**/*.config.*` | `web/vitest.config.ts` | tests, generated types (`lib/api/schema.d.ts`) and tool config |
| `e2e/**` | `web/vitest.config.ts` | the Playwright suite, run on its own |
| `app/layout.tsx`, `app/(app)/layout.tsx`, `app/error.tsx`, `app/global-error.tsx`, `app/providers.tsx` | `web/vitest.config.ts` | Next.js shells with no logic of their own, exercised by the e2e suite |

The largest untested web files are `app/(app)/settings/page.tsx`, `app/signin/page.tsx`,
`components/AppShell.tsx` and the `app/api/*` route handlers. Testing them is the quickest
way to raise the web floor.
