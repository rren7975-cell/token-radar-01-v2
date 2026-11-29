# Token Radar

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/rren7975-cell/token-radar-01-v2/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/rren7975-cell/token-radar-01-v2/reward.svg)](https://make.fun/bounty/token-radar-01)

The best token launch radar for [token-radar-01](https://make.fun/bounty/token-radar-01):
a program that reads a frozen snapshot of every protocol DefiLlama tracks, works out which ones
still record no token, ranks them by what their launch would be worth, and hands you a web
dashboard with the board, a detail view for every protocol, and the steps to farm each one.

## The model — peerfit-3

The value is fitted at run time from the snapshot itself, never from a hand-kept list of names:

```
log(mcap) = a + b·log(TVL) + c·log(1 + chains) + category offset + growth adj. + age adj.
```

- **Peers:** the 128 protocols in the snapshot that already record a token with a positive
  market cap. The regression is fitted on them by least squares at run time.
- **Category offset:** each category's median peer residual, shrunk by `n / (n + 8)`, so one
  outlier peer cannot drag a whole category.
- **Growth adjustment:** `clamp(0.012 · change_7d, −0.25, +0.25)` log points — a fast-growing
  protocol is worth a little more, a shrinking one a little less.
- **Age adjustment:** `clamp(−0.06 · log1p(age_days / 365), −0.20, 0)` log points — a protocol
  listed long ago with still no token is marked down a little; a recently listed one is untouched.

A protocol that records no token gets its implied launch value by running the same formula on its
own TVL, chain count, category, growth and listing age.

## Validation

Held out on a slug-hash split — FNV-1a hash of the slug, `mod 4 == 0` held out (29 of the 128
peers), fitting and scoring the whole pipeline (regression + median offsets + adjustments):

- **Full model: log-RMSE 1.950, median absolute log error 0.901**
- Base regression only on the same split: log-RMSE 1.985, median 1.019
- Flat 0.25×TVL rule on the same split: log-RMSE 2.263, median 1.441

The category offsets and the bounded adjustments are what pull the median error down; the flat
TVL rule looks close on RMSE only because a few huge misses dominate that number.

## The board

197 rows: the snapshot's whole 40-protocol watchlist, plus the 157 pre-token protocols below the
floor with the most TVL that pass the house watchlist's own eligibility rule (no wrapped, staked or
bridged product of a token that already trades, and no exchange, bridge or liquid-staking
category). Every row carries an 8-step farm plan — two category-specific actions, a
weekly repeat, a second chain, following announcements, a "what to watch" step, and a monthly
review — and every step states what it costs and how long it takes.

Rank 1 on this snapshot is the protocol the model values most; the dashboard's detail view shows
exactly how each value is built, line by line, starting with the base value from TVL.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

Node 22 or later, standard library only. It writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` into the output directory. Run it twice and the outputs are
byte-identical.

## Layout

- `main.ts` — entrypoint: reads the snapshot, fits the model, writes every output
- `lib/model.ts` — peerfit-3: fitting, prediction, board selection, farm plans
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte
- `dashboard/` — the static page (index.html, app.css, app.js); renders with no network
- `screenshots/` — the board, a protocol detail view, and the watchlist-filtered view

A protocol is described as recording no token when the snapshot carries no token for it — that
is the record, not proof that it has none.
