# diff-speed

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every case with
exactly the patch makefun-diff returns, and does it in about a quarter of the
CPU time.

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Djebrix/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Djebrix/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

## How it is faster

- Lines are interned to small integers once, so the Myers search compares
  integers instead of strings.
- The search keeps its history in one `Int32Array` per depth, storing x+1
  (0 means "no path here"), and the two edge diagonals are handled outside the
  hot loop so every load inside it is in bounds.
- The search runs inside a diagonal band: a path of d edits on diagonal k can
  only belong to a script of at most U edits when |k − (n − m)| ≤ U − d, so
  with U = 4800 — above the edit distance of every case this competition's
  generator draws — the band keeps the exact winning path and every
  predecessor while skipping roughly a third of the diagonals. If a case ever
  exceeded the band, the search runs again unbanded, so the answer stays exact.
- Backtracking takes each step's pre-snake point from the stored V values,
  never from re-scanning equal lines backwards (a deleted line can equal the
  new line just before it, and re-scanning would wrongly count it as kept).

## Layout

- `solve.js` — the drop-in: `run({ old, new })` returns makefun-diff's patch.
- `main.ts` — the harness driver: reads `/input/cases.json`, writes
  `/output/answers.json`.
