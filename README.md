# Best of Framer — Framer template dataset

Open data on Framer templates, components, vectors and plugins, tracked daily
from the Framer Marketplace by **Best of Framer** ([framer.elliotli.dev](https://framer.elliotli.dev)).

Snapshot: **2026-12-25** · Rank history: daily, **2026-11-25 → 2026-12-25** (31 days) ·
Price history: **2026-08-13 → 2026-12-25** (41 snapshot dates)

## Dataset at a glance

| Metric | Value |
| --- | ---: |
| Public catalogue items | 28,186 |
| Templates (all free to remix) | 11,938 |
| Templates ranked on 2026-12-25 | 10,956 |
| Components (free / paid) | 13,819 (4,860 / 8,959) |
| Plugins (all free) | 1,746 |
| Vectors (free / paid) | 683 (278 / 405) |
| Templates with a past price above $0 | 379 |
| Daily rank rows | 323,695 |
| Price snapshot rows | 13,261 |
| Mirrored Q&A (pages / questions) | 38 / 133 |

Every template in `templates.csv` is free to remix on Framer. Paid templates
are excluded from the site and from this dataset (see [Method](#method)).

## Files

| File | Rows | One row per | Columns |
| --- | ---: | --- | --- |
| [`data/items.csv`](data/items.csv) | 28,186 | public catalogue item | `type, slug, title, author_name, category, tags, price_usd, is_free, published_at, updated_at, url` |
| [`data/templates.csv`](data/templates.csv) | 11,938 | listed free template | `slug, title, author_name, category, price_usd, rank, category_rank, best_rank, rank_change_7d, published_at, updated_at, url` |
| [`data/template-rank-history.csv`](data/template-rank-history.csv) | 323,695 | template × snapshot date | `snapshot_date, slug, rank` |
| [`data/template-price-history.csv`](data/template-price-history.csv) | 13,261 | template × price snapshot date | `slug, snapshot_date, price_usd` |
| [`data/manifest.json`](data/manifest.json) | — | export metadata | dates, counts, file sizes and SHA-256 hashes |

### Column notes

- `type` — `template`, `component`, `vector` or `plugin`.
- `price_usd` — USD, two decimals. `0.00` means free to remix on Framer.
  `is_free` is `true` when the source row has no price.
- `category` — the template's Marketplace main category slug (for example
  `saas`, `portfolio`, `home-services`); empty when an item has none.
- `tags` — pipe-separated category tags (may include `free-website-templates`
  and other tags); empty when none.
- `rank` — position on Framer Marketplace's overall template popular list on
  `rank_snapshot_date`. Positions can be sparse (the Marketplace list has
  gaps when listings leave); blank when the template was not ranked that day.
  The list ranks all marketplace templates, so values can exceed the number
  of rows in `templates.csv`.
- `category_rank` — position on the template popular list for its category on
  `rank_snapshot_date`. Blank when the category has no list or the template
  was not ranked.
- `best_rank` — best (lowest) overall rank seen in Best of Framer's tracked
  history (since May 2026).
- `rank_change_7d` — position on the latest snapshot at least 7 days before
  `rank_snapshot_date` minus the current rank. Positive = moved up. Blank when
  either snapshot is missing.
- `price_usd` in the price history file — the observed price on that snapshot
  date; `0.00` means free. Snapshots are sparse (41 distinct dates in this
  export, daily plus backfilled price changes). A positive price for a
  template that is free today is a "was $X, now free" record.
- Dates and timestamps are UTC. `url` is the canonical page on
  `framer.elliotli.dev`.

## Q&A mirror

[`answers/`](answers/README.md) mirrors the visible question-and-answer sections
from 38 static Best of Framer pages — the 30 niche guides plus eight Framer
pages (statistics, pricing, free plan, annual billing, cancellation, Webflow,
Wix and the free-templates hub): 133 questions in Markdown.

- Extracted from each page's `FAQPage` JSON-LD on the live site; no database
  access needed.
- Each file names its canonical `framer.elliotli.dev` URL and mirror date.
- Not mirrored: `/alternatives/<slug>` (100 pages of ranking-dependent Q&A).
- Refresh with `npm run mirror:answers`.

## Method

- Best of Framer tracks the public Framer Marketplace catalogue and its
  popular lists with daily snapshots. This dataset exports those observations.
- **Canonical items:** the newest source row per `(type, slug)` is kept, the
  same rule the site uses. Paid templates are then dropped: the site only
  lists free templates, so they are not here either. Components and vectors
  can be paid (their prices are included); plugins are all free.
- **Public fields only.** No remix links, checkout or preview URLs, prose
  descriptions, embeddings or user data are exported.
- **Ranks are Framer's own ordering**, not a Best of Framer score. Rankings
  move daily; rank history has a rolling 31-day window in this export and
  `best_rank` uses the full tracked history.
- The snapshot was checked against the live site:
  `data/items.csv` matches [`/schema/items.json`](https://framer.elliotli.dev/schema/items.json)
  (28,186 entries) and `templates.csv` totals match
  [`/framer-template-statistics`](https://framer.elliotli.dev/framer-template-statistics).

## Quick start

```python
import csv

templates = list(csv.DictReader(open("data/templates.csv", encoding="utf-8")))

# Top 10 free templates by current overall rank
ranked = sorted((row for row in templates if row["rank"]), key=lambda row: int(row["rank"]))
for row in ranked[:10]:
    print(f"#{row['rank']:>4}  {row['title']} — {row['author_name']} ({row['category']})")

# Free templates with at least one recorded price above $0 before going free
prices = list(csv.DictReader(open("data/template-price-history.csv", encoding="utf-8")))
was_paid = sorted({row["slug"] for row in prices if float(row["price_usd"]) > 0})
print(len(was_paid), "previously priced templates")
```

```sql
-- DuckDB: templates per category with median current rank
SELECT category, count(*) AS templates, median(rank) AS median_rank
FROM read_csv_auto('data/templates.csv')
WHERE rank IS NOT NULL
GROUP BY category ORDER BY templates DESC LIMIT 15;
```

## More from Best of Framer

- Live statistics — https://framer.elliotli.dev/framer-template-statistics
- Free Framer templates — https://framer.elliotli.dev/free-framer-templates
- Niche guides — https://framer.elliotli.dev/framer-templates-for
- Monthly reports — https://framer.elliotli.dev/reports
- Machine-readable corpus — https://framer.elliotli.dev/schema/items.json
- LLM guide — https://framer.elliotli.dev/llms.txt
- MCP server — https://framer.elliotli.dev/mcp

Best of Framer is an independent directory and is not affiliated with Framer.
Its outbound Framer links use an affiliate parameter (`?via=elliot-li`); the
dataset itself contains no tracking.

## Refresh

The export runs read-only `SELECT` queries against the site's catalogue
database and rewrites `data/*.csv` plus `data/manifest.json`.

```sh
npm install
DATABASE_URL=postgresql://user:pass@host:5432/db npm run export
# optional: rolling rank-history window (2–90 days, default 31)
npm run export -- --days=31
```

Planned cadence: monthly, after that day's snapshots. The Q&A mirror refreshes
separately from the live pages with `npm run mirror:answers` (no DB needed).

## License and attribution

Dataset, mirrored Q&A and scripts: [CC BY 4.0](LICENSE). You may use, share and
adapt the data, including commercially, if you credit Best of Framer and link to
https://framer.elliotli.dev. State if you changed the data.

Example attribution: "Source: Best of Framer, Framer template dataset
(snapshot 2026-12-25), https://framer.elliotli.dev, CC BY 4.0."

Cite this dataset:

> Best of Framer. (2026). *Best of Framer — Framer template dataset*
> (snapshot 2026-12-25) [Data set].
> https://github.com/mbelliot/best-of-framer-data

Corrections and questions: open an issue on this repository.
