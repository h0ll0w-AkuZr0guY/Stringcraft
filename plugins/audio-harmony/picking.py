"""Conservative acoustic attack recovery for an exposed, metrical opening.

All output pitches are actual polyphonic detector candidates. Never read
song metadata or a reference chart. Outside this regime, abstain.
"""
import numpy as np


def attack_energy(audio, sr, t, midi):
    # Contrast the same partials immediately before and after a candidate.
    # A loud string already ringing has little *new* energy.
    width = round(.13 * sr)
    fft_size = 1 << (width * 4 - 1).bit_length()
    window = np.hanning(width)
    partials = 440 * 2 ** ((midi - 69) / 12) * np.arange(1, 5)
    bins = np.rint(partials * fft_size / sr).astype(int)
    spread = max(1, round(5 * fft_size / sr))

    def spectrum(start):
        idx = round(start * sr)
        y = audio[max(0, idx):max(0, idx + width)]
        if len(y) < width:
            y = np.pad(y, (max(0, -idx), max(0, idx + width - len(audio))))[:width]
        f = np.abs(np.fft.rfft(y * window, fft_size))
        return np.array([np.max(f[k-spread:k+spread+1], initial=0) for k in bins])

    before = spectrum(t - .15)
    after = spectrum(t + .005)
    return float(np.maximum(after - before, 0) @ [1, .6, .5, .35])


def reconcile_repeated_attacks(selected, groups):
    """Resolve a split detection only with independent on-grid evidence."""
    for left, note, right in zip(selected, selected[1:], selected[2:]):
        j, midi = note["step"], note["midi"]
        if j % 2 == 0 or left["step"] != j-3 or right["step"] != j+1:
            continue
        early = groups[j-1].get(midi)
        if not early or early[1]["score"] < .52 or early[0] <= 0:
            continue
        if any(n["step"] % 16 == (j-1) % 16 and n["midi"] == midi and
               abs(n["step"]-(j-1)) >= 16 for n in selected):
            note.update(step=j-1, sourceId=early[1]["id"])


def opening(audio, vocal, drums, rate, notes, grid, max_bars=8):
    if not grid or not notes or not grid.get("bpm") or rate < 32000:
        return None
    period = 60 / grid["bpm"]
    origin = grid["downbeat"]
    if not .35 <= period <= 1.1:
        return None
    strong = [n for n in notes if n["score"] >= .55 and
              origin-.2 <= n["start"] < origin+period*12 and 40 <= n["pitch"]["midi"] <= 84]
    if len(strong) < 10:
        return None
    # Local eighth-note phase can differ from the drum groove later in the song.
    offsets = np.array([((n["start"] - origin) / period + .25) % .5 - .25 for n in strong])
    phase = float(np.median(offsets))
    if np.median(abs(offsets-phase)) > .075:
        return None
    start = max(0., origin + phase * period)
    bars = 0
    for j in range(max_bars):
        i = round((start + j * 4 * period)*rate)
        end = i + round(2 * period * rate)
        if end > len(audio) or i + round(4 * period * rate) > len(audio):
            break
        level = np.linalg.norm(audio[i:end])
        if (level < .001 or np.linalg.norm(vocal[i:end]) > .10 * level
                or np.linalg.norm(drums[i:end]) > .16 * level):
            break
        bars += 1
    if bars < 2:
        return None
    from scipy.signal import resample_poly
    signal = resample_poly(audio[:round((start+bars*4*period+.2)*rate)], 1, 4)
    groups = [{} for _ in range(16*bars)]
    for n in notes:
        midi = n["pitch"]["midi"]
        pos = (n["start"] - start) * 4 / period
        j = round(pos)
        if (not 0 <= j < len(groups) or abs(pos-j) > .38 or not 40 <= midi <= 84
                or n["score"] < .42 or n["duration"] < .08):
            continue
        flux = attack_energy(signal, rate/4, start+j*period/4, midi)
        value = flux * n["score"] ** 1.5
        if value > groups[j].get(midi, (0,))[0]:
            groups[j][midi] = (value, n)
    peaks = np.array([max([0.] + [x[0] for x in g.values()]) for g in groups])
    median = np.median(peaks[::2])
    if median <= 1e-5:
        return None
    selected = []
    for j, g in enumerate(groups):
        if not g or peaks[j] < median * (.36 if j % 2 else .16):
            continue
        # Similar bar offsets vote only for pitches already supported here.
        def rank(m):
            support = [groups[k].get(m, (0,))[0] / peaks[k]
                       for k in range(j % 16, len(groups), 16) if k != j and peaks[k] > median * .25]
            return g[m][0] / peaks[j] + .46 * max(support, default=0)
        midi = max(g, key=rank)
        selected.append(dict(step=j, midi=midi, sourceId=g[midi][1]["id"],
                             strength=round(float(g[midi][0] / median), 3)))
    if any(sum(j*16 <= n["step"] < j*16+16 for n in selected) < 6 for j in range(bars)):
        return None
    reconcile_repeated_attacks(selected, groups)
    return dict(start=start, bpm=grid["bpm"], bars=bars, attacks=selected)
