import importlib.util
import unittest
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location("kokoro_runtime", Path(__file__).parents[1] / "server/kokoro-runtime.py")
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
trim_padding = runtime.trim_padding


class PaddingTests(unittest.TestCase):
    def test_trims_only_long_outer_padding(self):
        speech = np.full(2400, 0.05, dtype=np.float32)
        audio = np.concatenate([np.zeros(6000, dtype=np.float32), speech, np.zeros(6000, dtype=np.float32)])
        trimmed = trim_padding(audio)
        self.assertEqual(len(trimmed), 480 + len(speech) + 1440)
        np.testing.assert_array_equal(trimmed[480:480 + len(speech)], speech)

    def test_preserves_internal_pauses_and_short_edges(self):
        audio = np.concatenate([np.zeros(500), np.full(2400, 0.01), np.zeros(6000), np.full(2400, 0.01), np.zeros(1000)])
        np.testing.assert_array_equal(trim_padding(audio), audio)

    def test_preserves_silent_audio(self):
        audio = np.zeros(24000, dtype=np.float32)
        np.testing.assert_array_equal(trim_padding(audio), audio)


if __name__ == "__main__":
    unittest.main()