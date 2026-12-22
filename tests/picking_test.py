import importlib.util
import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "plugins/audio-harmony"))
from picking import attack_energy, opening, reconcile_repeated_attacks
sys.path.pop(0)


class PickingTest(unittest.TestCase):
    def test_held_tone_does_not_look_like_a_new_attack(self):
        sr = 11025
        time = np.arange(sr) / sr
        x = np.sin(2 * np.pi * 440 * time) * (time >= .25)
        self.assertLess(attack_energy(x, sr, .6, 69), .02 * attack_energy(x, sr, .25, 69))

    def test_split_detection_requires_local_and_repeat_evidence(self):
        seq = [dict(step=j, midi=m) for j, m in [(4, 54), (18, 57), (21, 54), (22, 59)]]
        groups = [{} for _ in range(32)]
        reconcile_repeated_attacks(seq, groups)
        self.assertEqual(seq[2]["step"], 21)
        groups[20][54] = (1, dict(score=.7, id="early"))
        reconcile_repeated_attacks(seq[1:], groups)
        self.assertEqual(seq[2]["step"], 21)
        reconcile_repeated_attacks(seq, groups)
        self.assertEqual(seq[2], dict(step=20, midi=54, sourceId="early"))

    @unittest.skipUnless(importlib.util.find_spec("scipy"), "local model runtime")
    def test_two_bars_and_vocal_veto(self):
        sr = 44100
        audio = np.zeros(sr * 5)
        silence = np.zeros_like(audio)
        notes = []
        for j in range(16):
            start = .25 + j * .25
            pitch = [57, 60, 64, 60][j % 4]
            t = np.arange(round(.19 * sr)) / sr
            i = round(start * sr)
            audio[i:i+len(t)] = np.sin(2 * np.pi * 440 * 2 ** ((pitch-69)/12) * t)
            notes.append(dict(id=str(j), score=.85, pitch=dict(midi=pitch), start=start, duration=.19))
        grid = dict(bpm=120, downbeat=.25)
        self.assertIsNone(opening(audio, audio, silence, sr, notes, grid))
        self.assertIsNone(opening(audio, silence, audio, sr, notes, grid))
        result = opening(audio, silence, silence, sr, notes, grid)
        self.assertEqual([n["step"] for n in result["attacks"]], list(range(0, 32, 2)))
        self.assertEqual([n["sourceId"] for n in result["attacks"]], [n["id"] for n in notes])
