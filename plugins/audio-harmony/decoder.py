"""Two views of the same BTC network, decoded on the original time axis."""
import numpy as np


def decode(analysis, separated, direct, grid):
    if not separated or len(separated) != len(direct):
        return analysis
    if any(a[:2] != b[:2] for a, b in zip(separated, direct)):
        return analysis
    probs = np.stack([0.65 * a[2] + 0.35 * b[2] for a, b in zip(separated, direct)])
    logp = np.log(np.maximum(probs, 1e-7))
    scores = logp[0]
    back = []
    classes = np.arange(25)
    if grid:
        period = 60 / grid["bpm"]
        def nearest(t):
            return grid["downbeat"] + round((t - grid["downbeat"]) / period) * period
    for i in range(1, len(probs)):
        t = separated[i][0]
        penalty = 3.5
        if grid and abs(t - nearest(t)) < 0.14:
            penalty = 2.0
        # A no-chord frame can interrupt the harmony even away from a beat.
        best = int(scores.argmax())
        switch = scores[best] - np.where((classes == 24) | (best == 24), 1.5, penalty)
        back.append(np.where(scores >= switch, classes, best))
        scores = logp[i] + np.maximum(scores, switch)
    path = [int(scores.argmax())]
    for choices in reversed(back):
        path.append(int(choices[path[-1]]))
    path.reverse()
    cuts = [0] + (np.flatnonzero(np.diff(path)) + 1).tolist() + [len(path)]
    bounds = [separated[i][0] for i in cuts[:-1]] + [analysis["duration"]]
    if grid:
        for j, i in enumerate(cuts[1:-1], 1):
            target = nearest(bounds[j])
            if (24 not in path[i - 1:i + 1] and abs(target - bounds[j]) <= 0.14
                    and bounds[j - 1] + 0.12 < target < bounds[j + 1] - 0.12):
                bounds[j] = target
    segments = []
    for j, (first, end) in enumerate(zip(cuts, cuts[1:])):
        k = path[first]
        mean = probs[first:end].mean(axis=0)
        margin = max(0.0, float(mean[k] - np.delete(mean, k).max()))
        def label(n):
            return dict(root=n // 2, quality="minor" if n % 2 else "major")
        segments.append(dict(
            id=f"dual-{j}", start=bounds[j], end=bounds[j + 1],
            **(label(k) if k != 24 else dict(root=None, quality=None)),
            evidence=margin, status="none" if k == 24 else "supported" if margin > .3 else "candidate",
            alternatives=[] if k == 24 else [
                dict(**label(int(n)), score=float(mean[n]))
                for n in np.argsort(-mean[:24])[:3]
            ],
        ))
    return dict(analysis, segments=segments, method="btc25-dual-pulse-v1",
                warnings=[*analysis["warnings"], "原曲与伴奏联合推断，换和弦位置及节拍需试听确认。"])
