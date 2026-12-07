# RuyiCI Status Dashboard

A static, independent, no-framework status console. The deployed dashboard is available at <https://ruyici.github.io/ruyici-status/>.

## Current data

The files under `data/` are a validated live export, not illustrative data. The current snapshot was generated on 2026-11-27 and is now stale; it must not be interpreted as current CI status.

Incident evaluation is unavailable, so empty incident lists do not mean that there are no incidents. History coverage is partial, and the current export contains no eligible historical observations. The dashboard preserves these distinctions and does not infer missing results.

## Local preview

From this directory, run:

```sh
python -m http.server 8000
```

Open <http://localhost:8000>. Opening `index.html` directly as a `file://` URL will normally fail because browsers restrict local `fetch` requests.

Run the dependency-free tests and validate the deployed snapshot with:

```sh
node --test
node scripts/validate-snapshot.mjs data
```

To validate or preview a monitor export without modifying this repository:

```sh
node scripts/validate-snapshot.mjs ../ruyici-status-monitor/data/stage3-export/current
node scripts/serve-live.mjs ../ruyici-status-monitor/data/stage3-export/current 8000
```

Then open <http://127.0.0.1:8000>. The preview server binds only to localhost; stop it with Ctrl-C.

## GitHub Pages

The `Deploy to GitHub Pages` workflow publishes the repository root on pushes to `main` and on manual dispatch. In the repository's **Settings > Pages** screen, set **Source** to **GitHub Actions**. The workflow uses only `contents: read`, `pages: write`, and `id-token: write` permissions and deploys through the protected `github-pages` environment.

## Data contract

- All three documents must have `schema_version` exactly `1.1.0`.
- `snapshot_id`, `generated_at`, and `data_kind` must match across all three documents.
- Snapshot IDs use strict UUID syntax. Browser links may use any HTTPS host, but URLs with credentials are rejected.
- Browser-side guards verify required structures and safety-critical relationships before rendering. They are deliberately not a replacement for JSON Schema validation in the producer pipeline.
- Incident unavailability is distinct from zero incidents.
- Partial history is displayed only as observed counts with a warning. Charts and trend claims are suppressed.
- Unavailable history displays no counts or charts; zero-valued transport fields are not presented as observations.
- Freshness is recalculated in the browser from each reference timestamp and the current time. Exported `age_seconds` values are not treated as permanently current.
- A failed refresh leaves an already-rendered coherent dashboard visible with a refresh error. A failed initial load remains unavailable.

Exact revised 1.1.0 producer schemas are copied under `schemas/` for reference and pipeline validation.

## Boundaries

This dashboard is static and read-only. It does not collect CI data, evaluate incidents, validate full JSON Schema in the browser, infer missing values, or reconcile mismatched snapshots. Deployment publishes only the data already committed to this repository.
