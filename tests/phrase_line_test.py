import sys
import unittest
from pathlib import Path
from importlib.util import find_spec
import numpy as np

if find_spec("scipy"):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "plugins/audio-harmony"))
    from phrase_line import voice_frames, phrase_line, repeated_evidence
    sys.path.pop(0)


@unittest.skipUnless(find_spec("scipy"), "local model runtime")
class PhraseLineTest(unittest.TestCase):
    def test_held_vowel_and_silence(self):
        t = np.arange(11025*4)/11025
        voice = .2*np.sin(2*np.pi*220*t)*(t<2)
        out = phrase_line(voice_frames(voice), [], [], 90, 0, 4)
        self.assertEqual([x["midi"] for x in out["line"]], [57])
        self.assertGreaterEqual(out["line"][0]["end"], 11)

    def test_repetition_keeps_rests_and_does_not_change_source(self):
        cells = [8,10,12,14]*24
        cells[17] = None
        cells[19] = 13
        edges = [(np.ones(26),) for _ in cells]
        out = repeated_evidence(cells, edges, 2)
        self.assertIsNone(out[17])
        self.assertEqual(out[19],14)
        self.assertEqual(cells[19],13)
