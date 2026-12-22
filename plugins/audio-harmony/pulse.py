"""Estimate a stable practice grid from separated attacks, independently of F0."""
import numpy as np

RATE = 11025
HOP = 110


def estimate_grid(drums, bass, rate, segments):
    import librosa

    def novelty(track):
        mono = librosa.resample(track, orig_sr=rate, target_sr=RATE)
        return librosa.onset.onset_strength(y=mono, sr=RATE, hop_length=HOP)

    return pulse_grid(novelty(drums), novelty(bass), segments)


def pulse_grid(drums, bass, segments):
    if len(drums) * HOP / RATE < 12:
        return None
    # Cap the influence of isolated loud fills before seeking a common subdivision.
    def normalized(x):
        level = np.percentile(x, 97)
        return np.clip(x / max(1e-5, level), 0, 1.5)

    onset = normalized(drums) + 0.55 * normalized(bass)
    if np.count_nonzero(onset > 0.35) < 16:
        return None
    centered = onset - onset.mean()
    size = 1 << (len(onset) * 4 - 1).bit_length()
    spectrum = np.abs(np.fft.rfft(centered, size))
    frequencies = np.fft.rfftfreq(size, HOP / RATE) * 60
    valid = (frequencies >= 65) & (frequencies < 320)
    peak = int(np.argmax(spectrum * valid))
    strength = float(spectrum[peak] / max(1e-6, onset.sum()))
    if strength < 0.09:
        return None
    offset = 0.5 * (spectrum[peak - 1] - spectrum[peak + 1]) / min(
        -1e-10, spectrum[peak - 1] - 2 * spectrum[peak] + spectrum[peak + 1]
    )
    bpm = (peak + offset) * frequencies[1]
    while bpm >= 130:
        bpm /= 2
    bpm = round(float(bpm), 3)
    period = 60 / bpm
    # Select the pulse and the 4/4 bar rotation jointly. Chord changes are soft
    # evidence and can still fall on an upbeat or ahead of a downbeat.
    phases = np.arange(0, 4 * period, 0.005)
    times = np.arange(len(onset)) * HOP / RATE
    bins = np.rint((times % (4 * period)) / 0.005).astype(int) % len(phases)
    from scipy.ndimage import gaussian_filter1d
    curve = gaussian_filter1d(np.bincount(bins, weights=onset, minlength=len(phases)), 7, mode="wrap")
    curve /= max(1e-6, curve.max())
    score = sum(w * np.roll(curve, -round(k * period / 0.005))
                for k, w in enumerate([1, 0.55, 0.85, 0.55]))
    changes = [s for s in segments if s["root"] is not None and s["end"] - s["start"] > period * 0.6]
    for s in changes:
        distance = np.abs((phases - s["start"] + 2 * period) % (4 * period) - 2 * period)
        score += (3 * np.exp(-0.5 * (distance / 0.12) ** 2)
                  + 1.5 * np.exp(-0.5 * ((distance - 2 * period) / 0.12) ** 2)) / len(changes)
    phase = float(phases[score.argmax()])
    # Drum transients may lag harmonic attacks. Correct a systematic phase
    # discrepancy only when sustained chord changes agree across the clip.
    residuals = [(s["start"] - phase + period / 2) % period - period / 2
                 for s in changes if s["start"] > .04 and s["end"] - s["start"] > 1.25 * period]
    if len(residuals) >= 6:
        median = float(np.median(residuals))
        if abs(median) <= .16 and np.median(np.abs(np.array(residuals) - median)) <= 10 / 108:
            phase = (phase + median) % (4 * period)
    return {"bpm": bpm, "downbeat": phase, "strength": min(1.0, strength)}
