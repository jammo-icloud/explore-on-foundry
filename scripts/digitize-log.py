#!/usr/bin/env python3
"""Digitize a scanned well log page: depth calibration, formation tops, one curve. Offline spike.

    local/venv-logs/bin/python -I scripts/digitize-log.py local/inbox/5-56951_56947.pdf 46 --well SWD-034

Needs pdftoppm and tesseract (Homebrew), plus numpy and opencv-python-headless in local/venv-logs.
Writes to local/logs/<well>-p<page>/: depth.json, tops.json, series.json (DepthSeries), <well>.las,
and view.html (the redrawn track next to the scan). Nothing is uploaded anywhere.

How it works (see docs/plan-figures-and-well-logs.md, F3):
1. Depth: the grid's heavy lines repeat every 10 ft, so their spacing gives pixels per foot. The depth
   labels sit on the 100-ft lines; their positions are found from the page, and their values are
   decoded as one consecutive run (13,500, 13,600, ...) from noisy OCR, since single digits are unreliable
   on a scan this coarse. The fit is checked against every heavy line: each must land on a multiple of 10 ft.
2. Tops: marker lines are the only lines that cross the blank depth columns. Each one's row converts to depth.
3. Curve: keep only thick strokes (the grid is thin), drop long straight lines, specks and stubs lying on
   grid columns, then solve for the best single path through the whole track (dynamic programming:
   ink earns, jumps and skipped rows cost). Gaps stay null, never invented. Values are 0..1 across the
   track: the page has no curve header, so no units. --curves 2 also solves for the ink the first leaves.
"""

import argparse, collections, json, re, subprocess, sys, tempfile
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent


def render(pdf: Path, page: int, out: Path, dpi: int) -> np.ndarray:
    png = out / f"p{page}-{dpi}.png"
    if not png.exists():
        stem = out / "render"
        subprocess.run(["pdftoppm", "-f", str(page), "-l", str(page), "-r", str(dpi), "-gray", "-png", "-singlefile", str(pdf), str(stem)], check=True)
        (out / "render.png").rename(png)
    return cv2.imread(str(png), cv2.IMREAD_GRAYSCALE)


def runs(mask: np.ndarray, gap: int = 1, min_len: int = 1):
    """Contiguous runs of True indices: [(start, end)]."""
    idx = np.where(mask)[0]
    if not len(idx):
        return []
    parts = np.split(idx, np.where(np.diff(idx) > gap)[0] + 1)
    return [(int(p[0]), int(p[-1])) for p in parts if len(p) >= min_len]


# ---------- layout ----------

