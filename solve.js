// A faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns, for { old, new }, exactly the patch makefun-diff 1.0.0
// returns: lines are cut after every "\n" (a "\r" stays part of its line), the
// common prefix of lines is kept, then the common suffix of what is left, and
// between them Myers's greedy search runs from the first lines, keeping on each
// diagonal the path reaching furthest into the old text, with a deletion winning
// over an insertion when both reach the same point, never moving past either
// text's end, pruning no edge diagonal, and following every run of equal lines
// as far as it goes; the first path to reach both ends is the script. The patch
// is "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per hunk
// "@ os ol ns nl" and one line per covered line ("=" kept, "-" deleted,
// "+" inserted); each change run lists deletions before insertions and shows up
// to 3 kept lines before and after it, two runs at most 6 kept lines apart
// sharing a hunk; a line ending its text with no newline is written with one
// and followed by a "%" line; identical texts are the first line alone.
//
// Speed comes from three places. Lines are interned to small integers once, so
// the search compares ints instead of strings. The search keeps its history in
// one Int32Array per depth, storing x+1 (0 means "no path here"), and the two
// edge diagonals are handled outside the hot loop so every load inside it is
// in bounds. And the search runs inside a diagonal band: a path of d edits on
// diagonal k can only belong to a script of at most U edits when
// |k - (n - m)| <= U - d (each further edit moves the diagonal by one, snakes
// never move it), so with U = 4800 — above the edit distance of every case
// this competition's generator draws — the band keeps the exact winning path
// and its every predecessor while skipping roughly a third of the diagonals.
// If a case ever exceeded the band, the search simply runs again unbanded, so
// the answer stays exact.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const BAND_U = 4800;

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) return headerOnly(lineCount(oldText));

  // Cut both texts into lines (each keeping its "\n", the last one without when
  // the text does not end in one) and intern every distinct line to an id.
  const ids = new Map();
  let nextId = 0;
  const oldLines = [];
  const newLines = [];
  const oldIds = [];
  const newIds = [];
  let start = 0;
  let cut = oldText.indexOf('\n', start);
  while (cut !== -1) {
    const line = oldText.slice(start, cut + 1);
    oldLines.push(line);
    oldIds.push(intern(line));
    start = cut + 1;
    cut = oldText.indexOf('\n', start);
  }
  if (start < oldText.length) {
    const line = oldText.slice(start);
    oldLines.push(line);
    oldIds.push(intern(line));
  }
  start = 0;
  cut = newText.indexOf('\n', start);
  while (cut !== -1) {
    const line = newText.slice(start, cut + 1);
    newLines.push(line);
    newIds.push(intern(line));
    start = cut + 1;
    cut = newText.indexOf('\n', start);
  }
  if (start < newText.length) {
    const line = newText.slice(start);
    newLines.push(line);
    newIds.push(intern(line));
  }
  const n = oldLines.length;
  const m = newLines.length;
  const a = Int32Array.from(oldIds);
  const b = Int32Array.from(newIds);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const midA = a.subarray(prefix, n - suffix);
  const midB = b.subarray(prefix, m - suffix);

  let ops = myersOps(midA, midB, BAND_U);
  if (ops === null) ops = myersOps(midA, midB, 0);
  return format(oldLines, newLines, n, m, prefix, suffix, ops);

  function intern(line) {
    let id = ids.get(line);
    if (id === undefined) {
      id = nextId++;
      ids.set(line, id);
    }
    return id;
  }
}

/** The header alone, for identical texts. */
function headerOnly(n) {
  return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
}

/** How many lines a text holds. */
function lineCount(text) {
  if (text === '') return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return text.charCodeAt(text.length - 1) === 10 ? count - 1 : count;
}

/**
 * The edit script of A into B as [kind, count] runs (0 keep, 1 delete, 2
 * insert), in order — makefun-diff's greedy Myers, with the deletion winning
 * every tie. With U > 0 the search stays inside the band |k - (n - m)| <= U - d
 * and returns null when no path reaches both ends inside it; with U = 0 it runs
 * the full search and always finds one.
 */
