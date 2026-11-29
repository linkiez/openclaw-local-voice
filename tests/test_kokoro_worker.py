import base64
import unittest

import numpy as np

from tools.kokoro_tts_worker import (
    PITCH_FACTOR,
    handle_request,
    encode_audio,
    raise_pitch,
    synthesize_text,
)


class KokoroStub:
    """Records the synthesis call and returns a fixed ramp of samples."""

    def __init__(self):
        self.call = None

    def create(self, text, **options):
        self.call = (text, options)
        return np.linspace(-0.5, 0.5, 1_100, dtype=np.float32), 24_000


class KokoroWorkerTests(unittest.TestCase):
    def test_encode_audio_clips_float_samples_as_pcm16(self):
        response = encode_audio(np.array([-1.5, -0.5, 0.5, 1.5]), 24_000)

        pcm16 = np.frombuffer(base64.b64decode(response["pcm16"]), dtype=np.int16)
        np.testing.assert_array_equal(pcm16, [-32767, -16383, 16383, 32767])
        self.assertEqual(response["sampleRate"], 24_000)

    def test_raise_pitch_shortens_audio_by_the_pitch_factor(self):
        samples = np.linspace(-1.0, 1.0, 1_100, dtype=np.float32)

        shifted = raise_pitch(samples, 1.1)

        self.assertEqual(shifted.size, 1_000)
        self.assertAlmostEqual(float(shifted[0]), -1.0)
        self.assertEqual(shifted.dtype, np.float32)

    def test_synthesis_uses_dora_and_keeps_the_requested_tempo(self):
        kokoro = KokoroStub()
        response = synthesize_text(kokoro, "Olá")

        text, options = kokoro.call
        self.assertEqual(text, "Olá")
        self.assertEqual(options["lang"], "pt-br")
        self.assertAlmostEqual(options["speed"], 0.95 / PITCH_FACTOR)
        self.assertEqual(options["voice"], "pf_dora")
        pcm16 = base64.b64decode(response["pcm16"])
        self.assertEqual(len(pcm16) // 2, round(1_100 / PITCH_FACTOR))

    def test_synthesis_accepts_a_bounded_speed(self):
        kokoro = KokoroStub()
        synthesize_text(kokoro, "Olá", 0.8)
        self.assertAlmostEqual(kokoro.call[1]["speed"], 0.8 / PITCH_FACTOR)

        for invalid in (0.1, 3, "fast", True):
            with self.assertRaises(ValueError):
                synthesize_text(kokoro, "Olá", invalid)


    def test_synthesis_uses_a_requested_male_voice_without_pitch_shift(self):
        kokoro = KokoroStub()
        response = synthesize_text(kokoro, "Olá", 0.95, "pm_alex")

        self.assertEqual(kokoro.call[1]["voice"], "pm_alex")
        self.assertAlmostEqual(kokoro.call[1]["speed"], 0.95)
        self.assertEqual(len(base64.b64decode(response["pcm16"])) // 2, 1_100)
        with self.assertRaises(ValueError):
            synthesize_text(kokoro, "Olá", 0.95, "af_bella")


    def test_falls_back_to_cpu_when_cuda_cannot_load(self):
        cpu = KokoroStub()

        def fail_cuda():
            raise RuntimeError("out of memory")

        response, model = handle_request({"text": "Olá"}, None, fail_cuda, lambda: cpu)

        self.assertIs(model, cpu)
        self.assertIn("pcm16", response)

    def test_switches_to_cpu_when_cuda_synthesis_fails(self):
        class CudaStub(KokoroStub):
            class Session:
                def get_providers(self):
                    return ["CUDAExecutionProvider", "CPUExecutionProvider"]

            sess = Session()

            def create(self, text, **options):
                raise RuntimeError("CUDA failure")

        cpu = KokoroStub()
        response, model = handle_request({"text": "Olá"}, CudaStub(), lambda: None, lambda: cpu)

        self.assertIs(model, cpu)
        self.assertIn("pcm16", response)

    def test_does_not_fall_back_for_invalid_requests(self):
        with self.assertRaises(ValueError):
            handle_request({"text": "Olá", "voice": "af_bella"}, KokoroStub(), lambda: None, lambda: None)


if __name__ == "__main__":
    unittest.main()