def layout(ink: np.ndarray):
    """Vertical borders, and the blank depth columns (low ink, wide) between tracks."""
    h, w = ink.shape
    col = ink.sum(0) / h
    borders = [(a + b) // 2 for a, b in runs(col > 0.6, gap=3)]
    smooth = np.convolve(col, np.ones(30) / 30, "same")
    blanks = []
    for a, b in runs(smooth < 0.03):
        if blanks and a - blanks[-1][1] < 80:  # a label splits a column in two
            blanks[-1] = (blanks[-1][0], b)
        else:
            blanks.append((a, b))
    blanks = [(a, b) for a, b in blanks if b - a > 40 and a > 50 and b < w - 50]
    return borders, blanks


# ---------- depth ----------

def heavy_lines(ink: np.ndarray, x0: int, x1: int):
    """Rows of the grid's heavy (10-ft) lines in one track: long horizontal strokes, at least 6 px thick."""
    s = ink[:, x0:x1]
    hl = cv2.morphologyEx(s, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, ((x1 - x0) // 3, 1)))
    prof = hl.sum(1) / (x1 - x0)
    return [((a + b) / 2, b - a + 1) for a, b in runs(prof > 0.9, gap=2) if b - a + 1 >= 6]


def label_blobs(ink: np.ndarray, x0: int, x1: int):
    """Depth labels in a depth column: compact upright blobs (rotated text), as (row centre, x, box)."""
    s = cv2.dilate(ink[:, x0:x1], np.ones((15, 9), np.uint8))
    n, _, st, _ = cv2.connectedComponentsWithStats(s)
    out = []
    for i in range(1, n):
        x, y, w, h, _ = st[i]
        if 110 < h < 280 and 15 < w < 70:
            out.append((y + h / 2, x + x0, (x + x0, y, w, h)))
    return sorted(out)


def ocr_label(img: np.ndarray, box) -> collections.Counter:
    """Vote over several cleanups; only 5-digit round hundreds count."""
    x, y, w, h = box
    t = cv2.rotate(img[max(0, y - 30): y + h + 30, max(0, x - 30): x + w + 30], cv2.ROTATE_90_COUNTERCLOCKWISE)
    votes = collections.Counter()
    with tempfile.TemporaryDirectory() as d:
        f = str(Path(d) / "l.png")
        for blur in (3, 5, 7):
            for thr in (110, 140, 170, 200):
                for sc in (1.5, 2, 3):
                    c = cv2.GaussianBlur(cv2.resize(t, None, fx=sc, fy=sc, interpolation=cv2.INTER_CUBIC), (blur, blur), 0)
                    c = cv2.copyMakeBorder(np.where(c < thr, 0, 255).astype(np.uint8), 30, 30, 30, 30, cv2.BORDER_CONSTANT, value=255)
                    cv2.imwrite(f, c)
                    o = subprocess.run(["tesseract", f, "-", "--psm", "7", "-c", "tessedit_char_whitelist=0123456789"], capture_output=True, text=True).stdout.strip()
                    if re.fullmatch(r"\d{3}00", o):
                        votes[int(o)] += 1
    return votes


def digit_score(a: int, b: int) -> int:
    return sum(x == y for x, y in zip(str(a).zfill(5), str(b).zfill(5)))


def calibrate(img, ink, tracks, blanks):
    # Pixels per foot from the heavy 10-ft lines in every track.
    lines = sorted({round(r) for x0, x1 in tracks for r, _ in heavy_lines(ink, x0, x1)})
    d = np.diff(lines)
    step = float(np.median(d[(d > 150) & (d < 300)]))  # one 10-ft step
    ppf = step / 10
    # Labels: their rows sit on 100-ft lines; group the two columns' labels by row.
    labels = [lb for a, b in blanks for lb in label_blobs(ink, a, b)]
    rows = sorted(r for r, _, _ in labels)
    hundred = 100 * ppf
    anchor = rows[0]
    slots = collections.defaultdict(list)  # k-th hundred below the first label
    for r, x, box in labels:
        k = round((r - anchor) / hundred)
        if abs((r - anchor) - k * hundred) < 0.15 * hundred:
            slots[k].append((r, box))
    # Decode the run: the first label is B, the k-th is B + 100k; pick B by digit agreement with the OCR votes.
    readings = {k: sum((ocr_label(img, box) for _, box in v), collections.Counter()) for k, v in slots.items()}
    cands = {v - 100 * k for k, c in readings.items() for v in c}
    def score(B):
        return sum(n * digit_score(B + 100 * k, v) for k, c in readings.items() for v, n in c.items())
    ranked = sorted(cands, key=score, reverse=True)
    if not ranked:
        sys.exit("no depth label could be read; give --first-label")
    return lines, ppf, anchor, slots, readings, ranked, score


def fit_depth(lines, slots, ppf, B):
    """Snap each label slot to its nearest heavy line, then least-squares row -> depth."""
    pts = []
    for k, v in slots.items():
        r = float(np.mean([r for r, _ in v]))
        near = min(lines, key=lambda L: abs(L - r))
        # on its 100-ft line when one was found nearby; else the label's own centre
        pts.append((near if abs(near - r) < 3 * ppf else r, B + 100 * k))
    if len(pts) < 3:
        sys.exit(f"only {len(pts)} depth labels on grid lines; at least 3 are needed")
    rows, depths = np.array(pts, float).T
    a, b = np.polyfit(rows, depths, 1)
    resid = depths - (a * rows + b)
    # Every heavy line must land on a multiple of 10 ft.
    grid = np.array([(a * L + b) for L in lines])
    grid_err = np.abs(grid - np.round(grid / 10) * 10)
    return a, b, pts, float(np.abs(resid).max()), float(np.median(grid_err)), float(np.percentile(grid_err, 95))


# ---------- tops ----------

def tops(ink, blanks, to_depth):
    """Lines that cross the blank depth columns, including wavy ones (searched within +-40 rows)."""
    found = None
    for a, b in blanks:
        band = ink[:, a:b]
        span = cv2.dilate(band, np.ones((81, 1), np.uint8)).mean(1)  # columns with ink within +-40 rows
        hit = span > 0.9
        found = hit if found is None else (found & hit)
    out = []
    for r0, r1 in runs(found, gap=3, min_len=5):
        # the line's own rows: the ink rows inside the first depth column, between r0-40 and r1+40
        a, b = blanks[0]
        rr = np.where(ink[max(0, r0 - 40): r1 + 41, a:b].mean(1) > 0.2)[0] + max(0, r0 - 40)
        # Tops are drawn thick (or wavy); a leader or annotation line is a few pixels. Use the thinner column.
        thick = min(float(np.percentile(ink[max(0, r0 - 45): r1 + 46, x0:x1].sum(0), 25)) for x0, x1 in blanks)
        if thick < 12 or not len(rr):
            continue
        centre = float(rr.mean())
        out.append({"row": round(centre, 1), "md_ft": round(to_depth(centre), 1)})
    return out


def name_tops(img, found, x_hint):
    """OCR the label under each marker (name, MD, subsea); best effort, the answer key decides the test."""
    names = []
    with tempfile.TemporaryDirectory() as d:
        f = str(Path(d) / "t.png")
        for t in found:
            r = int(t["row"])
            crop = img[r + 10: r + 330, x_hint - 350: x_hint + 250]
            cv2.imwrite(f, cv2.resize(crop, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC))
            o = subprocess.run(["tesseract", f, "-", "--psm", "6"], capture_output=True, text=True).stdout
            name = next((m.group(0) for m in re.finditer(r"[A-Z][A-Z .]{3,}", o)), None)
            md = next((int(m) for m in re.findall(r"\b1\d{4}\b", o)), None)
            names.append({"ocr_name": name.strip() if name else None, "ocr_md_ft": md})
    return names


# ---------- curve ----------

def clean_track(img, x0, x1, r0, r1, ppf):
    """The track's curve ink. The curve is a thick dark stroke and the grid is thin, so keep only strokes
    at least 7 px thick, then drop what is left of the heavy grid: long straight lines."""
    s = (img[r0:r1, x0:x1] < 120).astype(np.uint8)
    h, w = s.shape
    s[:, :20] = s[:, -20:] = 0  # the track's own borders (a curve on the border is read by edge_positions)
    thick = cv2.morphologyEx(s, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    straight = cv2.morphologyEx(thick, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (w // 3, 1)))
    straight |= cv2.morphologyEx(thick, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, int(3 * ppf))))
    curve = thick & ~cv2.dilate(straight, np.ones((5, 5), np.uint8))
    curve = cv2.morphologyEx(curve, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))  # bridge where a grid line crossed
    # What survives of the dotted grid is specks; a curve is long. Keep pieces at least 2 ft tall or wide.
    n, lab, st, _ = cv2.connectedComponentsWithStats(curve)
    keep = np.zeros(n, bool)
    keep[1:] = np.maximum(st[1:, cv2.CC_STAT_WIDTH], st[1:, cv2.CC_STAT_HEIGHT]) >= 2 * ppf
    # Stubs of the vertical grid: narrow pieces lying entirely on a grid column. The columns are found in
    # 25-ft blocks of the raw scan (the page is slightly skewed), as those inked over 12% of the block (the dotted minor lines are ~15%).
    raw = (img[r0:r1, x0:x1] < 150)
    blk = int(25 * ppf)
    on_grid = np.zeros((h, w), bool)
    for y in range(0, h, blk):
        cols = np.convolve(raw[y: y + blk].mean(0), np.ones(5) / 5, "same") > 0.12
        on_grid[y: y + blk] = np.convolve(cols, np.ones(9), "same")[None, :] > 0
    for i in range(1, n):
        if keep[i] and st[i, cv2.CC_STAT_WIDTH] <= 20:
            ys, xs = np.where(lab == i)
            if on_grid[ys, xs].mean() > 0.9:
                keep[i] = False
    return keep[lab].astype(np.uint8)


def heavy_rows(img, x0, x1, r0, r1):
    """Rows of the heavy horizontal grid lines in a track, widened by 4 rows each way."""
    frac = (img[r0:r1, x0:x1] < 150).mean(1)
    rows = np.convolve(frac, np.ones(3) / 3, "same") > 0.35
    return np.convolve(rows, np.ones(9), "same") > 0


def edge_positions(img, x0, r0, r1, ppf, f):
    """Where the curve runs on the track's left border: per downsampled row, the curve's x (track
    coordinates, near 0) when the ink touching the border reaches past the border's own width, else None.
    The border is a straight line; its width is measured in 25-ft blocks (the scan is skewed)."""
    lo = max(0, x0 - 40)
    strip = (img[r0:r1, lo: x0 + 80] < 120).astype(np.uint8)
    strip = cv2.morphologyEx(strip, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    strip[heavy_rows(img, lo, x0 + 80, r0, r1)] = 0
    h = strip.shape[0]
    out = [None] * (h // f)
    blk = int(25 * ppf)
    for y in range(0, h, blk):
        part = strip[y: y + blk]
        frac = part.mean(0)
        col = int(np.argmax(frac[:50]))  # the border line
        right = col
        while right + 1 < len(frac) and frac[right + 1] > 0.5:
            right += 1
        for yy in range(part.shape[0]):
            row = part[yy]
            if not row[col]:
                continue
            e = col
            while e + 1 < len(row) and row[e + 1]:
                e += 1
            if e > right + 6:  # ink beyond the border's own width: the curve sits on it
                i = (y + yy) // f
                if i < len(out):
                    out[i] = max(0.0, e - 6 - (x0 - lo))
    return out


def row_candidates(curve, f, edge=None):
    """Per (downsampled) row: candidate x positions, each with the ink run it belongs to."""
    h, w = curve.shape
    h -= h % f
    ds = curve[:h].reshape(h // f, f, w).max(1)
    out = []
    for i, row in enumerate(ds):
        xs, spans = [], []
        if edge is not None and i < len(edge) and edge[i] is not None:
            xs.append(edge[i]); spans.append((0.0, edge[i] + 6))
        for a, b in runs(row > 0, gap=3):
            if b - a > w // 2:
                continue
            pts = [(a + b) / 2] if b - a < 15 else [a, (a + b) / 2, b]  # a long run is a near-horizontal swing
            xs += pts; spans += [(a, b)] * len(pts)
        out.append((np.array(xs, float), np.array(spans, float).reshape(-1, 2)))
    return out


def solve_path(cands, K, R=1.0, beta=0.6, alpha=0.03, alpha2=0.003):
    """The best single curve through the whole track (dynamic programming over all rows).

    Taking a row's ink earns R. Skipping a row costs beta (so gaps are allowed, never filled with
    invented ink). Moving from x' to a run [a, b] costs alpha per pixel outside the run (a run that
    touches the previous point is the same stroke) plus alpha2 per pixel moved. A predecessor can be
    up to K rows back. The path may start and end anywhere, paying beta for the rows it leaves out.
    """
    n = len(cands)
    cost = [None] * n; back = [None] * n
    hist = []  # (row, xs, cost - beta*row) for the last K rows
    for y, (xs, spans) in enumerate(cands):
        if not len(xs):
            cost[y] = np.array([]); back[y] = []; continue
        best = np.full(len(xs), -R + beta * y)  # start here
        arg = [None] * len(xs)
        if hist:
            PX = np.concatenate([hx for _, hx, _ in hist])
            PC = np.concatenate([hc for _, _, hc in hist])
            PR = np.concatenate([np.full(len(hx), r) for r, hx, _ in hist])
            PI = np.concatenate([np.arange(len(hx)) for _, hx, _ in hist])
            out_of_run = np.maximum(0, np.maximum(spans[None, :, 0] - PX[:, None], PX[:, None] - spans[None, :, 1]))
            tot = PC[:, None] + beta * (y - 1) + alpha * out_of_run + alpha2 * np.abs(PX[:, None] - xs[None, :]) - R
            j = tot.argmin(0)
            better = tot[j, np.arange(len(xs))] < best
            best = np.where(better, tot[j, np.arange(len(xs))], best)
            arg = [(int(PR[jj]), int(PI[jj])) if bt else None for jj, bt in zip(j, better)]
        cost[y] = best; back[y] = arg
        hist.append((y, xs, best - beta * y))
        hist = [hh for hh in hist if hh[0] > y - K]
    # best end, paying for the rows after it
    end, end_cost = None, 0.0
    for y in range(n):
        if len(cost[y]):
            i = int(cost[y].argmin()); c = cost[y][i] + beta * (n - 1 - y)
            if end is None or c < end_cost:
                end, end_cost = (y, i), c
    path = [None] * n
    used = [None] * n
    node = end
    while node is not None:
        y, i = node
        path[y] = float(cands[y][0][i]); used[y] = tuple(cands[y][1][i])
        node = back[y][i]
    return path, used


def trace_curves(img, x0, x1, r0, r1, ppf, n_curves=2, f=2):
    """The track's curves, strongest first: solve, remove that curve's runs, solve again."""
    curve = clean_track(img, x0, x1, r0, r1, ppf)
    edge = edge_positions(img, x0, r0, r1, ppf, f)
    h, w = curve.shape
    K = int(2 * ppf / f)  # a gap of up to 2 ft can be bridged
    out = []
    for _ in range(n_curves):
        cands = row_candidates(curve, f, edge if not out else None)
        path, used = solve_path(cands, K)
        out.append(path)
        for y, span in enumerate(used):  # take this curve's ink away before looking for the next
            if span:
                a, b = int(span[0]), int(span[1])
                curve[y * f: (y + 1) * f, max(0, a - 6): b + 7] = 0
    return out, w, f


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf"); ap.add_argument("page", type=int)
    ap.add_argument("--well", default="unknown")
    ap.add_argument("--dpi", type=int, default=300)
    ap.add_argument("--track", type=int, default=1, help="which track to trace, 1 = leftmost")
    ap.add_argument("--key", default="Chester=13611,Mississippian Lower=13668,Woodford=13759,Devonian=13869",
                    help="printed tops, the answer key for the check")
    ap.add_argument("--interval-top", type=float, default=13900)
    ap.add_argument("--curves", type=int, default=1, help="how many curves to solve for in the track (2 = also the one the first leaves)")
    ap.add_argument("--first-label", type=int, help="the topmost complete depth label's value, read elsewhere "
                    "(by eye, or from Document Intelligence's reading); without it, OCR here must decode it clearly")
    args = ap.parse_args()

    out = ROOT / "local" / "logs" / f"{args.well}-p{args.page}"
    out.mkdir(parents=True, exist_ok=True)
    img = render(Path(args.pdf), args.page, out, args.dpi)
    ink = (img < 150).astype(np.uint8)
    h, w = img.shape
    borders, blanks = layout(ink)
    # Tracks: the spans between the page border, the depth columns and the far border.
    edges = [borders[0]] + [x for a, b in blanks for x in (a, b)] + [borders[-1]]
    tracks = [(edges[i] + 8, edges[i + 1] - 8) for i in range(0, len(edges) - 1, 2)]
    print(f"page {w}x{h}px; depth columns {blanks}; tracks {tracks}")

    lines, ppf, anchor, slots, readings, ranked, score = calibrate(img, ink, tracks, blanks)
    runner_up = ranked[1] if len(ranked) > 1 else None
    margin = (score(ranked[0]) - score(runner_up)) / score(ranked[0]) if runner_up else 1.0
    first_row = min(r for r, _ in slots[min(slots)])
    if args.first_label:
        B, anchor_from = args.first_label, "given"
        if ranked[0] != B:
            print(f"note: local OCR would have decoded {ranked[0]} (margin {margin:.0%}); using the given {B}")
    elif margin >= 0.25:
        B, anchor_from = ranked[0], "ocr"
    else:
        sys.exit(f"depth labels unclear: OCR decodes the topmost label (row {first_row:.0f}) as {ranked[0]} or {runner_up}, "
                 f"margin {margin:.0%}. Read it and pass --first-label N.")
    a, b, pts, label_resid, grid_med, grid_p95 = fit_depth(lines, slots, ppf, B)
    to_depth = lambda r: a * r + b
    depth = {
        "anchor": {"from": anchor_from, "first_label": B, "first_label_row": round(first_row, 1), "ocr_decoded": ranked[0], "ocr_margin": round(margin, 2)},
        "px_per_ft": round(ppf, 3), "heavy_lines": len(lines),
        "labels": [{"row": round(r, 1), "depth_ft": d} for r, d in pts],
        "ocr_votes": {str(B + 100 * k): dict(c) for k, c in sorted(readings.items())},
        "decoded_first_label": B, "score": score(B), "runner_up": runner_up, "runner_up_score": score(runner_up) if runner_up else None,
        "fit": {"ft_per_px": a, "ft_at_row0": b}, "label_residual_ft": round(label_resid, 2),
        "grid_error_ft": {"median": round(grid_med, 2), "p95": round(grid_p95, 2)},
        "range_ft": [round(to_depth(0), 1), round(to_depth(h), 1)],
    }
    print(f"depth: {ppf:.2f} px/ft; labels {[d for _, d in pts]} (first label {B}, {anchor_from}; local OCR decoded {ranked[0]}, margin {margin:.0%}); "
          f"label residual {label_resid:.2f} ft; heavy lines off a 10-ft multiple by median {grid_med:.2f}, p95 {grid_p95:.2f} ft")
    if label_resid > 2:
        sys.exit("depth fit residual over 2 ft: refusing")
    (out / "depth.json").write_text(json.dumps(depth, indent=2))

    found = tops(ink, blanks, to_depth)
    names = name_tops(img, found, blanks[0][1] + (blanks[1][0] - blanks[0][1]) // 2 if len(blanks) > 1 else w // 2)
    key = [(k.split("=")[0], float(k.split("=")[1])) for k in args.key.split(",")]
    result = []
    for (kn, kd), t, nm in zip(key, found, names):
        err = t["md_ft"] - kd
        result.append({"name": kn, "printed_md_ft": kd, "measured_md_ft": t["md_ft"], "error_ft": round(err, 1), "pass": bool(abs(err) <= 5), **nm, "row": t["row"]})
    if len(found) != len(key):
        print(f"tops: found {len(found)} marker lines, the key has {len(key)}")
    for r in result:
        print(f"top {r['name']:<20} printed {r['printed_md_ft']:.0f}  measured {r['measured_md_ft']:.1f}  error {r['error_ft']:+.1f} ft  {'pass' if r['pass'] else 'FAIL'}  (ocr: {r['ocr_name']}, {r['ocr_md_ft']})")
    (out / "tops.json").write_text(json.dumps({"entity_id": args.well, "tops": result}, indent=2))

    # Curves in the chosen track, sampled every half foot; null where the scan shows no curve ink.
    x0, x1 = tracks[args.track - 1]
    r0, r1 = int(min(lines)), int(max(lines))
    paths, tw, f = trace_curves(img, x0, x1, r0, r1, ppf, n_curves=args.curves)
    d0, d1 = to_depth(r0), to_depth(r1)
    grid = np.arange(np.ceil(d0 * 2) / 2, d1, 0.5)
    series = []
    for k, path in enumerate(paths, 1):
        pts, strays = [], 0
        for d in grid:
            y = int(((d - b) / a - r0) / f)
            v = path[y] if 0 <= y < len(path) else None
            pts.append({"d": round(float(d), 2), "v": None if v is None else round(v / tw, 4)})
        # A lone point far from its neighbours (within 3 ft) is a jump to stray ink: drop it.
        vs = np.array([np.nan if p["v"] is None else p["v"] for p in pts])
        for i, p in enumerate(pts):
            if p["v"] is not None:
                near = vs[max(0, i - 6): i + 7]
                if np.sum(~np.isnan(near)) <= 2:
                    p["v"] = None; strays += 1
        have = sum(p["v"] is not None for p in pts)
        # A move of over a quarter of the track in half a foot is a jump (to the other curve or a stray mark),
        # not the curve's own swing: real spikes on this log take several feet.
        jumps = sum(1 for p, q in zip(pts, pts[1:]) if p["v"] is not None and q["v"] is not None and abs(p["v"] - q["v"]) > 0.25)
        series.append({
            "id": f"{args.well}-p{args.page}-track{args.track}-c{k}", "entity_id": args.well, "variable": f"track{args.track}_curve{k}",
            "unit": None, "depth_ref": "MD", "depth_unit": "ft", "scale": None, "points": pts,
            "source": {"doc": Path(args.pdf).name, "page": args.page, "box_px": [x0, r0, x1, r1], "dpi": args.dpi,
                       "method": "digitize-log.py: grid removal, whole-track dynamic-programming path; curve 2 from the ink curve 1 left",
                       "quality": {"depth_residual_ft": round(label_resid, 2), "coverage": round(have / len(pts), 3), "jumps": jumps, "strays_dropped": strays}},
        })
        cov = {name: f"{np.mean([p['v'] is not None for p in pts if lo <= p['d'] < hi]):.0%}"
               for name, lo, hi in [("above Chester", d0, 13611), ("Chester-Woodford", 13611, 13759), ("Woodford", 13759, 13869), ("Devonian", 13869, d1)]}
        print(f"curve {k}: track {args.track}, {d0:.0f}-{d1:.0f} ft, every 0.5 ft: {have}/{len(pts)} samples ({have / len(pts):.0%}), {jumps} jumps; by interval {cov}")
    (out / "series.json").write_text(json.dumps(series))

    write_las(out / f"{args.well}.las", args, series, result)
    write_view(out / "view.html", out, img, series, result, args, (x0, r0, x1, r1), to_depth)
    print(f"wrote {out.relative_to(ROOT)}/: depth.json tops.json series.json {args.well}.las view.html")
    sys.exit(0 if result and all(r["pass"] for r in result) and len(found) == len(key) else 1)


def write_las(path, args, series, tops_):
    pts = series[0]["points"]
    names = [x["variable"].upper() for x in series]
    lines = [
        "~Version Information", " VERS.   2.0 : CWLS LOG ASCII STANDARD - VERSION 2.0", " WRAP.    NO : ONE LINE PER DEPTH STEP",
        "~Well Information",
        f" STRT.FT {pts[0]['d']:.2f} : START DEPTH", f" STOP.FT {pts[-1]['d']:.2f} : STOP DEPTH", " STEP.FT 0.50 : STEP",
        " NULL.   -999.25 : NULL VALUE", f" WELL.   {args.well} : WELL", " SRVC.   DIGITIZED : SERVICE COMPANY",
        "~Curve Information", " DEPT.FT : MEASURED DEPTH",
    ] + [f" {n}.  : UNSCALED 0-1 ACROSS TRACK {args.track} (NO CURVE HEADER ON PAGE)" for n in names] + [
        "~Other",
        f" Digitized from {series[0]['source']['doc']} page {args.page} at {args.dpi} dpi by scripts/digitize-log.py (spike).",
        f" Depth fit residual {series[0]['source']['quality']['depth_residual_ft']} ft; coverage " + ", ".join(f"{n} {x['source']['quality']['coverage']:.0%}" for n, x in zip(names, series)) + ".",
    ] + [f" TOP {t['name']}: printed {t['printed_md_ft']:.0f} ft, measured {t['measured_md_ft']:.1f} ft" for t in tops_] + [
        "~A  DEPT  " + "  ".join(names)]
    for i, p in enumerate(pts):
        vals = [x["points"][i]["v"] for x in series]
        lines.append(f"{p['d']:10.2f} " + " ".join(f"{-999.25 if v is None else v:8.4f}" for v in vals))
    path.write_text("\n".join(lines) + "\n")


def write_view(path, out, img, series, tops_, args, box, to_depth):
    """The scan's track beside the redrawn curve, same depth scale; tops and the interval top marked."""
    x0, r0, x1, r1 = box
    # One screen tall; the track is about 10x taller than wide, so both panels share one horizontal stretch.
    H, W = 1100, 260
    crop = cv2.resize(img[r0:r1, x0:x1], (W * 2, H * 2), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(out / "scan.png"), crop)
    d0, d1 = to_depth(r0), to_depth(r1)
    y = lambda d: (d - d0) / (d1 - d0) * H
    paths = []
    for k, x in enumerate(series, 1):
        path_d, prev = [], None
        for p in x["points"]:
            if p["v"] is None:
                prev = None; continue
            joined = prev is not None and abs(p["v"] - prev["v"]) <= 0.25  # never draw across a jump
            path_d.append(f"{'L' if joined else 'M'}{p['v'] * W:.1f},{y(p['d']):.1f}")
            prev = p
        paths.append(f'<path class="c{k}" d="{" ".join(path_d)}"/>')
    ticks = "".join(f'<line x1="0" x2="{W}" y1="{y(d):.1f}" y2="{y(d):.1f}" class="g{"m" if d % 50 == 0 else ""}"/>'
                    f'{"<text x=%.1f y=%.1f class=dl>%d</text>" % (W + 6, y(d) + 4, d) if d % 50 == 0 else ""}'
                    for d in range(int(np.ceil(d0 / 10) * 10), int(d1), 10))
    marks = "".join(f'<line x1="0" x2="{W}" y1="{y(t["measured_md_ft"]):.1f}" y2="{y(t["measured_md_ft"]):.1f}" class="top"/>'
                    f'<text x="4" y="{y(t["measured_md_ft"]) - 4:.1f}" class="tl">{t["name"]} {t["measured_md_ft"]:.0f}</text>' for t in tops_)
    iv = args.interval_top
    interval = (f'<rect x="0" y="{y(iv):.1f}" width="{W}" height="{max(0, H - y(iv)):.1f}" class="iv"/>'
                f'<text x="4" y="{min(H - 4, y(iv) + 14):.1f}" class="tl">permitted interval from {iv:.0f}</text>') if d0 < iv < d1 else ""
    rows = "".join(f"<tr><td>{t['name']}</td><td>{t['printed_md_ft']:.0f}</td><td>{t['measured_md_ft']:.1f}</td><td>{t['error_ft']:+.1f}</td></tr>" for t in tops_)
    q = series[0]["source"]["quality"]
    cov = ", ".join(f"curve {k} {x['source']['quality']['coverage']:.0%}" for k, x in enumerate(series, 1))
    path.write_text(f"""<!doctype html><meta charset="utf-8"><title>{args.well} log, page {args.page}</title>
<style>
:root{{--bg:#fff;--fg:#1d2433;--mute:#6b7280;--grid:#e5e7eb;--gridm:#c7ccd4;--curve:#1f5fbf;--top:#b45309;--iv:rgba(16,185,129,.12);--curve2:#8b5cf6}}
@media (prefers-color-scheme:dark){{:root{{--bg:#11151c;--fg:#e6e9ef;--mute:#9aa3b2;--grid:#252b36;--gridm:#3a4250;--curve:#6aa6ff;--top:#f59e0b;--iv:rgba(16,185,129,.18);--curve2:#b39dff}}}}
body{{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif;margin:24px}}
.row{{display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap}} img{{width:{W}px;height:{H}px;border:1px solid var(--grid)}}
svg text{{font:11px system-ui;fill:var(--mute)}} .g{{stroke:var(--grid)}} .gm{{stroke:var(--gridm)}} .top{{stroke:var(--top);stroke-width:1.5}}
.tl{{fill:var(--top)!important;font-weight:600}} .iv{{fill:var(--iv)}} path{{fill:none;stroke-width:1.3}} .c1{{stroke:var(--curve)}} .c2{{stroke:var(--curve2)}}
td,th{{padding:2px 10px;text-align:right}} td:first-child,th:first-child{{text-align:left}} .mute{{color:var(--mute)}}
</style>
<h2>{args.well}: track {args.track} of page {args.page}, redrawn from the scan</h2>
<p class="mute">Left: the scan. Right: the curves as data (unscaled, 0–1 across the track: the page has no curve header), blue the strongest, violet the second. Depth fit residual {q['depth_residual_ft']} ft; samples with a value every 0.5 ft: {cov}.</p>
<table><tr><th>Top</th><th>Printed MD ft</th><th>Measured MD ft</th><th>Error ft</th></tr>{rows}</table>
<div class="row" style="margin-top:16px"><figure style="margin:0"><img src="scan.png" alt="scanned track"><figcaption class="mute">scan</figcaption></figure>
<figure style="margin:0"><svg width="{W + 60}" height="{H}" viewBox="0 0 {W + 60} {H}">{interval}{ticks}{"".join(paths)}{marks}</svg><figcaption class="mute">data, redrawn</figcaption></figure></div>
""")


if __name__ == "__main__":
    main()
