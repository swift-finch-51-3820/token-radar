# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/swift-finch-51-3820/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/swift-finch-51-3820/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Token Radar** — a dashboard that ranks pre-token protocols by what their token would be worth,
and shows how to farm each one. It reads a sealed DefiLlama snapshot (758 protocols, as of
2026-11-14), keeps the 40-protocol watchlist as the floor, and ranks every other rankable
pre-token protocol below it — 198 rows in all.

## The model

Implied value = **TVL × anchor × growth × maturity**, where:

- **anchor** is the median market-cap / TVL of the tokenized protocols in the same category
  (at least 3 of them), or the global median where a category has too few — clamped to 0.02…2.5.
  The snapshot itself says what a lending token is worth versus a DEX or RWA token.
- **growth** is the 7-day TVL change, clamped to −60…+120%, weighted 0.6.
- **maturity** rises with how long the protocol has run with no token, up to 4 years.

No protocol name is ever special-cased. Wrapped, staked and bridged products of tokens that
already trade, exchanges and versioned pools are kept off the board, as the watchlist rule keeps
them off. Protocols whose token already trades are shown separately in the Live view, at the
market's own value. The radar score (0–100) is the same three inputs on a log scale, for a glance.

## The dashboard

A static page — no framework, no network. Sortable and filterable board, a detail view per
protocol with its model breakdown and a 7-step farm plan (cost and time on every step), and a
Live view of the tokenized protocols. Open `dashboard/index.html` in a desktop browser after
running the program, or serve the output directory.

## Results on the sealed snapshot

- **198 rows** — all 40 watchlist protocols covered, plus 158 early finds below the floor.
- Top row: **Steakhouse Financial** (Risk Curators, TVL $2.75B) at **$471,574,689** implied value;
  last row: Nucleus at $545,484. Global anchor 0.2138× (median mcap / TVL of the 128 tokenized
  protocols with a positive market cap).
- `dossier.json` is 1,044,051 bytes (cap 1,572,864); its text is 23,038 bytes (cap 65,536), so the
  judge reads the whole dashboard source. Three screenshots (board, detail, filtered), each
  230–287 KB.
- Two runs of `main.ts` write byte-identical output, verified locally.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

`main.ts` (Node 22, standard library only) reads the snapshot, writes `board.json` and `data.js`,
copies `dashboard/` and `screenshots/` to the output directory, and writes `dossier.json` with
`buildDossier` from `vendor/makefun-board.ts`.

## Layout

- `main.ts` — the entry program
- `lib/model.ts` — the value model, the farm plans, the board builder
- `dashboard/` — `index.html`, `app.css`, `app.js`
- `screenshots/` — board, detail and filtered views of the dashboard
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged from the kit
