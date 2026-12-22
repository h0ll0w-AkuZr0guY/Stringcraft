import importlib.util
import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "plugins/audio-harmony"))
from decoder import decode
from pulse import pulse_grid, RATE, HOP
sys.path.pop(0)


class DualView(unittest.TestCase):
    def test_noise_and_short_clips_have_no_forced_pulse(self):
        for x in (np.ones(300), np.zeros(3000), np.ones(3000)):
            self.assertIsNone(pulse_grid(x, x, []))

    @unittest.skipUnless(importlib.util.find_spec("scipy"), "local model runtime")
    def test_period_recovered_from_separated_attacks(self):
        x = np.zeros(6000)
        for t in np.arange(.35, 59, .625):
            x[round(t * RATE / HOP)] = 1
        self.assertAlmostEqual(pulse_grid(x, x, [])["bpm"], 96, delta=.15)

    def test_outlier_vs_held_chord_and_no_chord(self):
        labels = [0]*8+[4]+[0]*6+[24]*5+[14]*10
        frames = []
        for i, k in enumerate(labels):
            row = np.full(25, .01)
            row[k] = .76
            frames.append((i / 10, (i+1) / 10, row))
        raw = dict(warnings=[], duration=3, segments=[])
        stable = frames.copy()
        stable[8] = (.8, .9, frames[0][-1])
        out = decode(raw, frames, stable, dict(bpm=90, downbeat=.1))
        self.assertEqual([s["root"] for s in out["segments"]], [0, None, 7])
        self.assertEqual(out["segments"][1]["start"], 1.5)
        self.assertEqual(out["segments"][-1]["end"], 3)
        self.assertEqual(raw["segments"], [])
        self.assertIs(decode(raw, frames, stable[:-1], None), raw)