function myersOps(A, B, U) {
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [[2, m]];
  if (m === 0) return [[1, n]];
  const finalK = n - m;
  const banded = U > 0;
  // The band can only narrow the diagonal range once d passes (U - |finalK|)/2:
  // before that, finalK - (U - d) <= -d and finalK + (U - d) >= d, so the
  // full range already lies inside it.
  const bandStart = banded ? Math.floor((U - Math.abs(finalK)) / 2) + 1 : Infinity;
  // History: Vs[d] is an Int32Array of length 2d+1; entry k sits at k+d and
  // holds the furthest x reached on that diagonal plus one (0 = no path).
  const Vs = [];
  const v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < n && y < m && A[x] === B[y]) { x++; y++; }
  v0[0] = x + 1;
  Vs.push(v0);
  if (x >= n && y >= m) return [[0, x]];
  const dMax = banded ? Math.min(U, n + m) : n + m;
  let D = -1;
  let K = 0;
  outer:
  for (let d = 1; d <= dMax; d++) {
    const V = new Int32Array(2 * d + 1);
    const Vp = Vs[d - 1];
    let klo = -d;
    let khi = d;
    if (d >= bandStart) {
      const w = U - d;
      if (finalK - w > klo) klo = finalK - w;
      if (finalK + w < khi) khi = finalK + w;
      if (((klo + d) & 1) !== 0) klo++;
      if (((khi + d) & 1) !== 0) khi--;
    }
    if (klo > khi) { Vs.push(V); continue; }
    const ilo = (klo + d) / 2;
    const ihi = (khi + d) / 2;
    // Diagonal -d: an insertion only, from the previous depth's diagonal 0.
    if (klo === -d) {
      const ad = Vp[0];
      if (ad !== 0 && ad - 2 + d < m) {
        let nx = ad - 1;
        let ny = nx + d;
        while (nx < n && ny < m && A[nx] === B[ny]) { nx++; ny++; }
        V[0] = nx + 1;
        if (nx >= n && ny >= m) { D = d; K = -d; Vs.push(V); break outer; }
      }
    }
    // Diagonal d: a deletion only, from the previous depth's diagonal d - 1.
    if (khi === d) {
      const rm = Vp[2 * d - 2];
      if (rm !== 0 && rm - 1 < n) {
        let nx = rm;
        let ny = nx - d;
        while (nx < n && ny < m && A[nx] === B[ny]) { nx++; ny++; }
        V[2 * d] = nx + 1;
        if (nx >= n && ny >= m) { D = d; K = d; Vs.push(V); break outer; }
      }
    }
    const iStart = ilo + (klo === -d ? 1 : 0);
    const iEnd = ihi - (khi === d ? 1 : 0);
    let ri = 2 * iStart - 2;
    for (let i = iStart, k = 2 * iStart - d; i <= iEnd; i++, k += 2, ri += 2) {
      const rm = Vp[ri];
      const ad = Vp[ri + 2];
      const canRemove = rm !== 0 && rm - 1 < n;
      const canAdd = ad !== 0 && ad - 2 - k < m;
      if (!canRemove && !canAdd) continue;
      // The deletion's path wins when both reach the same point: a deletion
      // reaches rm, an insertion ad - 1, so rm >= ad - 1 is the deletion.
      let nx = canRemove && (!canAdd || rm + 1 >= ad) ? rm : ad - 1;
      let ny = nx - k;
      while (nx < n && ny < m && A[nx] === B[ny]) { nx++; ny++; }
      V[2 * i] = nx + 1;
      if (nx >= n && ny >= m) { D = d; K = k; Vs.push(V); break outer; }
    }
    Vs.push(V);
  }
  if (D < 0) return null;

  // Walk the winning path back. The point before each step's snake comes from
  // the stored V values, never from re-scanning equal lines backwards: a line
  // the script deletes can equal the new line just before it, and re-scanning
  // would wrongly count it as kept.
  const rev = [];
  let x2 = Vs[D][K + D] - 1;
  let y2 = x2 - K;
  let curKind = -1;
  let curCount = 0;
  const push = (kind) => {
    if (kind === curKind) curCount++;
    else {
      if (curKind >= 0) rev.push([curKind, curCount]);
      curKind = kind;
      curCount = 1;
    }
  };
  for (let d = D; d >= 1; d--) {
    const k = x2 - y2;
    const Vp = Vs[d - 1];
    const rm = Vp[k + d - 2];
    const ad = Vp[k + d];
    const canRemove = rm !== 0 && rm - 1 < n;
    const canAdd = ad !== 0 && ad - 2 - k < m;
    const isDel = canRemove && (!canAdd || rm + 1 >= ad);
    const preX = isDel ? rm : ad - 1;
    while (x2 > preX) { push(0); x2--; y2--; }
    if (isDel) { push(1); x2--; } else { push(2); y2--; }
  }
  while (x2 > 0) { push(0); x2--; y2--; }
  if (curKind >= 0) rev.push([curKind, curCount]);
  rev.reverse();
  return rev;
}

/** The patch of the two texts from the prefix, the middle ops and the suffix. */
function format(oldLines, newLines, n, m, prefix, suffix, midOps) {
  const runs = [];
  const addRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  addRun(0, prefix);
  for (let i = 0; i < midOps.length; i++) addRun(midOps[i][0], midOps[i][1]);
  addRun(0, suffix);

  // The change runs: each a stretch of deletions and insertions between kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const kind = runs[ri][0];
    const count = runs[ri][1];
    if (kind === 0) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (!c || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === 1) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) pushLine('=', oldLines[at]);
      for (let i = 0; i < c.dels; i++) pushLine('-', oldLines[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushLine('+', newLines[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine('=', oldLines[at]);
  }
  return out.join('');

  // One patch line: its op, the line, a newline, and "%" on a line of its own
  // when the line ended its text without one.
  function pushLine(op, line) {
    if (line.charCodeAt(line.length - 1) === 10) out.push(op, line);
    else out.push(op, line, '\n%\n');
  }
}
